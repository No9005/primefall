// The Contract Terminal (issue #544): the ship monitor between "Start" and the flight to the Notstrom. This module is its logic without a screen:
// the texts, the timings, what the Lobby looks like to one human, what a tap on a Seat does, and how server refusals read.
// The screens are in ContractTerminal.tsx. Nothing here touches the DOM, the clock or the network.

import { type SeatId, SquadId, seatId, squadOfSeat } from "game-core";
import { type ClientMessage, ClientMessageType, ErrorReason, LobbyPhase, type LobbySeat, LobbySeatKind, parseLobbyId, validateName } from "protocol";
import { ConnectionState } from "./remote-host";

/** Milliseconds of every step of the terminal, from the approved design. The Notstrom flight that follows is not in here: it is unchanged. */
export const TERMINAL_TIMING = {
  bannerEnterMs: 250,
  bannerHoldMs: 1300,
  bannerLeaveMs: 250,
  monitorRiseMs: 600,
  powerOnMs: 700,
  bootBarMs: 1500,
  bootLineChangeMs: 800,
  bootTotalMs: 1700,
  shakeMs: 300,
  matchFoundMs: 900,
  assignBarMs: 1500,
  powerOffMs: 520,
  monitorSinkMs: 450,
  afterSinkMs: 500,
  copiedMs: 1200,
} as const;

export const TERMINAL_TEXT = {
  bannerTitle: "INCOMING CONTRACT",
  bannerLine: "CLIENT: [REDACTED] · PRIORITY: PRIME · FORM 27B",
  bootTitle: "PRIMELINK",
  bootSubtitle: "CONTRACT TERMINAL · A FORM 27B PRODUCT",
  bootLineChecking: "CHECKING LINE …",
  bootLineOk: "CLIENT SERVICES 27B … OK",
  menuHeader: "PRIMELINK // CONTRACT TERMINAL",
  menuSubheader: "CLIENT SERVICES · LINE 27B",
  nameLabel: "OPERATOR ID",
  kicked: "REMOVED: the host took you off this contract.",
  nameHint: "Shown to your Squad. 1 to 20 characters.",
  nameRejected: "ID REJECTED: choose another name (1 to 20 letters, digits or . _ ' -).",
  close: "◂ Close terminal",
  failureHeader: "PRIMELINK // NO CARRIER",
  failureTitle: "LINK FAILURE · SERVER UNREACHABLE",
  failureLine: "The contract line did not answer. Your name is kept.",
  joinHeader: "PRIMELINK // COUNTERSIGN A CONTRACT",
  joinLabel: "LOBBY LINK OR CODE",
  joinHint: "Paste the link you were sent, or its six characters.",
  matchHeader: "MATCHMAKING // PUBLIC CONTRACT LIST",
  matchWindow: "WAIT WINDOW",
  matchWindowHint: "The list closes when the timer ends. The AI fills open Seats.",
  matchHumans: "HUMANS FOUND",
  matchFound: "LOBBY FOUND. OPENING CONTRACT …",
  matchAlone: "NO ONE ELSE ANSWERED. The list closed with you alone.",
  assigned: "CONTRACT ASSIGNED",
  assignTransmitting: "> TRANSMITTING TO ORBIT ...",
  openSeat: "OPEN SEAT · AUTOMATED (§4)",
  automated: "AUTOMATED PERSONNEL",
  hostHint: "HOST: tap a signatory, then a Seat, to assign them to a Squad.",
  guestHint: "Tap your own Seat, then an open Seat, to move there.",
  takeContract: "Take contract ▸",
} as const;

export interface TerminalModeOptions {
  parameters: URLSearchParams;
  /** A browser an automated test drives. */
  automated: boolean;
}

/**
 * Whether "Start" opens the terminal. A start parameter that names the Hero skips it with the rest of the start screen; an automated browser
 * skips it so that the tests do not wait for the animation (`?terminal=on` shows it anyway, every step at once; `?terminal=animated` with the animations, for the screenshot tool).
 */
export function terminalShows({ parameters, automated }: TerminalModeOptions): boolean {
  if (parameters.has("hero")) return false;
  return parameters.has("terminal") || !automated;
}

/** Whether the animations run; a player who asked for less motion, or a browser a test drives, gets every step at once. */
export const terminalAnimated = (reducedMotion: boolean, automated: boolean, parameters: URLSearchParams): boolean =>
  parameters.get("terminal") === "animated" || (!reducedMotion && !automated);

/** A step of the terminal lasts `ms` when it is animated, and no time at all when it is not. */
export const stepMs = (animated: boolean, ms: number): number => (animated ? ms : 0);

