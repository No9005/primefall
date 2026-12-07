// The Lobby phase of a room (ADR 0028), free of Cloudflare: people join with a name, take Seats, the host fills Seats
// with the AI and starts the match, and the Lobby opens again for a rematch. Time, randomness and Seat Tokens come in
// through `LobbyEnv`, so every rule is a pure function `(state, event) → (state, outputs)`.

import { ALL_SEATS, type HeroClass, type SeatId, squadOfSeat } from "game-core";
import { type ClientMessage, ClientMessageType, ErrorReason, isSeatToken, type LobbySeat, LobbyPhase, LobbySeatKind, type ServerMessage, ServerMessageType, validateName } from "protocol";
import type { RoomSeat, RoomSetup } from "./room";

const LOBBY_STATE_VERSION = 1;
/**
 * A Lobby with no connected human for this long is deleted.
 * @internal Exported for its test.
 */
export const EMPTY_LOBBY_MS = 10 * 60_000;
/**
 * A finished Lobby nobody touches is deleted after this long.
 * @internal Exported for its test.
 */
export const FINISHED_LOBBY_MS = 24 * 60 * 60_000;
const MIN_HUMANS_TO_START = 2;

/** A person in the Lobby. Without a `seat` they are present but have not taken one. The token never leaves the server except to its owner. */
export interface Member {
  token: string;
  name: string;
  connected: boolean;
  seat?: SeatId;
  /** Chosen in the Hero Select phase (after the contract is taken); none before. */
  heroClass?: HeroClass;
  /** Signed the contract (in the Hero Select phase: pressed NEXT). Taking or moving a Seat, or choosing another class, takes the signature back. */
  ready?: boolean;
  /** `false` until the human first connects to a Lobby that Matchmaking made for them. */
  joined?: boolean;
}

/** Everything the Lobby saves, as JSON. */
export interface LobbyState {
  version: number;
  id: string;
  phase: LobbyPhase;
  members: Member[];
  /** Seats the host gave to the AI. Seats nobody took are the AI's at the start as well. */
  aiSeats: SeatId[];
  hostToken?: string;
  /** Made by Matchmaking: a public Lobby. It has a host like any other (chosen at random when it is made). */
  matchmade?: boolean;
  createdAt: number;
  /** Time of the last message, for the idle deletion of a finished Lobby. */
  lastActive: number;
  /** Since when no human is connected; unset while somebody is. */
  emptySince?: number;
}

export interface LobbyEnv {
  now: number;
  /** A fresh, unguessable Seat Token (see `generateSeatToken`). */
  newToken: () => string;
  /** The seed of a match that starts now. */
  newSeed: () => number;
}

export type LobbyEvent =
  /** `token` is the sender's Seat Token once it has joined; a `join` message needs none. */
  | { kind: "message"; token?: string; message: ClientMessage }
  | { kind: "disconnect"; token: string }
  | { kind: "matchFinished" }
  | { kind: "alarm" };

export interface LobbyResult {
  state: LobbyState;
  /** The sender's Seat Token after the event (set by a successful `join`). */
  token?: string;
  /** Answers to the sender of the event only. */
  reply: ServerMessage[];
  /** Messages to the connections of members, by Seat Token. */
  outputs: { token: string; message: ServerMessage }[];
  /** Set when the host started a match: the room to create. */
  start?: RoomSetup;
  /** The Lobby has been idle too long and must be deleted. */
  expired?: boolean;
}

