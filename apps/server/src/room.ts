// The rules of one match room (ADR 0028), free of Cloudflare: time comes in through `now`, and the result is a list of
// messages per Seat. The saved state is plain JSON; the running Seat host is rebuilt from it by replaying the handed-in
// plans (the simulation is deterministic), so a restarted object continues with the same result.

import { ALL_SEATS, type HeroClass, type HeroPlan, PLANNING_TIMER_SECONDS, type SeatId, validateSeatPlan } from "game-core";
import { createSeatHost, type SeatHost, type SeatSetups } from "game-core/server";
import { type ClientMessage, ClientMessageType, ErrorReason, type ServerMessage, ServerMessageType } from "protocol";

/** Version of the saved room state; raise it when the shape changes and extend `upgradeRoomState`. */
export const ROOM_STATE_VERSION = 1;

export const RoomPhase = { Playing: "playing", Finished: "finished" } as const;
export type RoomPhase = (typeof RoomPhase)[keyof typeof RoomPhase];

/** A Seat of a room that already has its Seats. A human Seat is entered with its Seat Token. */
export type RoomSeat = { kind: "ai" } | { kind: "human"; heroClass: HeroClass; token: string };

export interface RoomSetup {
  seed: number;
  seats: Record<SeatId, RoomSeat>;
  planningMs?: number;
}

type PlanBySeat = Partial<Record<SeatId, HeroPlan>>;

/** Everything the room saves, as JSON. */
export interface RoomState {
  version: number;
  phase: RoomPhase;
  seed: number;
  seats: Record<SeatId, RoomSeat>;
  planningMs: number;
  round: number;
  /** Absolute time (ms) the planning timer of the current Round ends. */
  deadline: number;
  /** Plans handed in for the current Round. */
  committed: PlanBySeat;
  /** The plans each resolved Round was played with, oldest first: the match is replayed from these. */
  history: PlanBySeat[];
  /** Plans being drafted, not yet committed; they are private to their Seat. */
  drafts: PlanBySeat;
}

export interface Room {
  state: RoomState;
  host: SeatHost;
}

export interface RoomEnv {
  now: number;
}

export interface Output {
  seat: SeatId;
  message: ServerMessage;
}

export type RoomEvent = { kind: "message"; seat: SeatId; message: ClientMessage } | { kind: "alarm" };

const seatSetups = (seats: RoomState["seats"]): SeatSetups =>
  Object.fromEntries(ALL_SEATS.map((seat) => [seat, seats[seat].kind === "ai" ? { kind: "ai" } : { kind: "human", heroClass: (seats[seat] as { heroClass: HeroClass }).heroClass }])) as SeatSetups;

const hostFor = (state: RoomState): SeatHost => createSeatHost({ seed: state.seed, seats: seatSetups(state.seats), now: 0, planningMs: state.planningMs });

export const humanSeats = (state: RoomState): SeatId[] => ALL_SEATS.filter((seat) => state.seats[seat].kind === "human");

export const seatForToken = (state: RoomState, token: string): SeatId | undefined =>
  humanSeats(state).find((seat) => {
    const entry = state.seats[seat];
    return entry.kind === "human" && entry.token === token;
  });

/** Starts the match at Round 1; the planning timer runs from `env.now`. */
export function createRoom(setup: RoomSetup, env: RoomEnv): Room {
  const planningMs = setup.planningMs ?? PLANNING_TIMER_SECONDS * 1000;
  const state: RoomState = {
    version: ROOM_STATE_VERSION,
    phase: RoomPhase.Playing,
    seed: setup.seed,
    seats: setup.seats,
    planningMs,
    round: 1,
    deadline: env.now + planningMs,
    committed: {},
    history: [],
    drafts: {},
  };
  return { state, host: hostFor(state) };
}

/** Brings a saved state of an older version to the current one. Throws when it cannot. */
export function upgradeRoomState(saved: { version?: number }): RoomState {
  if (saved.version === ROOM_STATE_VERSION) return saved as RoomState;
  throw new Error(`Cannot upgrade a saved room of version ${String(saved.version)}.`);
}

/** Rebuilds the running host from a saved state by replaying its plans. */
export async function restoreRoom(saved: { version?: number }): Promise<Room> {
  const state = upgradeRoomState(saved);
  const host = hostFor(state);
  let round = 1;
  for (const plans of state.history) {
    for (const [seat, plan] of Object.entries(plans) as [SeatId, HeroPlan][]) await host.submitPlan(seat, plan, 0);
    // A Round that ended on its timer had a plan missing: it is still open here, so resolve it.
    if ((await host.commitState()).round === round) await host.advance(Infinity);
    round += 1;
  }
  for (const [seat, plan] of Object.entries(state.committed) as [SeatId, HeroPlan][]) await host.submitPlan(seat, plan, 0);
  return { state, host };
}