/**
 * The timers of the terminal's animations. `skip` (a click) runs what is due later at once, in the order it was due, including the steps those steps
 * schedule, so a click takes the animation that runs to its end without cutting off the steps after it.
 */
export class SkippableTimers {
  private pending: { at: number; id: ReturnType<typeof setTimeout>; callback: () => void }[] = [];

  /** Runs `callback` after `ms` (a step of an animation). */
  later(callback: () => void, ms: number): void {
    const entry = { at: Date.now() + ms, callback, id: setTimeout(() => this.run(entry), ms) };
    this.pending.push(entry);
  }

  /** Forgets every step that has not run. */
  clear(): void {
    this.pending.forEach((entry) => clearTimeout(entry.id));
    this.pending = [];
  }

  /** Runs every step that has not run now. */
  skip(): void {
    for (let next = this.earliest(); next; next = this.earliest()) this.run(next);
  }

  private earliest() {
    return this.pending.reduce<(typeof this.pending)[number] | undefined>((first, entry) => (first === undefined || entry.at < first.at ? entry : first), undefined);
  }

  private run(entry: (typeof this.pending)[number]): void {
    clearTimeout(entry.id);
    this.pending = this.pending.filter((other) => other !== entry);
    entry.callback();
  }
}

// ---- name ----

/** The OPERATOR ID as the server will take it, or `undefined` when it is refused. */
export const operatorName = (raw: string): string | undefined => {
  const result = validateName(raw);
  return result.ok ? result.name : undefined;
};

/** The default for an empty field in a solo mission, which sends the name nowhere. */
export const SOLO_NAME = "OPERATOR";

// ---- invite ----

export const inviteLink = (origin: string, pathname: string, lobbyId: string): string => `${origin}${pathname}?lobby=${lobbyId}`;

