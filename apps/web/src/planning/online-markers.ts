// What an online match adds to the planning and end screens (ADR 0028, issue 545): who has committed, the marker of each Seat, the state of the
// connection and the server's deadline. The screens take it as one optional value, so the offline match is unchanged; whatever hosts the match fills it.
// Nothing in it may tell anything about a hidden plan: only counts of commitment and the state of a Seat.

import { type SeatId, type SeatView, seatId, SquadId } from "game-core";
import { LobbySeatKind, type SeatState } from "protocol";

import { ConnectionState, type RemoteHostSnapshot } from "../match/remote-host";

export const SeatMarkerKind = { You: "you", Human: "human", Ai: "ai", Disconnected: "disconnected", Takeover: "takeover" } as const;
export type SeatMarkerKind = (typeof SeatMarkerKind)[keyof typeof SeatMarkerKind];

/** Who plays a Hero, as the Hero panel shows it. */
export interface SeatMarker {
  kind: SeatMarkerKind;
  /** The name the human entered; absent for the AI. */
  name?: string;
}

export interface OnlineMatchUi {
  connection: ConnectionState;
  /** The own Seat has committed this Round. While the connection is down this is a queued Commit: it is sent when the connection is back. */
  committed: boolean;
  /** Human Seats that have committed, of all human Seats. AI Seats commit at once and are not counted. */
  commits: { committed: number; total: number };
  /** The marker of every Hero of the match by Hero id. */
  seatMarkers: Readonly<Record<string, SeatMarker>>;
  /** The end of the planning timer of this Round on the local clock (the server's absolute deadline, corrected by the clock offset). */
  deadline?: number;
  /** Closes the connection and leaves the match. */
  onLeave?: () => void;
  /** The screenshot tool holds the "Back online" bar so a frame of it can be taken. */
  holdBackOnline?: boolean;
}

const SEAT_INDICES = [0, 1, 2] as const;

/** The state of a Seat: what the server last reported, else what the Lobby says (a human, or the AI). */
function seatStateOf(snapshot: RemoteHostSnapshot, seat: SeatId): SeatState {
  const reported = snapshot.seatStates.find((entry) => entry.seat === seat)?.state;
  if (reported) return reported;
  return snapshot.lobby?.seats.find((entry) => entry.seat === seat)?.kind === LobbySeatKind.Human ? "human" : "ai";
}

function seatNameOf(snapshot: RemoteHostSnapshot, seat: SeatId): string | undefined {
  const entry = snapshot.lobby?.seats.find((lobbySeat) => lobbySeat.seat === seat);
  return entry?.kind === LobbySeatKind.Human ? entry.name : undefined;
}

/**
 * The Hero of a Seat is the Seat's index in its Squad's list of Heroes. The view lists the allies in that order without the Own Hero, and all enemies in
 * theirs, so each Hero id gets its Seat from its place in the lists.
 */
function heroSeats(view: SeatView): [heroId: string, seat: SeatId][] {
  const ownIndex = SEAT_INDICES.find((index) => seatId(view.squad, index) === view.seat);
  const allySeats = SEAT_INDICES.filter((index) => index !== ownIndex).map((index) => seatId(view.squad, index));
  const enemySquad = view.squad === SquadId.Left ? SquadId.Right : SquadId.Left;
  return [
    [view.ownHero.id, view.seat],
    ...view.allies.map((hero, place): [string, SeatId] => [hero.id, allySeats[place]!]),
    ...view.enemies.map((hero, place): [string, SeatId] => [hero.id, seatId(enemySquad, SEAT_INDICES[place]!)]),
  ];
}

/**
 * What the screens show of an online match, from the remote host's snapshot and the Seat's view of the Round. Commits count only human Seats the AI
 * does not play (a Takeover Seat has no one to wait for); a disconnected human is still waited for until the timer ends. The Commits of an earlier
 * Round are not this Round's.
 */
export function onlineUiOf(snapshot: RemoteHostSnapshot, view: SeatView): OnlineMatchUi {
  const commits = snapshot.commits?.round === view.round ? snapshot.commits : undefined;
  const waitedFor = (commits?.seats ?? []).filter((entry) => entry.kind === "human" && seatStateOf(snapshot, entry.seat) !== "takeover");
  return {
    connection: snapshot.connection,
    committed: commits?.seats.find((entry) => entry.seat === view.seat)?.committed === true,
    commits: { committed: waitedFor.filter((entry) => entry.committed).length, total: waitedFor.length },
    seatMarkers: Object.fromEntries(heroSeats(view).map(([heroId, seat]) => [heroId, seatMarkerOf(seatStateOf(snapshot, seat), seat === view.seat, seatNameOf(snapshot, seat))])),
    ...(snapshot.deadline === undefined ? {} : { deadline: snapshot.deadline }),
  };
}

