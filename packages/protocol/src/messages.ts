// Every message between a client and an online host (ADR 0028). Types only: no transport, no Cloudflare, no DOM.
// The Seat-level types (SeatId, SeatView, CommitState, ...) come from game-core's shared entry point.

import type { CommitState, HeroClass, HeroPlan, MatchEvent, SeatId, SeatView } from "game-core";

export const ClientMessageType = {
  Join: "join",
  ChooseSeat: "chooseSeat",
  AddAi: "addAi",
  RemoveAi: "removeAi",
  /** Host only: put the human on a Seat out of the Lobby. */
  Kick: "kick",
  /** Own Seat, in the Hero Select phase: choose the Hero class. Choosing again takes the signature back. */
  PickHero: "pickHero",
  /** Own Seat: sign the contract (Ready; in the Hero Select phase: NEXT) or take the signature back. */
  Ready: "ready",
  /** Host only: put the occupant of one Seat (human or AI) on another; an occupied target swaps. */
  MoveSeat: "moveSeat",
  StartMatch: "startMatch",
  SubmitPlan: "submitPlan",
  Commit: "commit",
  PlayAgain: "playAgain",
  Leave: "leave",
  /** To the Matchmaking object (`GET /queue`): wait for a Lobby. */
  Queue: "queue",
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
  QueueStatus: "queueStatus",
  QueueAlone: "queueAlone",
  Matched: "matched",
  /** The host put this human out of the Lobby; the server closes the connection after it. */
  Kicked: "kicked",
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
  /** The host tried to start while a human had not signed (Ready). */
  NotReady: "notReady",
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
  | { type: typeof ClientMessageType.ChooseSeat; seat: SeatId }
  | { type: typeof ClientMessageType.PickHero; heroClass: HeroClass }
  /** Host only: the AI plays the Seat. */
  | { type: typeof ClientMessageType.AddAi; seat: SeatId }
  | { type: typeof ClientMessageType.RemoveAi; seat: SeatId }
  | { type: typeof ClientMessageType.Kick; seat: SeatId }
  | { type: typeof ClientMessageType.Ready; ready: boolean }
  | { type: typeof ClientMessageType.MoveSeat; from: SeatId; to: SeatId }
  | { type: typeof ClientMessageType.StartMatch }
  /** The draft plan of the sender's Seat for a Round; it may be replaced until the Seat commits. */
  | { type: typeof ClientMessageType.SubmitPlan; round: number; plan: HeroPlan }
  | { type: typeof ClientMessageType.Commit; round: number }
  | { type: typeof ClientMessageType.PlayAgain }
  | { type: typeof ClientMessageType.Leave }
  /** `seatToken` is the previous Seat Token of the browser, if it has one; the answer keeps it. */
  | { type: typeof ClientMessageType.Queue; name: string; seatToken?: string };

export const LobbyPhase = {
  Open: "open",
  /** The contract is taken: every human chooses a Hero class (the Hero Select in the hangar) and signs; the match starts when all have. */
  HeroSelect: "heroSelect",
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
  | { kind: typeof LobbySeatKind.Human; name: string; /** Set in the Hero Select phase once the human chose. */ heroClass?: HeroClass; connected: boolean; ready: boolean }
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
  /** `matchmade` Lobbies are the public ones, made by Matchmaking; their host was chosen at random. */
  | { type: typeof ServerMessageType.Lobby; phase: LobbyPhase; hostSeat?: SeatId; matchmade?: boolean; seats: readonly LobbySeat[] }
  | { type: typeof ServerMessageType.MatchStart; seat: SeatId }
  /** `deadline` is absolute (milliseconds, the host's clock); the client shows it, the server enforces it. */
  | { type: typeof ServerMessageType.RoundStart; round: number; deadline: number }
  | { type: typeof ServerMessageType.SeatView; view: SeatView }
  | { type: typeof ServerMessageType.Events; events: readonly MatchEvent[] }
  /** `deadline` is when the planning timer ends (absolute, the host's clock), set by the room that owns the timer; absent once the match is over. */
  | { type: typeof ServerMessageType.Commits; commits: CommitState & { deadline?: number } }
  | { type: typeof ServerMessageType.SeatStates; seats: readonly { seat: SeatId; state: SeatState }[] }
  | { type: typeof ServerMessageType.Error; reason: ErrorReason; message?: string }
  /** How many humans wait; `windowEndsAt` (absolute ms, the host's clock) is when the wait window ends. */
  | { type: typeof ServerMessageType.QueueStatus; waiting: number; windowEndsAt: number }
  /** The window ended with this human alone: no Lobby was made. The client may queue again or play offline. */
  | { type: typeof ServerMessageType.QueueAlone }
  /** A Lobby was made: connect to `GET /lobby/:lobbyId?token=<seatToken>`. */
  | { type: typeof ServerMessageType.Matched; lobbyId: string; seatToken: string; seat: SeatId }
  | { type: typeof ServerMessageType.Kicked };

export type ParseResult<T> = { ok: true; message: T } | { ok: false; reason: ErrorReason };
