// The rules of one match room (ADR 0028), free of Cloudflare: time comes in through `now`, and the result is a list of
// messages per Seat. The saved state is plain JSON with the Match State at the start of the current Round; the running
// Seat host is rebuilt from it (the simulation is deterministic), so a restarted object continues with the same result.

import { ALL_SEATS, type HeroClass, type HeroPlan, PLANNING_TIMER_SECONDS, type SeatId, validateSeatPlan } from "game-core";
import { createSeatHost, type MatchState, type SeatHost, type SeatSetups } from "game-core/server";
import { type ClientMessage, ClientMessageType, ErrorReason, SeatState, type ServerMessage, ServerMessageType } from "protocol";

/** Version of the saved room state; raise it when the shape changes and extend `upgradeRoomState`. */
const ROOM_STATE_VERSION = 3;
/**
 * A human Seat that misses this many Rounds in a row is played by the AI (Takeover).
 * @internal Exported for its test.
 */
export const MISSED_ROUNDS_FOR_TAKEOVER = 2;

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
  /** The Match State at the start of the current Round: the host resumes from it. */
  match: MatchState;
  /** Plans being drafted, not yet committed; they are private to their Seat. */
  drafts: PlanBySeat;
  /** Rounds in a row each human Seat ended without a plan of its own (a Round the AI played for it does not count). */
  missed: Partial<Record<SeatId, number>>;
  /** Human Seats the AI plays until their human hands in a plan again. Part of the saved state, so a restart changes nothing. */
  takeover: SeatId[];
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

export type RoomEvent = { kind: "message"; seat: SeatId; message: ClientMessage } | { kind: "leave"; seat: SeatId } | { kind: "alarm" };

const seatSetups = (seats: RoomState["seats"]): SeatSetups =>
  Object.fromEntries(ALL_SEATS.map((seat) => [seat, seats[seat].kind === "ai" ? { kind: "ai" } : { kind: "human", heroClass: (seats[seat] as { heroClass: HeroClass }).heroClass }])) as SeatSetups;

const hostFor = (state: Pick<RoomState, "seed" | "seats">, match?: MatchState): SeatHost => createSeatHost({ seed: state.seed, seats: seatSetups(state.seats), ...(match ? { match } : {}) });

const humanSeats = (state: RoomState): SeatId[] => ALL_SEATS.filter((seat) => state.seats[seat].kind === "human");

export const seatForToken = (state: RoomState, token: string): SeatId | undefined =>
  humanSeats(state).find((seat) => {
    const entry = state.seats[seat];
    return entry.kind === "human" && entry.token === token;
  });

/** Starts the match at Round 1; the planning timer runs from `env.now`. */
export function createRoom(setup: RoomSetup, env: RoomEnv): Room {
  const planningMs = setup.planningMs ?? PLANNING_TIMER_SECONDS * 1000;
  const host = hostFor(setup);
  const state: RoomState = {
    version: ROOM_STATE_VERSION,
    phase: RoomPhase.Playing,
    seed: setup.seed,
    seats: setup.seats,
    planningMs,
    round: 1,
    deadline: env.now + planningMs,
    committed: {},
    match: host.matchState(),
    drafts: {},
    missed: {},
    takeover: [],
  };
  return { state, host };
}

/** A saved state of the current version; an older one cannot be read (there are no players to keep matches for yet). */
function upgradeRoomState(saved: { version?: number }): RoomState {
  if (saved.version === ROOM_STATE_VERSION) return saved as RoomState;
  throw new Error(`Cannot upgrade a saved room of version ${String(saved.version)}.`);
}

/** Rebuilds the running host from a saved state: the Match State of the current Round and the plans already committed in it. */
export async function restoreRoom(saved: { version?: number }): Promise<Room> {
  const state = upgradeRoomState(saved);
  const host = hostFor(state, state.match);
  for (const [seat, plan] of Object.entries(state.committed) as [SeatId, HeroPlan][]) await host.submitPlan(seat, plan);
  return { state, host };
}

/**
 * Who plays each Seat, for every client. `connected` lists the Seats with an open connection. No hidden information.
 * @internal Exported for its test.
 */
export function seatStates(state: RoomState, connected: readonly SeatId[]): { seat: SeatId; state: SeatState }[] {
  return ALL_SEATS.map((seat) => {
    if (state.seats[seat].kind === "ai") return { seat, state: SeatState.Ai };
    if (state.takeover.includes(seat)) return { seat, state: SeatState.Takeover };
    return { seat, state: connected.includes(seat) ? SeatState.Human : SeatState.Disconnected };
  });
}

export const seatStatesOutputs = (state: RoomState, connected: readonly SeatId[]): Output[] =>
  humanSeats(state).map((seat) => ({ seat, message: { type: ServerMessageType.SeatStates, seats: seatStates(state, connected) } }));

const error = (seat: SeatId, reason: ErrorReason): Output[] => [{ seat, message: { type: ServerMessageType.Error, reason } }];