/** How long the "Back online" bar stays before it leaves. */
export const BACK_ONLINE_MS = 1500;

/**
 * The marker of a Seat from the state the server reports; the Seat of the human at this screen is always "You".
 * @internal Exported for its test.
 */
export function seatMarkerOf(state: SeatState, own: boolean, name?: string): SeatMarker {
  if (own) return { kind: SeatMarkerKind.You, name };
  return { kind: state, name: state === "ai" ? undefined : name };
}

export const SEAT_MARKER_LABEL: Record<SeatMarkerKind, string> = { you: "You", human: "Human", ai: "AI", disconnected: "Disconnected", takeover: "Takeover" };

/** The words after the label of a marker: the name of the human, and for a Takeover whom the AI plays for. */
export function seatMarkerWho(marker: SeatMarker): string {
  if (!marker.name || marker.kind === SeatMarkerKind.You || marker.kind === SeatMarkerKind.Ai) return "";
  return marker.kind === SeatMarkerKind.Takeover ? `AI plays for ${marker.name}` : marker.name;
}

export const CommitFace = { Commit: "commit", Waiting: "waiting", Queued: "queued" } as const;
export type CommitFace = (typeof CommitFace)[keyof typeof CommitFace];

/** What the Commit button shows: Commit; after the Commit "Waiting for players" (or "Commit queued" without a connection). The Resolution has its own labels. */
export function commitFaceOf(online: OnlineMatchUi | undefined, resolving: boolean): CommitFace {
  if (!online || resolving || !online.committed) return CommitFace.Commit;
  return online.connection === ConnectionState.Connected ? CommitFace.Waiting : CommitFace.Queued;
}

export const waitingCountText = (commits: OnlineMatchUi["commits"]): string => `${commits.committed} / ${commits.total} committed`;

export const ConnectionBarKind = { Reconnecting: "reconnecting", Back: "back", Unreachable: "unreachable" } as const;
export type ConnectionBarKind = (typeof ConnectionBarKind)[keyof typeof ConnectionBarKind];

/** The bar at the top for a connection that is not fine; "back" is the short note after it returned. */
export function connectionBarOf(connection: ConnectionState, backNow: boolean): ConnectionBarKind | undefined {
  if (connection === ConnectionState.Closed) return ConnectionBarKind.Unreachable;
  if (connection === ConnectionState.Reconnecting) return ConnectionBarKind.Reconnecting;
  return backNow ? ConnectionBarKind.Back : undefined;
}

/** The screenshot tool's way into the states: `?online=<name>` (see `onlinePreviewOf`). Only the screenshot tool sets it. */
const ONLINE_PREVIEWS = ["planning", "waiting", "queued", "reconnecting", "back", "unreachable", "seats", "end"] as const;
type OnlinePreview = (typeof ONLINE_PREVIEWS)[number];

const PREVIEW_COMMITS = { committed: 2, total: 4 } as const;
/** The Seats of the Squads of a match that starts with the Bruiser as the Own Hero (the ids are `<squad>-<class>`). */
const PREVIEW_SEATS: Record<string, SeatMarker> = {
  "left-bruiser": { kind: SeatMarkerKind.You, name: "Dan" },
  "left-controller": { kind: SeatMarkerKind.Disconnected, name: "Mia" },
  "left-assassin": { kind: SeatMarkerKind.Takeover, name: "Lena" },
  "right-bruiser": { kind: SeatMarkerKind.Human, name: "Jonas" },
  "right-controller": { kind: SeatMarkerKind.Ai },
  "right-assassin": { kind: SeatMarkerKind.Ai },
};

function previewConnection(state: OnlinePreview): ConnectionState {
  if (state === "unreachable") return ConnectionState.Closed;
  return state === "reconnecting" || state === "queued" ? ConnectionState.Reconnecting : ConnectionState.Connected;
}

/** The name of the Commit button for a screen reader once the Commit is in. */
export function commitFaceLabel(face: CommitFace, commits: OnlineMatchUi["commits"]): string | undefined {
  if (face === CommitFace.Queued) return "Commit queued, sent when online";
  return face === CommitFace.Waiting ? `Waiting for players, ${waitingCountText(commits)}` : undefined;
}

/** A fixed online state for the screenshot tool, from the page's `?online=` parameter; none when the parameter is absent or unknown. */
export function onlinePreviewOf(parameters: URLSearchParams): OnlineMatchUi | undefined {
  const name = parameters.get("online");
  if (!ONLINE_PREVIEWS.includes(name as OnlinePreview)) return undefined;
  const state = name as OnlinePreview;
  const connection = previewConnection(state);
  return {
    connection,
    committed: state === "waiting" || state === "queued" || state === "back",
    commits: PREVIEW_COMMITS,
    seatMarkers: PREVIEW_SEATS,
    holdBackOnline: state === "back",
    onLeave: () => undefined,
  };
}