/** A Seat Token from random bytes (24 bytes: 192 bits, base64url, 32 characters). The caller passes the bytes, so this stays pure. */
export function generateSeatToken(randomBytes: Uint8Array): string {
  let binary = "";
  for (const byte of randomBytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function createLobby(id: string, now: number): LobbyState {
  return { version: LOBBY_STATE_VERSION, id, phase: LobbyPhase.Open, members: [], aiSeats: [], createdAt: now, lastActive: now, emptySince: now };
}

/** A Lobby made by Matchmaking: the found humans already hold their Seats (alternating between the Squads), the others are the AI's. `hostToken` is one of the humans. */
export function createMatchmadeLobby(id: string, now: number, members: readonly { token: string; name: string; seat: SeatId }[], hostToken: string): LobbyState {
  const state = createLobby(id, now);
  state.matchmade = true;
  state.members = members.map((member) => ({ ...member, connected: false, joined: false, ready: false }));
  state.hostToken = hostToken;
  state.aiSeats = ALL_SEATS.filter((seat) => !members.some((member) => member.seat === seat));
  return state;
}

export function upgradeLobbyState(saved: { version?: number }): LobbyState {
  if (saved.version === LOBBY_STATE_VERSION) return saved as LobbyState;
  throw new Error(`Cannot upgrade a saved Lobby of version ${String(saved.version)}.`);
}

const memberForToken = (state: LobbyState, token: string | undefined): Member | undefined =>
  token === undefined ? undefined : state.members.find((member) => member.token === token);

const seatedMembers = (state: LobbyState): Member[] => state.members.filter((member) => member.seat !== undefined);

/** When the Lobby is to be deleted if nothing happens first; `undefined` while people are present and it is not finished. */
export function lobbyDeadline(state: LobbyState): number | undefined {
  const times = [state.emptySince === undefined ? undefined : state.emptySince + EMPTY_LOBBY_MS, state.phase === LobbyPhase.Finished ? state.lastActive + FINISHED_LOBBY_MS : undefined];
  const set = times.filter((time): time is number => time !== undefined);
  return set.length === 0 ? undefined : Math.min(...set);
}

/**
 * The Lobby as `viewer` sees it: names and classes, never Seat Tokens. In the Hero Select the classes of the other Squad stay hidden (ADR 0028: a client
 * learns nothing about the enemy's choice before the match); without a `viewer` nothing is hidden.
 */
export function lobbyMessage(state: LobbyState, viewer?: Member): ServerMessage {
  const hidden = (seat: SeatId) => state.phase === LobbyPhase.HeroSelect && viewer?.seat !== undefined && squadOfSeat(seat) !== squadOfSeat(viewer.seat);
  const seats: LobbySeat[] = ALL_SEATS.map((seat) => {
    const member = state.members.find((entry) => entry.seat === seat);
    if (member) return { seat, kind: LobbySeatKind.Human, name: member.name, ...(member.heroClass && !hidden(seat) ? { heroClass: member.heroClass } : {}), connected: member.connected, ready: member.ready === true };
    return { seat, kind: state.aiSeats.includes(seat) ? LobbySeatKind.Ai : LobbySeatKind.Empty };
  });
  const hostSeat = memberForToken(state, state.hostToken)?.seat;
  return { type: ServerMessageType.Lobby, phase: state.phase, seats, ...(hostSeat === undefined ? {} : { hostSeat }), ...(state.matchmade ? { matchmade: true } : {}) };
}

const refuse = (state: LobbyState, reason: ErrorReason): LobbyResult => ({ state, reply: [{ type: ServerMessageType.Error, reason }], outputs: [] });

const broadcast = (state: LobbyState): LobbyResult["outputs"] =>
  state.members.filter((member) => member.connected).map((member) => ({ token: member.token, message: lobbyMessage(state, member) }));

/**
 * How long a host that Matchmaking chose may take to arrive before the next human who is there takes over.
 * @internal Exported for its test.
 */
export const HOST_ARRIVAL_MS = 15_000;

/** The host is the first connected human in join order unless the current host is still connected (or, in a Lobby made by Matchmaking, has not had time to arrive). */
function ensureHost(state: LobbyState, now: number): void {
  const host = memberForToken(state, state.hostToken);
  if (host?.connected) return;
  if (host?.joined === false && now - state.createdAt < HOST_ARRIVAL_MS) return;
  const next = state.members.find((member) => member.connected) ?? host ?? state.members[0];
  state.hostToken = next?.token;
}

function join(state: LobbyState, message: Extract<ClientMessage, { type: "join" }>, env: LobbyEnv): LobbyResult {
  // A token that matches no member is not an error, but it opens nothing: the sender joins as a new person.
  const returning = message.seatToken !== undefined && isSeatToken(message.seatToken) ? memberForToken(state, message.seatToken) : undefined;
  if (returning) {
    returning.connected = true;
    returning.joined = true;
    return { state, token: returning.token, reply: [{ type: ServerMessageType.Joined, lobbyId: state.id, seatToken: returning.token, ...(returning.seat ? { seat: returning.seat } : {}) }], outputs: [] };
  }
  const name = validateName(message.name);
  if (!name.ok) return refuse(state, ErrorReason.InvalidName);
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  if (state.members.length >= ALL_SEATS.length) return refuse(state, ErrorReason.LobbyFull);
  const member: Member = { token: env.newToken(), name: name.name, connected: true };
  state.members.push(member);
  return { state, token: member.token, reply: [{ type: ServerMessageType.Joined, lobbyId: state.id, seatToken: member.token }], outputs: [] };
}

function chooseSeat(state: LobbyState, member: Member, seat: SeatId): LobbyResult {
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  const takenByOther = state.aiSeats.includes(seat) || state.members.some((entry) => entry !== member && entry.seat === seat);
  if (takenByOther) return refuse(state, ErrorReason.SeatTaken);
  member.seat = seat;
  member.ready = false;
  return { state, reply: [], outputs: [] };
}

/** Every other human has signed. The host takes the contract themselves, so their signature is not asked in the Lobby. */
const everyoneReady = (state: LobbyState): boolean => seatedMembers(state).every((member) => member.ready === true || member.token === state.hostToken);

/** In the Hero Select phase everybody signs, the host too: all have chosen a class and pressed NEXT. */
const heroSelectDone = (state: LobbyState): boolean => seatedMembers(state).every((member) => member.heroClass !== undefined && member.ready === true);

function setReady(state: LobbyState, member: Member, ready: boolean, env: LobbyEnv): LobbyResult {
  if (state.phase !== LobbyPhase.Open && state.phase !== LobbyPhase.HeroSelect) return refuse(state, ErrorReason.WrongPhase);
  if (member.seat === undefined) return refuse(state, ErrorReason.NotSeated);
  if (state.phase === LobbyPhase.HeroSelect && ready && member.heroClass === undefined) return refuse(state, ErrorReason.NotReady);
  member.ready = ready;
  return state.phase === LobbyPhase.HeroSelect && heroSelectDone(state) ? startRoom(state, env) : { state, reply: [], outputs: [] };
}

/** The human chooses the class of their Seat (a Squad may field a class twice). A new choice takes the signature back. */
function pickHero(state: LobbyState, member: Member, heroClass: HeroClass): LobbyResult {
  if (state.phase !== LobbyPhase.HeroSelect) return refuse(state, ErrorReason.WrongPhase);
  if (member.seat === undefined) return refuse(state, ErrorReason.NotSeated);
  if (member.heroClass !== heroClass) member.ready = false;
  member.heroClass = heroClass;
  return { state, reply: [], outputs: [] };
}

/** Host: the occupant of `from` (a human or the AI) takes `to`; whoever sat there takes `from`. Humans who move sign again. */
function moveSeat(state: LobbyState, from: SeatId, to: SeatId): LobbyResult {
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  const humanAt = (seat: SeatId) => state.members.find((entry) => entry.seat === seat);
  const aiAt = (seat: SeatId) => state.aiSeats.includes(seat);
  if (!humanAt(from) && !aiAt(from)) return refuse(state, ErrorReason.NotSeated);
  if (from === to) return { state, reply: [], outputs: [] };
  const [a, b] = [humanAt(from), humanAt(to)];
  const [aiA, aiB] = [aiAt(from), aiAt(to)];
  state.aiSeats = state.aiSeats.filter((seat) => seat !== from && seat !== to);
  if (a) Object.assign(a, { seat: to, ready: false });
  if (b) Object.assign(b, { seat: from, ready: false });
  if (aiA) state.aiSeats.push(to);
  if (aiB) state.aiSeats.push(from);
  return { state, reply: [], outputs: [] };
}

function changeAi(state: LobbyState, seat: SeatId, add: boolean): LobbyResult {
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  if (add) {
    if (state.aiSeats.includes(seat) || state.members.some((entry) => entry.seat === seat)) return refuse(state, ErrorReason.SeatTaken);
    state.aiSeats.push(seat);
  } else {
    // Only an AI Seat can be removed: a human leaves a Seat by choosing another or by leaving.
    if (!state.aiSeats.includes(seat)) return refuse(state, ErrorReason.NotSeated);
    state.aiSeats = state.aiSeats.filter((entry) => entry !== seat);
  }
  return { state, reply: [], outputs: [] };
}

/** Host: the human on `seat` is put out of the Lobby (they are told, and the room closes their connection). The host cannot put themselves out. */
function kickMember(state: LobbyState, host: Member, seat: SeatId): LobbyResult {
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  const target = state.members.find((entry) => entry.seat === seat);
  if (!target || target === host) return refuse(state, ErrorReason.NotSeated);
  state.members = state.members.filter((entry) => entry !== target);
  return { state, reply: [], outputs: [{ token: target.token, message: { type: ServerMessageType.Kicked } }] };
}

/** Host: the contract is taken. The Lobby moves to the Hero Select, where everybody signs again with a class. */
function takeContract(state: LobbyState): LobbyResult {
  if (state.phase !== LobbyPhase.Open) return refuse(state, ErrorReason.WrongPhase);
  if (seatedMembers(state).length < MIN_HUMANS_TO_START) return refuse(state, ErrorReason.NotEnoughHumans);
  if (!everyoneReady(state)) return refuse(state, ErrorReason.NotReady);
  state.phase = LobbyPhase.HeroSelect;
  clearChoices(state);
  return { state, reply: [], outputs: [] };
}

/** Everybody chose and signed: the match starts. AI Seats get their class from the Squad's composition (game-core `squadComposition`). */
function startRoom(state: LobbyState, env: LobbyEnv): LobbyResult {
  const seats = Object.fromEntries(
    ALL_SEATS.map((seat): [SeatId, RoomSeat] => {
      const member = state.members.find((entry) => entry.seat === seat);
      return [seat, member?.heroClass ? { kind: "human", heroClass: member.heroClass, token: member.token } : { kind: "ai" }];
    }),
  ) as RoomSetup["seats"];
  state.phase = LobbyPhase.Playing;
  return { state, reply: [], outputs: [], start: { seed: env.newSeed(), seats } };
}

/** The Lobby opens again with the same Seats; humans who are gone are dropped. */
function playAgain(state: LobbyState): LobbyResult {
  if (state.phase !== LobbyPhase.Finished) return refuse(state, ErrorReason.WrongPhase);
  state.members = state.members.filter((member) => member.connected);
  clearChoices(state);
  state.phase = LobbyPhase.Open;
  return { state, reply: [], outputs: [] };
}

/** Nobody has signed and no class is chosen. */
function clearChoices(state: LobbyState): void {
  for (const member of state.members) {
    member.ready = false;
    delete member.heroClass;
  }
}

/** Back to the open Lobby with the same Seats. */
function reopen(state: LobbyState): void {
  state.phase = LobbyPhase.Open;
  clearChoices(state);
}

function leave(state: LobbyState, member: Member): LobbyResult {
  // Before the start a person who leaves gives up their Seat; later the Seat stays theirs (Takeover is the match room's business).
  if (state.phase === LobbyPhase.Open || state.phase === LobbyPhase.HeroSelect) state.members = state.members.filter((entry) => entry !== member);
  else member.connected = false;
  // The Hero Select cannot go on with a Seat missing: everyone is back in the Lobby and signs again.
  if (state.phase === LobbyPhase.HeroSelect) reopen(state);
  return { state, reply: [], outputs: [] };
}

/** The messages only the host may send; everyone else is refused with NotHost. */
function handleHostMessage(state: LobbyState, host: Member, message: ClientMessage): LobbyResult {
  switch (message.type) {
    case ClientMessageType.Kick:
      return kickMember(state, host, message.seat);
    case ClientMessageType.MoveSeat:
      return moveSeat(state, message.from, message.to);
    case ClientMessageType.AddAi:
    case ClientMessageType.RemoveAi:
      return changeAi(state, message.seat, message.type === ClientMessageType.AddAi);
    case ClientMessageType.StartMatch:
      return takeContract(state);
    default:
      return refuse(state, ErrorReason.WrongPhase);
  }
}

const HOST_MESSAGES: readonly ClientMessageType[] = [ClientMessageType.MoveSeat, ClientMessageType.AddAi, ClientMessageType.RemoveAi, ClientMessageType.Kick, ClientMessageType.StartMatch];

function handleMessage(state: LobbyState, token: string | undefined, message: ClientMessage, env: LobbyEnv): LobbyResult {
  if (message.type === ClientMessageType.Join) return join(state, message, env);
  const member = memberForToken(state, token);
  if (!member) return refuse(state, ErrorReason.NotSeated);
  if (HOST_MESSAGES.includes(message.type)) {
    const isHost = member.token === state.hostToken;
    return isHost ? handleHostMessage(state, member, message) : refuse(state, ErrorReason.NotHost);
  }
  switch (message.type) {
    case ClientMessageType.ChooseSeat:
      return chooseSeat(state, member, message.seat);
    case ClientMessageType.PickHero:
      return pickHero(state, member, message.heroClass);
    case ClientMessageType.Ready:
      return setReady(state, member, message.ready, env);
    case ClientMessageType.PlayAgain:
      return member.token === state.hostToken ? playAgain(state) : refuse(state, ErrorReason.NotHost);
    case ClientMessageType.Leave:
      return leave(state, member);
    default:
      // Plans belong to the match room.
      return refuse(state, ErrorReason.WrongPhase);
  }
}

/** The one entry of the Lobby rules. Works on a copy: the given state is not changed. */
export function applyLobbyEvent(saved: LobbyState, event: LobbyEvent, env: LobbyEnv): LobbyResult {
  const state = structuredClone(saved);
  let result: LobbyResult;
  switch (event.kind) {
    case "message":
      result = handleMessage(state, event.token, event.message, env);
      state.lastActive = env.now;
      break;
    case "disconnect": {
      const member = memberForToken(state, event.token);
      if (member) member.connected = false;
      result = { state, reply: [], outputs: [] };
      break;
    }
    case "matchFinished":
      if (state.phase === LobbyPhase.Playing) state.phase = LobbyPhase.Finished;
      state.lastActive = env.now;
      result = { state, reply: [], outputs: [] };
      break;
    case "alarm": {
      const deadline = lobbyDeadline(state);
      return { state, reply: [], outputs: [], ...(deadline !== undefined && env.now >= deadline ? { expired: true } : {}) };
    }
  }
  ensureHost(state, env.now);
  const anyoneConnected = state.members.some((member) => member.connected);
  if (anyoneConnected) delete state.emptySince;
  else state.emptySince ??= env.now;
  // A refused message changes nothing for the others; a change is told to everyone in the Lobby.
  const refused = result.reply.some((message) => message.type === ServerMessageType.Error);
  return refused ? result : { ...result, outputs: [...result.outputs, ...broadcast(state)] };
}