async function commitsOutputs(room: Room): Promise<Output[]> {
  const commits = { ...(await room.host.commitState()), ...(room.state.phase === RoomPhase.Finished ? {} : { deadline: room.state.deadline }) };
  return humanSeats(room.state).map((seat) => ({ seat, message: { type: ServerMessageType.Commits, commits } }));
}

/** What a Seat sees of the Round that starts (or of a match that ended): its own view only. */
async function seatOutputs(room: Room, seat: SeatId): Promise<Output[]> {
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
  const over = host.matchState().result !== undefined;
  if (commit.round === state.round && !over) return commitsOutputs(room);
  for (const seat of humanSeats(state).filter((entry) => !state.takeover.includes(entry))) {
    const missed = state.committed[seat] ? 0 : (state.missed[seat] ?? 0) + 1;
    state.missed[seat] = missed;
    if (missed >= MISSED_ROUNDS_FOR_TAKEOVER) state.takeover.push(seat);
  }
  state.match = host.matchState();
  state.committed = {};
  state.drafts = {};
  state.round = commit.round;
  state.deadline = env.now + state.planningMs;
  if (over) state.phase = RoomPhase.Finished;
  const outputs: Output[] = [];
  for (const seat of humanSeats(state)) {
    const events = await host.getSeatEvents(seat);
    outputs.push({ seat, message: { type: ServerMessageType.Events, events } }, ...(await seatOutputs(room, seat)));
  }
  return [...outputs, ...(await commitsOutputs(room))];
}

/** The first Seat in Takeover that has no plan yet and a Hero that can act: an Exhausted Hero has nothing to plan, the Round waits for its timer as for any such Seat. */
async function takeoverSeatToPlan({ state, host }: Room): Promise<SeatId | undefined> {
  for (const seat of state.takeover) {
    if (!state.committed[seat] && !(await host.getSeatView(seat)).ownHero.exhausted) return seat;
  }
  return undefined;
}

/**
 * Plays the Seats in Takeover that have no plan yet: the AI plans their Heroes and commits at once. A Seat that was a miss
 * in the Round that just ended starts its Takeover with the next Round.
 */
async function settle(room: Room, env: RoomEnv): Promise<Output[]> {
  const outputs = await afterAdvance(room, env);
  for (;;) {
    const { state, host } = room;
    const seat = await takeoverSeatToPlan(room);
    if (!seat || state.phase !== RoomPhase.Playing) return outputs;
    const plan = await host.planAsAi(seat);
    delete state.drafts[seat];
    state.committed[seat] = plan;
    await host.submitPlan(seat, plan);
    outputs.push(...(await afterAdvance(room, env)));
  }
}

/** A Round whose timer ended resolves with the plans in; a Seat without one waits. */
async function resolveIfDue(room: Room, env: RoomEnv): Promise<Output[]> {
  if (room.state.phase !== RoomPhase.Playing || env.now < room.state.deadline) return [];
  await room.host.resolveNow();
  return settle(room, env);
}

async function handleMessage(room: Room, seat: SeatId, message: ClientMessage, env: RoomEnv): Promise<Output[]> {
  const { state, host } = room;
  if (message.type !== ClientMessageType.SubmitPlan && message.type !== ClientMessageType.Commit) return error(seat, ErrorReason.WrongPhase);
  // A human who hands in a plan again takes the Seat back. The Round the AI already planned stands; the next one is theirs.
  if (state.takeover.includes(seat)) {
    state.takeover = state.takeover.filter((entry) => entry !== seat);
    state.missed[seat] = 0;
  }
  if (state.phase !== RoomPhase.Playing || state.committed[seat]) return error(seat, ErrorReason.WrongPhase);
  if (message.round !== state.round) return error(seat, ErrorReason.StaleRound);
  if (message.type === ClientMessageType.SubmitPlan) {
    if (validateSeatPlan(await host.getSeatView(seat), message.plan).length > 0) return error(seat, ErrorReason.InvalidPlan);
    state.drafts[seat] = message.plan;
    return [];
  }
  const draft = state.drafts[seat];
  if (!draft) return error(seat, ErrorReason.InvalidPlan);
  // The room owns the planning timer (see `resolveIfDue`); the host resolves early only when every human has committed.
  await host.submitPlan(seat, draft);
  state.committed[seat] = draft;
  delete state.drafts[seat];
  return settle(room, env);
}

/** A human who leaves on purpose: the AI plays the Seat at once, also for the Round in progress. */
async function leave(room: Room, seat: SeatId, env: RoomEnv): Promise<Output[]> {
  const { state } = room;
  if (state.phase !== RoomPhase.Playing || state.seats[seat].kind !== "human" || state.takeover.includes(seat)) return [];
  state.takeover.push(seat);
  return settle(room, env);
}

/** The one entry of the room's rules: applies an event and returns what to send to whom. Mutates `room`. */
export async function applyEvent(room: Room, event: RoomEvent, env: RoomEnv): Promise<Output[]> {
  const due = await resolveIfDue(room, env);
  if (event.kind === "alarm") return due;
  if (event.kind === "leave") return [...due, ...(await leave(room, event.seat, env))];
  return [...due, ...(await handleMessage(room, event.seat, event.message, env))];
}