/** The Lobby id in what a player typed or pasted: a full link (`…?lobby=K7QX2M`), a path (`…/l/K7QX2M`) or the bare code. */
export function lobbyIdFromInput(raw: string): string | undefined {
  const text = raw.trim();
  if (text === "") return undefined;
  const fromQuery = /[?&]lobby=([^&#\s]+)/i.exec(text)?.[1];
  const candidate = fromQuery ?? text.split(/[/#?\s]/).filter(Boolean).pop();
  return parseLobbyId(candidate);
}

// ---- errors ----

/** What the terminal says when the server refuses something. */
export function refusalText(reason: ErrorReason): string {
  switch (reason) {
    case ErrorReason.InvalidName:
      return TERMINAL_TEXT.nameRejected;
    case ErrorReason.InvalidLobbyId:
    case ErrorReason.LobbyNotFound:
      return "UNKNOWN LOBBY: no contract with this code.";
    case ErrorReason.LobbyFull:
      return "LOBBY FULL: all six Seats of this Lobby are taken.";
    case ErrorReason.WrongPhase:
      return "LINK EXPIRED: this contract is already running.";
    case ErrorReason.NotReady:
      return "Not every signatory has signed yet.";
    case ErrorReason.NotEnoughHumans:
      return "A contract needs at least two humans. One human plays a solo mission.";
    case ErrorReason.SeatTaken:
      return "That Seat was taken a moment ago.";
    case ErrorReason.NotHost:
      return "Only the host can do that.";
    case ErrorReason.RateLimited:
      return "Slow down: too many messages.";
    default:
      return "The contract line refused that.";
  }
}

// ---- the Lobby, seen by one human ----

export interface SeatRow {
  seat: SeatId;
  kind: LobbySeatKind;
  name?: string;
  /** The Seat of the human who looks. */
  own: boolean;
  host: boolean;
  /** Human only: signed (Ready). The host never has to sign. */
  signed: boolean;
  connected: boolean;
}

export interface LobbyViewInput {
  seats: readonly LobbySeat[];
  hostSeat?: SeatId;
  matchmade?: boolean;
}

export interface SquadColumn {
  squad: SquadId;
  title: string;
  rows: SeatRow[];
  /** Humans and AI on the Squad: "n/3 SEATS". */
  filled: number;
}

/** A client of a contract: the company's full name (the lines of CONTRACT ASSIGNED) and a short one for a column header (at most 14 characters, next to "n/3 SEATS"). */
export interface Client {
  full: string;
  short: string;
}

/** The three megacorps of the world (Japanese, American, British), who hire the Squads. */
export const CLIENT_COMPANIES: readonly Client[] = [
  { full: "TSUKUYOMI HEAVY INDUSTRIES", short: "TSUKUYOMI H.I." },
  { full: "LIBERTY GUARD CORP.", short: "LIBERTY CORP." },
  { full: "PLIMSOLL SALVAGE", short: "PLIMSOLL SLVG." },
];

/** The two clients of a contract: one company per Squad, never the same for both. The same seed (the Lobby id) always gives the same pair, so every browser in a Lobby reads the same names. */
export function clientsFor(seed: string): [Client, Client] {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const count = CLIENT_COMPANIES.length;
  const first = hash % count;
  const second = (first + 1 + (Math.floor(hash / count) % (count - 1))) % count;
  return [CLIENT_COMPANIES[first]!, CLIENT_COMPANIES[second]!];
}

export function seatRowsOf(lobby: LobbyViewInput, ownSeat: SeatId | undefined): SeatRow[] {
  return lobby.seats.map((entry) => ({
    seat: entry.seat,
    kind: entry.kind,
    ...(entry.kind === LobbySeatKind.Human ? { name: entry.name } : {}),
    own: entry.seat === ownSeat,
    host: entry.seat === lobby.hostSeat,
    signed: entry.kind === LobbySeatKind.Human && (entry.ready || entry.seat === lobby.hostSeat),
    connected: entry.kind !== LobbySeatKind.Human || entry.connected,
  }));
}

export function squadColumns(rows: readonly SeatRow[], clients: readonly [Client, Client]): SquadColumn[] {
  return [SquadId.Left, SquadId.Right].map((squad, index) => {
    const own = rows.filter((row) => squadOfSeat(row.seat) === squad);
    return { squad, title: `${clients[index]?.short} · SQUAD ${index === 0 ? "A" : "B"}`, rows: own, filled: own.filter((row) => row.kind !== LobbySeatKind.Empty).length };
  });
}

/** Humans who must still sign before the contract can be taken. */
export const awaitingSignatures = (rows: readonly SeatRow[]): number => rows.filter((row) => row.kind === LobbySeatKind.Human && !row.signed).length;

export const humanCount = (rows: readonly SeatRow[]): number => rows.filter((row) => row.kind === LobbySeatKind.Human).length;

/** The text of the box that takes the place of the host's button for everyone else. */
export function statusText(lobby: LobbyViewInput, rows: readonly SeatRow[], isHost: boolean): string {
  const waiting = awaitingSignatures(rows);
  if (isHost) return waiting > 0 ? `Awaiting ${waiting} signature${waiting > 1 ? "s" : ""}` : TERMINAL_TEXT.takeContract;
  if (waiting > 0) return `Awaiting ${waiting} signature${waiting > 1 ? "s" : ""}`;
  return "Awaiting host …";
}

/** The host may take the contract when everyone else has signed and two humans are in. */
export const hostCanTake = (rows: readonly SeatRow[]): boolean => awaitingSignatures(rows) === 0 && humanCount(rows) >= 2;

/** The name on a Seat of the Lobby: the person, "AUTOMATED PERSONNEL" or the open Seat. */
export function seatLabel(row: SeatRow): string {
  if (row.kind === LobbySeatKind.Empty) return TERMINAL_TEXT.openSeat;
  if (row.kind === LobbySeatKind.Ai) return TERMINAL_TEXT.automated;
  return `${row.name}${row.own ? " · YOU" : ""}`;
}

/** The tag at the end of a Seat's row, and whether it reads as signed (`ok`), unsigned (`no`) or neither. */
export function seatTag(row: SeatRow): { text: string; tone: "ok" | "no" | "" } {
  if (row.kind === LobbySeatKind.Empty) return { text: "TAKE", tone: "" };
  if (row.kind === LobbySeatKind.Ai) return { text: "AUTO", tone: "" };
  if (row.host) return { text: "HOST", tone: "ok" };
  return row.signed ? { text: "READY ✓", tone: "ok" } : { text: "NOT READY", tone: "no" };
}

// ---- a tap on a Seat ----

export type SeatTap = { select?: SeatId | undefined; send?: ClientMessage };

/**
 * What a tap on a Seat does. Everyone can move their own Seat onto an empty one (tap it, then the target); the host can move any signatory or AI
 * (tap it, then a Seat: an occupied target swaps). With nothing selected, a tap on an empty Seat by a non-host moves them there at once.
 */
export function tapSeat(rows: readonly SeatRow[], selected: SeatId | undefined, tapped: SeatId, isHost: boolean): SeatTap {
  const row = rows.find((candidate) => candidate.seat === tapped);
  if (!row) return { select: selected };
  if (selected === undefined) {
    if (row.kind === LobbySeatKind.Empty) {
      const own = rows.find((candidate) => candidate.own);
      if (!own) return {};
      return { send: { type: ClientMessageType.MoveSeat, from: own.seat, to: tapped } };
    }
    return isHost || row.own ? { select: tapped } : {};
  }
  if (selected === tapped) return { select: undefined };
  return { select: undefined, send: { type: ClientMessageType.MoveSeat, from: selected, to: tapped } };
}

/** The first open Seat of the Squad with fewer members, to put a new AI on. */
export function seatForNewAi(rows: readonly SeatRow[]): SeatId | undefined {
  const columns = squadColumns(rows, [CLIENT_COMPANIES[0]!, CLIENT_COMPANIES[1]!]);
  const order = [...columns].sort((a, b) => a.filled - b.filled);
  for (const column of order) {
    const free = column.rows.find((row) => row.kind === LobbySeatKind.Empty);
    if (free) return free.seat;
  }
  return undefined;
}

// ---- the wait window ----

export function countdownText(msLeft: number): string {
  const seconds = Math.max(0, Math.ceil(msLeft / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The six pips of "HUMANS FOUND n/6": the first `found` are lit. */
export const pips = (found: number): boolean[] => Array.from({ length: 6 }, (_, index) => index < found);

/** A moving ▮▯ bar next to the wait window; `elapsedMs` moves it two steps a second. */
export function spinnerText(elapsedMs: number): string {
  const lit = Math.floor((Math.max(0, elapsedMs) / 1000) * 2) % 7;
  return `[${"▮".repeat(lit)}${"▯".repeat(6 - lit)}]`;
}

/** The lines under CONTRACT ASSIGNED: how many Seats each Squad has signed, and how many the AI plays. */
export function assignedLines(rows: readonly SeatRow[], clients: readonly [Client, Client]): string[] {
  const columns = squadColumns(rows, clients);
  const automated = rows.filter((row) => row.kind === LobbySeatKind.Ai || row.kind === LobbySeatKind.Empty).length;
  return [
    ...columns.map((column, index) => `> ${clients[index]?.full} ... ${column.filled}/3 SEATS SIGNED`),
    `> AUTOMATED PERSONNEL ... ${automated}`,
    TERMINAL_TEXT.assignTransmitting,
  ];
}

/** The Seats of a solo mission: the human on the first Seat of Squad A, the AI everywhere else. */
export function soloRows(): SeatRow[] {
  return [SquadId.Left, SquadId.Right].flatMap((squad) =>
    ([0, 1, 2] as const).map((slot): SeatRow => {
      const seat = seatId(squad, slot);
      const human = squad === SquadId.Left && slot === 0;
      return { seat, kind: human ? LobbySeatKind.Human : LobbySeatKind.Ai, own: human, host: human, signed: human, connected: true };
    }),
  );
}

// ---- what the server's answers do to the screen ----

/** The part of the remote host's snapshot that moves the terminal along. */
export interface ServerState {
  connection: ConnectionState;
  error?: ErrorReason | undefined;
  lobby?: { phase: LobbyPhase } | undefined;
  matched?: { lobbyId: string } | undefined;
  queueAlone: boolean;
  kicked?: boolean | undefined;
}

export type ServerStep =
  | { step: "refused"; message: string }
  | { step: "failure" }
  | { step: "lobby" }
  | { step: "matched"; lobbyId: string }
  | { step: "take" }
  | { step: "kicked" };

/**
 * The next step the terminal takes after the server said something, or `undefined` to stay. `matchedHandled` is true once the queue screen has
 * seen the Lobby that Matchmaking made, so that it opens it only once.
 */
export function serverStep(screen: "join" | "queue" | "lobby", state: ServerState, matchedHandled: boolean): ServerStep | undefined {
  if (screen === "join" && state.error && !state.lobby) return { step: "refused", message: refusalText(state.error) };
  if (screen === "lobby" && state.kicked) return { step: "kicked" };
  const settled = state.lobby !== undefined || state.matched !== undefined || state.queueAlone;
  if (state.connection === ConnectionState.Closed && !settled) return { step: "failure" };
  return arrivedStep(screen, state, matchedHandled);
}

/** The step for what has arrived: the Lobby a join opened, the Lobby Matchmaking made, the match that runs. */
function arrivedStep(screen: "join" | "queue" | "lobby", state: ServerState, matchedHandled: boolean): ServerStep | undefined {
  if (screen === "join" && state.lobby) return { step: "lobby" };
  if (screen === "queue" && state.matched && !matchedHandled) return { step: "matched", lobbyId: state.matched.lobbyId };
  if (screen === "lobby" && state.lobby?.phase === LobbyPhase.HeroSelect) return { step: "take" };
  return undefined;
}
