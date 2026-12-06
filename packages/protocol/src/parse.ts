// Parsing of raw text into typed messages. Never throws; refuses oversized, malformed and unknown input with a reason.
// Client input is checked in full (the host does not trust it). A Server message is checked down to its envelope and the
// fields a client reads first; the payloads of `seatView` and `events` come from our own host and are checked for shape only.

import { ActionKind, ALL_SEATS, HeroClass, type HeroPlan, MAX_QUEUE_LENGTH, type QueuedAction, type SeatId } from "game-core";
import { isSeatToken, parseLobbyId, validateName } from "./names";
import {
  type ClientMessage,
  ClientMessageType,
  ErrorReason,
  LobbyPhase,
  LobbySeatKind,
  type LobbySeat,
  type ParseResult,
  SeatState,
  type ServerMessage,
  ServerMessageType,
} from "./messages";

/** Limits in UTF-16 code units of the raw text. A plan is a few hundred bytes; a Seat View is a few kilobytes. */
export const MAX_CLIENT_MESSAGE_SIZE = 4096;
export const MAX_SERVER_MESSAGE_SIZE = 262_144;

const MAX_EVENTS = 2000;
const MAX_PITCHED = 8;
const MAX_MESSAGE_TEXT = 200;

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const isCount = (value: unknown): value is number => isInt(value) && value >= 0;
const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === "string" && (values as readonly string[]).includes(value);
const isSeat = (value: unknown): value is SeatId => isOneOf(ALL_SEATS, value);
const isHeroClass = (value: unknown): value is HeroClass => isOneOf(Object.values(HeroClass), value);

const fail = (reason: ErrorReason): { ok: false; reason: ErrorReason } => ({ ok: false, reason });
const ok = <T>(message: T): ParseResult<T> => ({ ok: true, message });

function parseEnvelope(raw: unknown, maxSize: number): ParseResult<Fields> {
  if (typeof raw !== "string") return fail(ErrorReason.Malformed);
  if (raw.length > maxSize) return fail(ErrorReason.TooLarge);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return fail(ErrorReason.Malformed);
  }
  return isRecord(value) && typeof value.type === "string" ? ok(value) : fail(ErrorReason.Malformed);
}

function parseTile(value: unknown): { col: number; row: number } | undefined {
  return isRecord(value) && isInt(value.col) && isInt(value.row) ? { col: value.col, row: value.row } : undefined;
}

function parseAction(value: unknown): QueuedAction | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === ActionKind.Wait) return { kind: ActionKind.Wait };
  if (!isCount(value.card)) return undefined;
  if (value.kind === ActionKind.Move) {
    const destination = parseTile(value.destination);
    return destination ? { kind: ActionKind.Move, card: value.card, destination } : undefined;
  }
  if (value.kind !== ActionKind.Primary || typeof value.target !== "string" || value.target.length > 64) return undefined;
  if (value.tile === undefined) return { kind: ActionKind.Primary, card: value.card, target: value.target };
  const tile = parseTile(value.tile);
  return tile ? { kind: ActionKind.Primary, card: value.card, target: value.target, tile } : undefined;
}

/** The shape of a plan only; whether the cards are in the Hand and the Energy suffices is `validateSeatPlan`'s job. */
function parsePlan(value: unknown): HeroPlan | undefined {
  if (!isRecord(value) || typeof value.heroId !== "string" || value.heroId.length > 64) return undefined;
  if (!Array.isArray(value.queue) || value.queue.length > MAX_QUEUE_LENGTH) return undefined;
  const queue = value.queue.map(parseAction);
  if (queue.some((action) => action === undefined)) return undefined;
  const plan: HeroPlan = { heroId: value.heroId, queue: queue as QueuedAction[] };
  if (value.pitched === undefined) return plan;
  if (!Array.isArray(value.pitched) || value.pitched.length > MAX_PITCHED || !value.pitched.every(isCount)) return undefined;
  return { ...plan, pitched: value.pitched };
}

