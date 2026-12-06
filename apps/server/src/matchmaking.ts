// The public waiting list (ADR 0028), free of Cloudflare: humans wait, a wait window starts with the first one, and when it
// ends everyone found (up to six) is put into a new Lobby, alternating between the Squads. Time, randomness and tokens come
// in through `MatchmakingEnv`, so every rule is a pure function `(state, event) → (state, outputs)`.
// Not related to a Hero's action Queue (GLOSSARY: Matchmaking).

import { ALL_SEATS, type HeroClass, seatId, type SeatId, SquadId } from "game-core";
import { ClientMessageType, ErrorReason, isSeatToken, type ServerMessage, ServerMessageType, validateName } from "protocol";
import type { RoomSeat, RoomSetup } from "./room";

export const MATCHMAKING_STATE_VERSION = 1;
/** How long the first waiting human waits for others before a Lobby is made. */
export const WAIT_WINDOW_MS = 20_000;
/** The waiting list holds at most this many humans; more are refused. */
export const MAX_WAITING = 120;

export interface Waiting {
  token: string;
  name: string;
  heroClass: HeroClass;
}

/** Everything the waiting list saves, as JSON. */
export interface MatchmakingState {
  version: number;
  waiting: Waiting[];
  /** When the current wait window ends; unset while nobody waits. */
  windowEndsAt?: number;
}

export interface MatchmakingEnv {
  now: number;
  newToken: () => string;
  newLobbyId: () => string;
  newSeed: () => number;
}

export type MatchmakingEvent =
  /** `token` is the connection's Seat Token once it has queued. */
  | { kind: "message"; token?: string; message: { type: typeof ClientMessageType.Queue; name: string; heroClass: HeroClass; seatToken?: string } | { type: typeof ClientMessageType.Leave } }
  | { kind: "disconnect"; token: string }
  | { kind: "alarm" };

/** A Lobby to make: it opens with the found humans on their Seats (each is told theirs), and starts the match once all have signed (Ready). */
export interface MadeLobby {
  lobbyId: string;
  /** The Seats of the match as the Lobby will start it. */
  setup: RoomSetup;
  members: { token: string; name: string; seat: SeatId; heroClass: HeroClass }[];
  /** The host of the Lobby: one of the members, chosen from the match's seed. */
  hostToken: string;
}

export interface MatchmakingResult {
  state: MatchmakingState;
  /** The sender's Seat Token after the event (set when they queued). */
  token?: string;
  reply: ServerMessage[];
  /** Messages to waiting or just matched humans, by Seat Token. */
  outputs: { token: string; message: ServerMessage }[];
  lobby?: MadeLobby;
}

export const createMatchmaking = (): MatchmakingState => ({ version: MATCHMAKING_STATE_VERSION, waiting: [] });

export function upgradeMatchmakingState(saved: { version?: number }): MatchmakingState {
  if (saved.version === MATCHMAKING_STATE_VERSION) return saved as MatchmakingState;
  throw new Error(`Cannot upgrade a saved waiting list of version ${String(saved.version)}.`);
}

/** The Seat of the human at `index` of a Lobby: alternating between the Squads (A, B, A, B, ...). */
export function seatForPlace(index: number): SeatId {
  const squad = index % 2 === 0 ? SquadId.Left : SquadId.Right;
  return seatId(squad, Math.floor(index / 2) as 0 | 1 | 2);
}

const status = (state: MatchmakingState): ServerMessage => ({ type: ServerMessageType.QueueStatus, waiting: state.waiting.length, windowEndsAt: state.windowEndsAt ?? 0 });

const tellAll = (state: MatchmakingState): MatchmakingResult["outputs"] => state.waiting.map((entry) => ({ token: entry.token, message: status(state) }));

