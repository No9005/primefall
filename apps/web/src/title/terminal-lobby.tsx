// The two screens of the Contract Terminal that run on the server's state: the public list (Matchmaking) and the Lobby.

import type { SeatId } from "game-core";
import { ClientMessageType, LobbyPhase, LobbySeatKind } from "protocol";
import { useEffect, useMemo, useState } from "react";
import {
  awaitingSignatures,
  clientsFor,
  hostCanTake,
  inviteLink,
  refusalText,
  type SeatRow,
  seatForNewAi,
  seatRowsOf,
  squadColumns,
  statusText,
  TERMINAL_TEXT,
  TERMINAL_TIMING,
  tapSeat,
} from "./contract-terminal";
import type { RemoteHostSnapshot } from "../match/remote-host";
import { LobbyScreen, QueueScreen, TerminalButton } from "./terminal-screens";
import { playReadySignal } from "./terminal-sound";
import type { Session } from "./use-terminal";

/** The length of Matchmaking's wait window, for the bar; the server says when it ends. */
const QUEUE_WINDOW_MS = 20_000;

interface QueuePanelProps {
  snapshot: RemoteHostSnapshot | undefined;
  name: string;
  matched: boolean;
  onCancel: () => void;
  onSolo: () => void;
}

export function QueuePanel({ snapshot, name, matched, onCancel, onSolo }: QueuePanelProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);
  const endsAt = snapshot?.queue?.windowEndsAt;
  return (
    <QueueScreen
      name={name}
      found={snapshot?.queue?.waiting ?? 1}
      // The server's clock is not the browser's: keep the time inside the window so a skew cannot show more than the whole window.
      msLeft={endsAt === undefined ? QUEUE_WINDOW_MS : Math.min(QUEUE_WINDOW_MS, endsAt - now)}
      windowMs={QUEUE_WINDOW_MS}
      matched={matched}
      alone={snapshot?.queueAlone === true}
      onCancel={onCancel}
      onSolo={onSolo}
    />
  );
}

interface LobbyPanelProps {
  snapshot: RemoteHostSnapshot;
  send: Session["send"];
}

/** A human without a Seat takes the first open one of the smaller Squad (hosts and guests alike); Matchmaking has seated its humans already. */
function useFirstSeat({ snapshot, send }: LobbyPanelProps): void {
  const { lobby, seat } = snapshot;
  useEffect(() => {
    if (!lobby || seat !== undefined) return;
    const free = seatForNewAi(seatRowsOf(lobby, undefined));
    if (free) send({ type: ClientMessageType.ChooseSeat, seat: free });
  }, [lobby, seat, send]);
}

function hintOf(refusal: string | undefined, picked: SeatRow | undefined, isHost: boolean): { text: string; tone: string } {
  if (refusal) return { text: refusal, tone: "ct-bad" };
  if (picked) {
    const who = picked.kind === LobbySeatKind.Ai ? TERMINAL_TEXT.automated : picked.name;
    return { text: `${who} selected: tap a Seat to move or swap${isHost && !picked.own ? ", or Remove" : ""}.`, tone: "ct-am" };
  }
  return { text: isHost ? TERMINAL_TEXT.hostHint : TERMINAL_TEXT.guestHint, tone: "ct-dimtext" };
}

function InviteChip({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), TERMINAL_TIMING.copiedMs);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <span className="ct-chip">
      <span data-testid="invite-link">{link.replace(/^https?:\/\//, "")}</span>
      <TerminalButton
        id="invite-copy"
        label={copied ? "COPIED" : "COPY"}
        onClick={() => {
          void navigator.clipboard?.writeText(link).catch(() => undefined);
          setCopied(true);
        }}
      />
    </span>
  );
}

interface ActionsProps {
  rows: readonly SeatRow[];
  picked: SeatRow | undefined;
  isHost: boolean;
  send: Session["send"];
  onRemoved: () => void;
}

