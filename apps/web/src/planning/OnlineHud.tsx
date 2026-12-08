// The parts of the planning screen that only an online match has (issue 545): the connection bar at the top and the seat marker row of the Hero panel.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  BACK_ONLINE_MS,
  ConnectionBarKind,
  connectionBarOf,
  type OnlineMatchUi,
  SEAT_MARKER_LABEL,
  type SeatMarker,
  SeatMarkerKind,
  seatMarkerWho,
} from "./online-markers";
import { ConnectionState, type RemoteHost, type RemoteHostSnapshot } from "../match/remote-host";

const noSubscription = () => () => undefined;
const noSnapshot = () => undefined;

/** The remote host's snapshot, kept up to date; `undefined` for an offline match. */
export function useRemoteSnapshot(host: RemoteHost | undefined): RemoteHostSnapshot | undefined {
  return useSyncExternalStore(host ? host.subscribe : noSubscription, host ? host.snapshot : noSnapshot);
}

/** The bar to show now: while the connection is down, then "Back online" for a moment once it returned. Nothing for an offline match. */
export function useConnectionBar(online: OnlineMatchUi | undefined): ConnectionBarKind | undefined {
  const connection = online?.connection;
  const previous = useRef(connection);
  const [backNow, setBackNow] = useState(false);
  useEffect(() => {
    const wasDown = previous.current === ConnectionState.Reconnecting || previous.current === ConnectionState.Closed;
    previous.current = connection;
    if (!wasDown || connection !== ConnectionState.Connected) return;
    setBackNow(true);
    const timer = setTimeout(() => setBackNow(false), BACK_ONLINE_MS);
    return () => clearTimeout(timer);
  }, [connection]);
  if (!online) return undefined;
  return connectionBarOf(online.connection, backNow || online.holdBackOnline === true);
}

const BAR_TITLE: Record<ConnectionBarKind, string> = { reconnecting: "Reconnecting", back: "Back online", unreachable: "Can't reach the server" };

/** The words after the title of the bar. */
function barWords(kind: ConnectionBarKind, committed: boolean, resolving: boolean): string {
  if (kind === ConnectionBarKind.Unreachable) return "Still trying. Your plan stays on this device until you are back.";
  if (kind === ConnectionBarKind.Back) return committed ? "Your Commit was sent." : "You are connected again.";
  return resolving ? "The Resolution plays on. The next Round needs the connection." : "You can keep planning. Your Commit is sent as soon as you are back.";
}

export function ConnectionBar({ kind, online, resolving }: { kind: ConnectionBarKind; online: OnlineMatchUi; resolving: boolean }) {
  return (
    <div className={`connection-bar ${kind}`} data-testid="connection-bar" role="status">
      {kind === ConnectionBarKind.Reconnecting && (
        <span className="connection-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      <b className="connection-title">{BAR_TITLE[kind]}</b>
      <span className="connection-text">{barWords(kind, online.committed, resolving)}</span>
      {kind === ConnectionBarKind.Unreachable && online.onLeave && (
        <button type="button" className="connection-leave" onClick={online.onLeave}>
          Leave
        </button>
      )}
    </div>
  );
}

const GLYPHS: Record<SeatMarkerKind, string> = {
  you: "M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3",
  human: "M2.5 14c.4-3 2.6-4.6 5.5-4.6s5.1 1.6 5.5 4.6",
  ai: "M3.5 3.5h9v9h-9zM6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2",
  disconnected: "M5.5 7.5l-2 2a2.1 2.1 0 0 0 3 3l2-2M10.5 8.5l2-2a2.1 2.1 0 0 0-3-3l-2 2M2 2l12 12",
  takeover: "M4.5 4.5h7v7h-7zM2 8a6 6 0 0 1 10-4.4M14 8a6 6 0 0 1-10 4.4M12 1v3h-3M4 15v-3h3",
};

/** The glyph of a marker: a shape cue, so the colour is never the only one. */
function SeatGlyph({ kind }: { kind: SeatMarkerKind }) {
  return (
    <svg className="seat-glyph" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[kind]} />
      {kind === SeatMarkerKind.You && <circle cx="8" cy="8" r="1.6" fill="currentColor" />}
      {kind === SeatMarkerKind.Human && <circle cx="8" cy="5" r="2.6" />}
    </svg>
  );
}

/** The third row of the Hero panel: who plays this Hero. */
export function SeatMarkerRow({ marker }: { marker: SeatMarker }) {
  const who = seatMarkerWho(marker);
  return (
    <span className={`seat-marker seat-${marker.kind}`} data-testid="seat-marker" data-seat={marker.kind}>
      <SeatGlyph kind={marker.kind} />
      <span className="seat-marker-label">{SEAT_MARKER_LABEL[marker.kind]}</span>
      {who && <span className="seat-marker-who">{who}</span>}
    </span>
  );
}