const clientParsers: Record<string, (fields: Fields) => ClientMessage | ErrorReason> = {
  [ClientMessageType.Join]: (f) => {
    const name = validateName(f.name);
    if (!name.ok) return ErrorReason.InvalidName;
    if (f.seatToken === undefined) return { type: ClientMessageType.Join, name: name.name };
    return isSeatToken(f.seatToken) ? { type: ClientMessageType.Join, name: name.name, seatToken: f.seatToken } : ErrorReason.Malformed;
  },
  [ClientMessageType.ChooseSeat]: (f) =>
    isSeat(f.seat) ? { type: ClientMessageType.ChooseSeat, seat: f.seat } : ErrorReason.Malformed,
  [ClientMessageType.PickHero]: (f) => (isHeroClass(f.heroClass) ? { type: ClientMessageType.PickHero, heroClass: f.heroClass } : ErrorReason.Malformed),
  [ClientMessageType.AddAi]: (f) => (isSeat(f.seat) ? { type: ClientMessageType.AddAi, seat: f.seat } : ErrorReason.Malformed),
  [ClientMessageType.RemoveAi]: (f) => (isSeat(f.seat) ? { type: ClientMessageType.RemoveAi, seat: f.seat } : ErrorReason.Malformed),
  [ClientMessageType.Kick]: (f) => (isSeat(f.seat) ? { type: ClientMessageType.Kick, seat: f.seat } : ErrorReason.Malformed),
  [ClientMessageType.Ready]: (f) => (typeof f.ready === "boolean" ? { type: ClientMessageType.Ready, ready: f.ready } : ErrorReason.Malformed),
  [ClientMessageType.MoveSeat]: (f) => (isSeat(f.from) && isSeat(f.to) ? { type: ClientMessageType.MoveSeat, from: f.from, to: f.to } : ErrorReason.Malformed),
  [ClientMessageType.StartMatch]: () => ({ type: ClientMessageType.StartMatch }),
  [ClientMessageType.SubmitPlan]: (f) => {
    const plan = parsePlan(f.plan);
    return isCount(f.round) && plan ? { type: ClientMessageType.SubmitPlan, round: f.round, plan } : ErrorReason.Malformed;
  },
  [ClientMessageType.Commit]: (f) => (isCount(f.round) ? { type: ClientMessageType.Commit, round: f.round } : ErrorReason.Malformed),
  [ClientMessageType.PlayAgain]: () => ({ type: ClientMessageType.PlayAgain }),
  [ClientMessageType.Leave]: () => ({ type: ClientMessageType.Leave }),
  [ClientMessageType.Queue]: (f) => {
    const name = validateName(f.name);
    if (!name.ok) return ErrorReason.InvalidName;
    const message = { type: ClientMessageType.Queue, name: name.name } as const;
    if (f.seatToken === undefined) return message;
    return isSeatToken(f.seatToken) ? { ...message, seatToken: f.seatToken } : ErrorReason.Malformed;
  },
};

export function parseClientMessage(raw: unknown): ParseResult<ClientMessage> {
  const envelope = parseEnvelope(raw, MAX_CLIENT_MESSAGE_SIZE);
  if (!envelope.ok) return envelope;
  const parser = Object.hasOwn(clientParsers, envelope.message.type as string) ? clientParsers[envelope.message.type as string] : undefined;
  if (!parser) return fail(ErrorReason.UnknownType);
  const result = parser(envelope.message);
  return typeof result === "string" ? fail(result) : ok(result);
}

function parseLobbySeat(value: unknown): LobbySeat | undefined {
  if (!isRecord(value) || !isSeat(value.seat)) return undefined;
  if (value.kind === LobbySeatKind.Empty || value.kind === LobbySeatKind.Ai) return { seat: value.seat, kind: value.kind };
  const named = value.kind === LobbySeatKind.Human && validateName(value.name);
  if (!named || !named.ok || typeof value.connected !== "boolean" || typeof value.ready !== "boolean") return undefined;
  if (value.heroClass !== undefined && !isHeroClass(value.heroClass)) return undefined;
  return { seat: value.seat, kind: LobbySeatKind.Human, name: named.name, ...(value.heroClass === undefined ? {} : { heroClass: value.heroClass }), connected: value.connected, ready: value.ready };
}

function parseLobby(f: Fields): ServerMessage | undefined {
  if (!isOneOf(Object.values(LobbyPhase), f.phase) || !Array.isArray(f.seats) || f.seats.length !== ALL_SEATS.length) return undefined;
  const seats = f.seats.map(parseLobbySeat);
  if (seats.some((seat) => seat === undefined) || (f.hostSeat !== undefined && !isSeat(f.hostSeat)) || (f.matchmade !== undefined && typeof f.matchmade !== "boolean")) return undefined;
  return {
    type: ServerMessageType.Lobby,
    phase: f.phase,
    seats: seats as LobbySeat[],
    ...(f.hostSeat === undefined ? {} : { hostSeat: f.hostSeat as SeatId }),
    ...(f.matchmade === undefined ? {} : { matchmade: f.matchmade }),
  };
}