/** The buttons at the left of the footer: the host adds and removes AI, a guest signs. */
function LobbyActions({ rows, picked, isHost, send, onRemoved }: ActionsProps) {
  const aiSeat = seatForNewAi(rows);
  const own = rows.find((row) => row.own);
  if (isHost) {
    return (
      <>
        <TerminalButton id="lobby-add-ai" label="+ AI" disabled={aiSeat === undefined} onClick={() => aiSeat && send({ type: ClientMessageType.AddAi, seat: aiSeat })} />
        {picked && !picked.own && picked.kind !== LobbySeatKind.Empty && (
          <TerminalButton
            id="lobby-remove"
            label="Remove"
            onClick={() => {
              send({ type: picked.kind === LobbySeatKind.Ai ? ClientMessageType.RemoveAi : ClientMessageType.Kick, seat: picked.seat });
              onRemoved();
            }}
          />
        )}
      </>
    );
  }
  if (!own) return null;
  // Signing is the ready signal (click and bell); taking it back is a key.
  return (
    <TerminalButton
      id="lobby-ready"
      kind={own.signed ? "on" : ""}
      label={own.signed ? "Ready ✓" : "Ready"}
      keyed={own.signed}
      onClick={() => {
        if (!own.signed) playReadySignal();
        send({ type: ClientMessageType.Ready, ready: !own.signed });
      }}
    />
  );
}

/** The button at the right of the footer: the host takes the contract, everyone else reads the status. */
function LobbyPrimary({ lobby, rows, isHost, send }: { lobby: NonNullable<RemoteHostSnapshot["lobby"]>; rows: readonly SeatRow[]; isHost: boolean; send: Session["send"] }) {
  if (!isHost) return <TerminalButton id="lobby-status" label={statusText(lobby, rows, false)} disabled />;
  const alone = awaitingSignatures(rows) === 0 && rows.filter((row) => row.kind === LobbySeatKind.Human).length < 2;
  const label = alone ? "Awaiting a second signatory" : statusText(lobby, rows, true);
  return (
    <TerminalButton
      id="lobby-take"
      kind="pri"
      label={label}
      disabled={!hostCanTake(rows)}
      keyed={false}
      onClick={() => {
        playReadySignal();
        send({ type: ClientMessageType.StartMatch });
      }}
    />
  );
}

/** After a match the host opens the Lobby again for the next one (the others wait for it); a host who just arrived does so for everyone. */
function useReopen({ snapshot, send }: LobbyPanelProps): void {
  const { lobby, seat } = snapshot;
  const hostReopens = lobby?.phase === LobbyPhase.Finished && seat !== undefined && lobby.hostSeat === seat;
  useEffect(() => {
    if (hostReopens) send({ type: ClientMessageType.PlayAgain });
  }, [hostReopens, send]);
}

export function LobbyPanel({ snapshot, send }: LobbyPanelProps) {
  useFirstSeat({ snapshot, send });
  useReopen({ snapshot, send });
  const [selected, setSelected] = useState<SeatId>();
  const { lobby, seat, lobbyId, error } = snapshot;
  const rows = useMemo(() => (lobby ? seatRowsOf(lobby, seat) : []), [lobby, seat]);
  if (!lobby) return <p className="ct-dimtext">CONNECTING …</p>;
  const isHost = seat !== undefined && lobby.hostSeat === seat;
  const picked = rows.find((row) => row.seat === selected);
  const link = lobbyId ? inviteLink(window.location.origin, window.location.pathname, lobbyId) : "";
  const tap = (target: SeatId) => {
    const result = tapSeat(rows, selected, target, isHost);
    if (result.send) send(result.send);
    setSelected(result.select);
  };
  return (
    <LobbyScreen
      title={`CONTRACT ${lobbyId ?? "------"}-27B // ${lobby.matchmade ? "PUBLIC" : "PRIVATE"}`}
      right={lobby.matchmade ? <small>MATCHMAKING</small> : <InviteChip link={link} />}
      columns={squadColumns(rows, clientsFor(lobbyId ?? ""))}
      selected={selected}
      hint={hintOf(error ? refusalText(error) : undefined, picked, isHost)}
      onTap={tap}
      actions={<LobbyActions rows={rows} picked={picked} isHost={isHost} send={send} onRemoved={() => setSelected(undefined)} />}
      primary={<LobbyPrimary lobby={lobby} rows={rows} isHost={isHost} send={send} />}
    />
  );
}
