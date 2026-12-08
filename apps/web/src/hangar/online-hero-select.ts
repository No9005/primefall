import { LobbyPhase, LobbySeatKind, type LobbySeat } from "protocol";
import { ConnectionState, type RemoteHostSnapshot } from "../match/remote-host";

// What the online Hero Select shows over the hangar (issue #562): one line of status and how the screen ends. What the others chose is not shown.
// The decisions are here (and tested); the pictures are in OnlineHeroSelect.tsx.

export const ONLINE_SELECT_TEXT = {
  choose: "",
  sign: "PRESS DEPLOY WHEN READY",
  aborted: "A PILOT LEFT THE CONTRACT",
  lost: "CONNECTION LOST",
  menu: "MENU",
} as const;

/** How the screen ends: the match starts (the map follows), a pilot left (the Lobby is open again) or the line is gone. */
export type SelectEnd = "started" | "aborted" | "lost";

export interface OnlineSelectView {
  status: string;
  /** The own signature stands (DEPLOY is lit, and a tap takes it back). */
  signed: boolean;
  end?: SelectEnd;
}

type HumanSeat = Extract<LobbySeat, { kind: typeof LobbySeatKind.Human }>;

const humansOf = (seats: readonly LobbySeat[]): HumanSeat[] => seats.filter((seat): seat is HumanSeat => seat.kind === LobbySeatKind.Human);

/** The text under the Heroes: what the player does next, then whom the match waits for. */
function statusOf(own: HumanSeat | undefined, unsigned: number): string {
  if (!own?.heroClass) return ONLINE_SELECT_TEXT.choose;
  if (!own.ready) return ONLINE_SELECT_TEXT.sign;
  return `WAITING FOR ${unsigned} PILOT${unsigned === 1 ? "" : "S"} TO DEPLOY`;
}

function endOf(snapshot: RemoteHostSnapshot): SelectEnd | undefined {
  const phase = snapshot.lobby?.phase;
  if (phase === LobbyPhase.Playing) return "started";
  if (phase === LobbyPhase.Open) return "aborted";
  if (snapshot.connection === ConnectionState.Closed) return "lost";
  return undefined;
}

/** The view of the online Hero Select from what the server told this player. */
export function onlineSelectView(snapshot: RemoteHostSnapshot): OnlineSelectView {
  const humans = humansOf(snapshot.lobby?.seats ?? []);
  const own = humans.find((human) => human.seat === snapshot.seat);
  const end = endOf(snapshot);
  return { status: statusOf(own, humans.filter((human) => !human.ready).length), signed: own?.ready === true, ...(end ? { end } : {}) };
}