function queue(state: MatchmakingState, message: { name: string; heroClass: HeroClass; seatToken?: string }, env: MatchmakingEnv): MatchmakingResult {
  const name = validateName(message.name);
  if (!name.ok) return { state, reply: [{ type: ServerMessageType.Error, reason: ErrorReason.InvalidName }], outputs: [] };
  // The same token queues once: asking again changes the name and class.
  const previous = message.seatToken !== undefined && isSeatToken(message.seatToken) ? message.seatToken : undefined;
  const existing = previous === undefined ? undefined : state.waiting.find((entry) => entry.token === previous);
  if (existing) {
    existing.name = name.name;
    existing.heroClass = message.heroClass;
    return { state, token: existing.token, reply: [], outputs: [] };
  }
  if (state.waiting.length >= MAX_WAITING) return { state, reply: [{ type: ServerMessageType.Error, reason: ErrorReason.LobbyFull }], outputs: [] };
  const token = env.newToken();
  state.waiting.push({ token, name: name.name, heroClass: message.heroClass });
  state.windowEndsAt ??= env.now + WAIT_WINDOW_MS;
  return { state, token, reply: [], outputs: [] };
}

function removeWaiting(state: MatchmakingState, token: string): void {
  state.waiting = state.waiting.filter((entry) => entry.token !== token);
  if (state.waiting.length === 0) delete state.windowEndsAt;
}

/** The wait window ended: the first six go into a Lobby (one alone is told so); the rest wait for the next window. */
function endWindow(state: MatchmakingState, env: MatchmakingEnv): MatchmakingResult {
  const group = state.waiting.splice(0, ALL_SEATS.length);
  if (state.waiting.length > 0) state.windowEndsAt = env.now + WAIT_WINDOW_MS;
  else delete state.windowEndsAt;
  const [only] = group;
  if (group.length === 1 && only) return { state, reply: [], outputs: [{ token: only.token, message: { type: ServerMessageType.QueueAlone } }] };

  const lobbyId = env.newLobbyId();
  const seats = Object.fromEntries(ALL_SEATS.map((seat) => [seat, { kind: "ai" } as RoomSeat])) as RoomSetup["seats"];
  const members: MadeLobby["members"] = [];
  const outputs = group.map((entry, index): MatchmakingResult["outputs"][number] => {
    const seat = seatForPlace(index);
    seats[seat] = { kind: "human", heroClass: entry.heroClass, token: entry.token };
    members.push({ token: entry.token, name: entry.name, seat, heroClass: entry.heroClass });
    return { token: entry.token, message: { type: ServerMessageType.Matched, lobbyId, seatToken: entry.token, seat } };
  });
  const seed = env.newSeed();
  const host = members[seed % members.length];
  return { state, reply: [], outputs, lobby: { lobbyId, setup: { seed, seats }, members, hostToken: host!.token } };
}

/** The one entry of the matchmaking rules. Works on a copy: the given state is not changed. */
export function applyMatchmakingEvent(saved: MatchmakingState, event: MatchmakingEvent, env: MatchmakingEnv): MatchmakingResult {
  const state = structuredClone(saved);
  switch (event.kind) {
    case "message": {
      let result: MatchmakingResult = { state, reply: [], outputs: [] };
      if (event.message.type === ClientMessageType.Queue) result = queue(state, event.message, env);
      else if (event.token !== undefined) removeWaiting(state, event.token);
      // A refused message changes nothing; a change is told to everybody who waits.
      return result.reply.length > 0 ? result : { ...result, outputs: tellAll(state) };
    }
    case "disconnect":
      removeWaiting(state, event.token);
      return { state, reply: [], outputs: tellAll(state) };
    case "alarm":
      if (state.windowEndsAt === undefined || env.now < state.windowEndsAt) return { state, reply: [], outputs: [] };
      return endWindowWithStatus(state, env);
  }
}

/** After a window the humans who still wait are told the new window. */
function endWindowWithStatus(state: MatchmakingState, env: MatchmakingEnv): MatchmakingResult {
  const result = endWindow(state, env);
  return { ...result, outputs: [...result.outputs, ...tellAll(result.state)] };
}
