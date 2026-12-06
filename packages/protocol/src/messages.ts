// Every message between a client and an online host (ADR 0028). Types only: no transport, no Cloudflare, no DOM.
// The Seat-level types (SeatId, SeatView, CommitState, ...) come from game-core's shared entry point.

import type { CommitState, HeroClass, HeroPlan, MatchEvent, SeatId, SeatView } from "game-core";

export const ClientMessageType = {
  Join: "join",
  ChooseSeat: "chooseSeat",
  AddAi: "addAi",
  RemoveAi: "removeAi",
  StartMatch: "startMatch",
  SubmitPlan: "submitPlan",
  Commit: "commit",
  PlayAgain: "playAgain",
  Leave: "leave",
} as const;
export type ClientMessageType = (typeof ClientMessageType)[keyof typeof ClientMessageType];

export const ServerMessageType = {
  Joined: "joined",
  Lobby: "lobby",
  MatchStart: "matchStart",
  RoundStart: "roundStart",
  SeatView: "seatView",
  Events: "events",
  Commits: "commits",
  SeatStates: "seatStates",
  Error: "error",
} as const;
export type ServerMessageType = (typeof ServerMessageType)[keyof typeof ServerMessageType];

/** Why a message or request was refused. Parsing uses the first five; the host uses the rest. */
export const ErrorReason = {
  Malformed: "malformed",
  UnknownType: "unknownType",
  TooLarge: "tooLarge",
  InvalidName: "invalidName",
  InvalidLobbyId: "invalidLobbyId",
  LobbyNotFound: "lobbyNotFound",
  LobbyFull: "lobbyFull",
  NotHost: "notHost",
  SeatTaken: "seatTaken",
  NotSeated: "notSeated",
  WrongPhase: "wrongPhase",
  StaleRound: "staleRound",
  InvalidPlan: "invalidPlan",
  /** A match needs at least two human Seats; one human plays offline. */
  NotEnoughHumans: "notEnoughHumans",
  RateLimited: "rateLimited",
} as const;
export type ErrorReason = (typeof ErrorReason)[keyof typeof ErrorReason];

export type ClientMessage =
  /** `seatToken` is present when the browser returns to a Seat it held. */
  | { type: typeof ClientMessageType.Join; name: string; seatToken?: string }
  | { type: typeof ClientMessageType.ChooseSeat; seat: SeatId; heroClass: HeroClass }
  /** Host only: the AI plays the Seat. */
  | { type: typeof ClientMessageType.AddAi; seat: SeatId }
  | { type: typeof ClientMessageType.RemoveAi; seat: SeatId }
  | { type: typeof ClientMessageType.StartMatch }
  /** The draft plan of the sender's Seat for a Round; it may be replaced until the Seat commits. */
  | { type: typeof ClientMessageType.SubmitPlan; round: number; plan: HeroPlan }
  | { type: typeof ClientMessageType.Commit; round: number }
  | { type: typeof ClientMessageType.PlayAgain }
  | { type: typeof ClientMessageType.Leave };

export const LobbyPhase = {
  Open: "open",
  Playing: "playing",
  Finished: "finished",
} as const;
export type LobbyPhase = (typeof LobbyPhase)[keyof typeof LobbyPhase];

export const LobbySeatKind = {
  Empty: "empty",
  Ai: "ai",
  Human: "human",
} as const;
export type LobbySeatKind = (typeof LobbySeatKind)[keyof typeof LobbySeatKind];

/** One place of the Lobby: empty, the AI, or a human (by name). */
export type LobbySeat = { seat: SeatId } & (
  | { kind: typeof LobbySeatKind.Empty }
  | { kind: typeof LobbySeatKind.Ai }
  | { kind: typeof LobbySeatKind.Human; name: string; heroClass: HeroClass; connected: boolean }
);

/** Who plays a Seat now. `Takeover` is a human Seat the AI plays until the human hands in a plan again. Never hidden information. */
export const SeatState = {
  Human: "human",
  Ai: "ai",
  Disconnected: "disconnected",
  Takeover: "takeover",
} as const;
export type SeatState = (typeof SeatState)[keyof typeof SeatState];

export type ServerMessage =
  /** Answer to `join`: the Seat Token to keep in `localStorage`, and the Seat when the sender returns to one. */
  | { type: typeof ServerMessageType.Joined; lobbyId: string; seatToken: string; seat?: SeatId }
  | { type: typeof ServerMessageType.Lobby; phase: LobbyPhase; hostSeat?: SeatId; seats: readonly LobbySeat[] }
  | { type: typeof ServerMessageType.MatchStart; seat: SeatId }
  /** `deadline` is absolute (milliseconds, the host's clock); the client shows it, the server enforces it. */
  | { type: typeof ServerMessageType.RoundStart; round: number; deadline: number }
  | { type: typeof ServerMessageType.SeatView; view: SeatView }
  | { type: typeof ServerMessageType.Events; events: readonly MatchEvent[] }
  | { type: typeof ServerMessageType.Commits; commits: CommitState }
  | { type: typeof ServerMessageType.SeatStates; seats: readonly { seat: SeatId; state: SeatState }[] }
  | { type: typeof ServerMessageType.Error; reason: ErrorReason; message?: string };

export type ParseResult<T> = { ok: true; message: T } | { ok: false; reason: ErrorReason };