function parseCommits(value: unknown): ServerMessage | undefined {
  if (!isRecord(value) || !isCount(value.round) || !Array.isArray(value.seats)) return undefined;
  if (value.deadline !== undefined && typeof value.deadline !== "number") return undefined;
  const seatsValid = value.seats.every((entry) => isRecord(entry) && isSeat(entry.seat) && isOneOf(["human", "ai"], entry.kind) && typeof entry.committed === "boolean");
  return seatsValid ? { type: ServerMessageType.Commits, commits: value as never } : undefined;
}

function parseSeatStates(value: unknown): ServerMessage | undefined {
  if (!Array.isArray(value) || value.length !== ALL_SEATS.length) return undefined;
  const valid = value.every((entry) => isRecord(entry) && isSeat(entry.seat) && isOneOf(Object.values(SeatState), entry.state));
  return valid ? { type: ServerMessageType.SeatStates, seats: value as never } : undefined;
}

function parseJoined(f: Fields): ServerMessage | undefined {
  if (typeof f.lobbyId !== "string" || !isSeatToken(f.seatToken) || (f.seat !== undefined && !isSeat(f.seat))) return undefined;
  const message = { type: ServerMessageType.Joined, lobbyId: f.lobbyId, seatToken: f.seatToken } as const;
  return f.seat === undefined ? message : { ...message, seat: f.seat };
}

function parseEvents(f: Fields): ServerMessage | undefined {
  if (!Array.isArray(f.events) || f.events.length > MAX_EVENTS) return undefined;
  const eventsValid = f.events.every((event) => isRecord(event) && typeof event.kind === "string" && isCount(event.tick) && typeof event.heroId === "string");
  return eventsValid ? { type: ServerMessageType.Events, events: f.events as never } : undefined;
}

function parseError(f: Fields): ServerMessage | undefined {
  if (!isOneOf(Object.values(ErrorReason), f.reason)) return undefined;
  if (f.message === undefined) return { type: ServerMessageType.Error, reason: f.reason };
  return typeof f.message === "string" && f.message.length <= MAX_MESSAGE_TEXT ? { type: ServerMessageType.Error, reason: f.reason, message: f.message } : undefined;
}

const serverParsers: Record<string, (fields: Fields) => ServerMessage | undefined> = {
  [ServerMessageType.Joined]: parseJoined,
  [ServerMessageType.Lobby]: parseLobby,
  [ServerMessageType.MatchStart]: (f) => (isSeat(f.seat) ? { type: ServerMessageType.MatchStart, seat: f.seat } : undefined),
  [ServerMessageType.RoundStart]: (f) =>
    isCount(f.round) && typeof f.deadline === "number" && Number.isFinite(f.deadline) ? { type: ServerMessageType.RoundStart, round: f.round, deadline: f.deadline } : undefined,
  [ServerMessageType.SeatView]: (f) => (isRecord(f.view) && isSeat(f.view.seat) ? { type: ServerMessageType.SeatView, view: f.view as never } : undefined),
  [ServerMessageType.Events]: parseEvents,
  [ServerMessageType.Commits]: (f) => parseCommits(f.commits),
  [ServerMessageType.SeatStates]: (f) => parseSeatStates(f.seats),
  [ServerMessageType.Error]: parseError,
  [ServerMessageType.QueueStatus]: (f) =>
    isCount(f.waiting) && typeof f.windowEndsAt === "number" && Number.isFinite(f.windowEndsAt) ? { type: ServerMessageType.QueueStatus, waiting: f.waiting, windowEndsAt: f.windowEndsAt } : undefined,
  [ServerMessageType.QueueAlone]: () => ({ type: ServerMessageType.QueueAlone }),
  [ServerMessageType.Kicked]: () => ({ type: ServerMessageType.Kicked }),
  [ServerMessageType.Matched]: (f) =>
    typeof f.lobbyId === "string" && parseLobbyId(f.lobbyId) === f.lobbyId && isSeatToken(f.seatToken) && isSeat(f.seat)
      ? { type: ServerMessageType.Matched, lobbyId: f.lobbyId, seatToken: f.seatToken, seat: f.seat }
      : undefined,
};

export function parseServerMessage(raw: unknown): ParseResult<ServerMessage> {
  const envelope = parseEnvelope(raw, MAX_SERVER_MESSAGE_SIZE);
  if (!envelope.ok) return envelope;
  const parser = Object.hasOwn(serverParsers, envelope.message.type as string) ? serverParsers[envelope.message.type as string] : undefined;
  if (!parser) return fail(ErrorReason.UnknownType);
  const message = parser(envelope.message);
  return message ? ok(message) : fail(ErrorReason.Malformed);
}

export const encodeMessage = (message: ClientMessage | ServerMessage): string => JSON.stringify(message);