const error = (seat: SeatId, reason: ErrorReason): Output[] => [{ seat, message: { type: ServerMessageType.Error, reason } }];

async function commitsOutputs(room: Room): Promise<Output[]> {
  const commits = { ...(await room.host.commitState()), ...(room.state.phase === RoomPhase.Finished ? {} : { deadline: room.state.deadline }) };
  return humanSeats(room.state).map((seat) => ({ seat, message: { type: ServerMessageType.Commits, commits } }));
}

/** What a Seat sees of the Round that starts (or of a match that ended): its own view only. */
export async function seatOutputs(room: Room, seat: SeatId): Promise<Output[]> {
  const view = await room.host.getSeatView(seat);
  const roundStart: Output[] = room.state.phase === RoomPhase.Playing ? [{ seat, message: { type: ServerMessageType.RoundStart, round: room.state.round, deadline: room.state.deadline } }] : [];
  return [...roundStart, { seat, message: { type: ServerMessageType.SeatView, view } }];
}

/** Everything a Seat needs when it connects: the start, its view and who has committed. */
export async function connectOutputs(room: Room, seat: SeatId): Promise<Output[]> {
  const commits = (await commitsOutputs(room)).filter((output) => output.seat === seat);
  return [{ seat, message: { type: ServerMessageType.MatchStart, seat } }, ...(await seatOutputs(room, seat)), ...commits];
}

/** Moves the room on if the host resolved a Round: records its plans, starts the next one, and tells each Seat only its own. */
async function afterAdvance(room: Room, env: RoomEnv): Promise<Output[]> {
  const { state, host } = room;
  const commit = await host.commitState();
  if (commit.round === state.round && commit.deadline !== undefined) return commitsOutputs(room);
  state.history.push(state.committed);
  state.committed = {};
  state.drafts = {};
  state.round = commit.round;
  state.deadline = env.now + state.planningMs;
  if (commit.deadline === undefined) state.phase = RoomPhase.Finished;
  const outputs: Output[] = [];
  for (const seat of humanSeats(state)) {
    const events = await host.getSeatEvents(seat);
    outputs.push({ seat, message: { type: ServerMessageType.Events, events } }, ...(await seatOutputs(room, seat)));
  }
  return [...outputs, ...(await commitsOutputs(room))];
}

/** A Round whose timer ended resolves with the plans in; a Seat without one waits. */
async function resolveIfDue(room: Room, env: RoomEnv): Promise<Output[]> {
  if (room.state.phase !== RoomPhase.Playing || env.now < room.state.deadline) return [];
  await room.host.advance(Infinity);
  return afterAdvance(room, env);
}

async function handleMessage(room: Room, seat: SeatId, message: ClientMessage, env: RoomEnv): Promise<Output[]> {
  const { state, host } = room;
  if (message.type !== ClientMessageType.SubmitPlan && message.type !== ClientMessageType.Commit) return error(seat, ErrorReason.WrongPhase);
  if (state.phase !== RoomPhase.Playing || state.committed[seat]) return error(seat, ErrorReason.WrongPhase);
  if (message.round !== state.round) return error(seat, ErrorReason.StaleRound);
  if (message.type === ClientMessageType.SubmitPlan) {
    if (validateSeatPlan(await host.getSeatView(seat), message.plan).length > 0) return error(seat, ErrorReason.InvalidPlan);
    state.drafts[seat] = message.plan;
    return [];
  }
  const draft = state.drafts[seat];
  if (!draft) return error(seat, ErrorReason.InvalidPlan);
  // `now` 0 never reaches the host's own deadline: the room enforces the timer (see `resolveIfDue`).
  await host.submitPlan(seat, draft, 0);
  state.committed[seat] = draft;
  delete state.drafts[seat];
  return afterAdvance(room, env);
}

/** The one entry of the room's rules: applies an event and returns what to send to whom. Mutates `room`. */
export async function applyEvent(room: Room, event: RoomEvent, env: RoomEnv): Promise<Output[]> {
  const due = await resolveIfDue(room, env);
  if (event.kind === "alarm") return due;
  return [...due, ...(await handleMessage(room, event.seat, event.message, env))];
}
