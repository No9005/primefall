// The screens of the Contract Terminal (ContractTerminal.tsx): what the green glass shows. They only draw what they are given; the flow is in use-terminal.ts.

import type { SeatId } from "game-core";
import { LobbySeatKind } from "protocol";
import { type ReactNode, useEffect, useState } from "react";
import { gameAudio } from "./audio";
import {
  assignedLines,
  type Client,
  countdownText,
  pips,
  type SeatRow,
  seatLabel,
  seatTag,
  spinnerText,
  type SquadColumn,
  stepMs,
  TERMINAL_TEXT,
  TERMINAL_TIMING,
} from "./contract-terminal";
import { useLoadSound } from "./terminal-sound";

export function Header({ title, right }: { title: string; right: ReactNode }) {
  return (
    <div className="ct-th">
      <span>{title}</span>
      {right}
    </div>
  );
}

/** Every key of the terminal is one heavy typebar (`keyed`); a button that makes a sound of its own (the ready signal) plays it itself. */
export function TerminalButton({ id, label, kind = "", disabled, keyed = true, onClick }: { id?: string; label: string; kind?: "" | "pri" | "on"; disabled?: boolean; keyed?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      className={`ct-btn ${kind}`.trim()}
      data-testid={id}
      disabled={disabled}
      onClick={() => {
        if (keyed) gameAudio.playUi("terminalKey");
        onClick?.();
      }}
    >
      {label}
    </button>
  );
}

function Foot({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="ct-foot">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

function Bar({ ms, steps }: { ms: number; steps: number }) {
  const style = { ["--ct-ms" as string]: `${ms}ms`, ["--ct-steps" as string]: String(steps) };
  return (
    <div className={ms === 0 ? "ct-bar fill instant" : "ct-bar fill"} style={style}>
      <i />
    </div>
  );
}

/** The line under the boot bar changes after 800 ms. */
function BootLine({ animated }: { animated: boolean }) {
  const [ok, setOk] = useState(!animated);
  useEffect(() => {
    if (!animated) return;
    const id = window.setTimeout(() => setOk(true), TERMINAL_TIMING.bootLineChangeMs);
    return () => window.clearTimeout(id);
  }, [animated]);
  return <span className="ct-dimtext">{ok ? TERMINAL_TEXT.bootLineOk : TERMINAL_TEXT.bootLineChecking}</span>;
}

export function BootScreen({ animated }: { animated: boolean }) {
  useLoadSound(animated, TERMINAL_TIMING.powerOnMs);
  return (
    <div className="ct-center ct-boot">
      <b>{TERMINAL_TEXT.bootTitle}</b>
      <span className="ct-dimtext">{TERMINAL_TEXT.bootSubtitle}</span>
      <Bar ms={stepMs(animated, TERMINAL_TIMING.bootBarMs)} steps={14} />
      <BootLine animated={animated} />
    </div>
  );
}

/** A dark option stays tappable (`aria-disabled`): it answers with the sound of a blocked key and the shake of the ID field. */
function MenuOption({ index, title, note, testId, disabled, onClick, onDenied }: { index: string; title: string; note: string; testId: string; disabled?: boolean; onClick: () => void; onDenied: () => void }) {
  const tap = () => {
    gameAudio.playUi("terminalKey");
    onClick();
  };
  return (
    <button type="button" className="ct-opt" data-testid={testId} aria-disabled={disabled || undefined} onClick={disabled ? onDenied : tap}>
      <i>[{index}]</i>
      <span>
        {title}
        <small>{note}</small>
      </span>
    </button>
  );
}

export interface MenuScreenProps {
  name: string;
  message: string | undefined;
  shakes: number;
  onlineReady: boolean;
  onName: (name: string) => void;
  onPick: (option: "solo" | "match" | "create" | "join") => void;
  /** A dark option was tapped. */
  onDenied: () => void;
  onClose: () => void;
}

export function MenuScreen({ name, message, shakes, onlineReady, onName, onPick, onDenied, onClose }: MenuScreenProps) {
  const dark = "No online line in this build";
  return (
    <>
      <Header title={TERMINAL_TEXT.menuHeader} right={<small>{TERMINAL_TEXT.menuSubheader}</small>} />
      <div className="ct-menu">
        <div>
          <div className="ct-lbl">{TERMINAL_TEXT.nameLabel}</div>
          <div className={shakes > 0 ? "ct-field shake" : "ct-field"} key={`field-${shakes}`}>
            <input data-testid="terminal-name" value={name} maxLength={20} placeholder="ENTER NAME" autoComplete="off" spellCheck={false} aria-label="Operator ID" onChange={(event) => {
                gameAudio.playUi("terminalKey");
                onName(event.target.value);
              }} />
          </div>
          <div className={message ? "ct-err ct-bad" : "ct-err ct-dimtext"} role="status">
            {message ?? TERMINAL_TEXT.nameHint}
          </div>
        </div>
        <div className="ct-opts">
          <MenuOption index="1" testId="terminal-solo" title="SOLO MISSION" note="Alone with the AI · always available" onClick={() => onPick("solo")} onDenied={onDenied} />
          <MenuOption index="2" testId="terminal-match" title="FIND MATCH" note={onlineReady ? "Matchmaking: the public list" : dark} disabled={!onlineReady} onClick={() => onPick("match")} onDenied={onDenied} />
          <MenuOption index="3" testId="terminal-create" title="CREATE LOBBY" note={onlineReady ? "Draft a contract, invite by link" : dark} disabled={!onlineReady} onClick={() => onPick("create")} onDenied={onDenied} />
          <MenuOption index="4" testId="terminal-join" title="JOIN BY LINK" note={onlineReady ? "Countersign a contract" : dark} disabled={!onlineReady} onClick={() => onPick("join")} onDenied={onDenied} />
        </div>
      </div>
      <Foot left={<TerminalButton id="terminal-close" label={TERMINAL_TEXT.close} onClick={onClose} />} right={<span className="ct-dimtext">{onlineReady ? "LINE ONLINE" : "LINE OFFLINE"}</span>} />
    </>
  );
}

export function FailureScreen({ name, onBack, onSolo }: { name: string; onBack: () => void; onSolo: () => void }) {
  return (
    <>
      <Header title={TERMINAL_TEXT.failureHeader} right={<small>{name.toUpperCase()}</small>} />
      <div className="ct-center" data-testid="terminal-failure">
        <div className="ct-bad ct-failure-title">{TERMINAL_TEXT.failureTitle}</div>
        <div className="ct-dimtext">{TERMINAL_TEXT.failureLine}</div>
      </div>
      <Foot
        left={<TerminalButton label="◂ Back" onClick={onBack} />}
        right={
          <>
            <TerminalButton id="terminal-retry" label="Retry" onClick={onBack} />
            <TerminalButton id="terminal-failure-solo" kind="pri" label="Solo mission" onClick={onSolo} />
          </>
        }
      />
    </>
  );
}

export interface JoinScreenProps {
  name: string;
  value: string;
  message: string | undefined;
  onChange: (value: string) => void;
  onBack: () => void;
  onConnect: () => void;
}

export function JoinScreen({ name, value, message, onChange, onBack, onConnect }: JoinScreenProps) {
  return (
    <>
      <Header title={TERMINAL_TEXT.joinHeader} right={<small>{name.toUpperCase()}</small>} />
      <div className="ct-join">
        <div className="ct-lbl">{TERMINAL_TEXT.joinLabel}</div>
        <div className="ct-field">
          <input data-testid="terminal-link" value={value} maxLength={120} placeholder="LINK OR CODE" autoComplete="off" spellCheck={false} aria-label="Lobby link or code" onChange={(event) => {
              gameAudio.playUi("terminalKey");
              onChange(event.target.value);
            }} />
        </div>
        <div className={message ? "ct-err ct-bad" : "ct-err ct-dimtext"} role="status">
          {message ?? TERMINAL_TEXT.joinHint}
        </div>
      </div>
      <Foot left={<TerminalButton label="◂ Back" onClick={onBack} />} right={<TerminalButton id="terminal-connect" kind="pri" label="Connect ▸" onClick={onConnect} />} />
    </>
  );
}

export interface QueueScreenProps {
  name: string;
  /** Humans on the public list, this one included. */
  found: number;
  msLeft: number;
  windowMs: number;
  /** The wait window has ended: the Lobby is opening. */
  matched: boolean;
  /** The wait window ended with this human alone. */
  alone: boolean;
  onCancel: () => void;
  onSolo: () => void;
}

export function QueueScreen({ name, found, msLeft, windowMs, matched, alone, onCancel, onSolo }: QueueScreenProps) {
  return (
    <>
      <Header title={TERMINAL_TEXT.matchHeader} right={<small>{name.toUpperCase()}</small>} />
      <div className="ct-mm">
        <div>
          <div className="ct-lbl">
            {TERMINAL_TEXT.matchWindow} <span className="ct-spin">{spinnerText(windowMs - msLeft)}</span>
          </div>
          <div className="ct-big" data-testid="queue-countdown">
            {countdownText(msLeft)}
          </div>
          <div className="ct-bar">
            <i style={{ width: `${Math.max(0, Math.min(1, msLeft / windowMs)) * 100}%` }} />
          </div>
          <p className="ct-p ct-dimtext">{TERMINAL_TEXT.matchWindowHint}</p>
        </div>
        <div>
          <div className="ct-lbl">{TERMINAL_TEXT.matchHumans}</div>
          <div className="ct-pips">
            {pips(found).map((lit, index) => (
              <span key={index} className={lit ? "ct-pip on" : "ct-pip"} />
            ))}
          </div>
          <div className="ct-count">{found} / 6</div>
          <div className="ct-log" aria-live="polite">
            <span>&gt; {name.toUpperCase()} connected</span>
            {found > 1 && <span>&gt; {found - 1} more on the list</span>}
            {matched && <span className="ct-am">&gt; {TERMINAL_TEXT.matchFound}</span>}
            {alone && <span className="ct-bad">&gt; {TERMINAL_TEXT.matchAlone}</span>}
          </div>
        </div>
      </div>
      <Foot left={<TerminalButton id="queue-cancel" label="◂ Cancel" onClick={onCancel} />} right={<TerminalButton id="queue-solo" kind="pri" label="Solo mission instead" onClick={onSolo} />} />
    </>
  );
}

function SeatButton({ row, selected, onTap }: { row: SeatRow; selected: boolean; onTap: () => void }) {
  const tag = seatTag(row);
  const classes = ["ct-seat", row.kind === LobbySeatKind.Empty ? "empty" : "", row.own ? "own" : "", selected ? "sel" : ""].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={classes}
      data-testid={`seat-${row.seat}`}
      onClick={() => {
        gameAudio.playUi("terminalKey");
        onTap();
      }}
    >
      <span className="b" />
      <span>{seatLabel(row)}</span>
      <span className={`tg ${tag.tone}`.trim()}>{tag.text}</span>
    </button>
  );
}

export interface LobbyScreenProps {
  title: string;
  /** The invite chip (private Lobbies) or a plain tag (a public one). */
  right: ReactNode;
  columns: SquadColumn[];
  selected: SeatId | undefined;
  hint: { text: string; tone: string };
  /** The left buttons of the footer (+ AI, Remove, Ready) and the one on the right (Take contract / status). */
  actions: ReactNode;
  primary: ReactNode;
  onTap: (seat: SeatId) => void;
}

export function LobbyScreen({ title, right, columns, selected, hint, actions, primary, onTap }: LobbyScreenProps) {
  return (
    <>
      <Header title={title} right={right} />
      <div className="ct-cols">
        {columns.map((column, index) => (
          <div key={column.squad} className={index === 0 ? "ct-sq" : "ct-sq b"}>
            <h4>
              {column.title}
              <i>{column.filled}/3 SEATS</i>
            </h4>
            {column.rows.map((row) => (
              <SeatButton key={row.seat} row={row} selected={row.seat === selected} onTap={() => onTap(row.seat)} />
            ))}
          </div>
        ))}
      </div>
      <div className={`ct-hint ${hint.tone}`} role="status">
        {hint.text}
      </div>
      <Foot left={actions} right={primary} />
    </>
  );
}

export function AssignScreen({ rows, clients, animated }: { rows: readonly SeatRow[]; clients: readonly [Client, Client]; animated: boolean }) {
  useLoadSound(animated);
  return (
    <div className="ct-center" data-testid="terminal-assigned">
      <div className="ct-box">{TERMINAL_TEXT.assigned}</div>
      <div className="ct-lines">
        {assignedLines(rows, clients).map((line) => (
          <div key={line} className={line === TERMINAL_TEXT.assignTransmitting ? "ct-am" : undefined}>
            {line}
          </div>
        ))}
      </div>
      <Bar ms={stepMs(animated, TERMINAL_TIMING.assignBarMs)} steps={12} />
    </div>
  );
}

/** The housing around the glass: screws, vents, knobs, lamps and slots. */
export function Chassis() {
  const screws = [
    { left: 10, top: 10 },
    { right: 10, top: 10 },
    { left: 10, bottom: 10 },
    { right: 10, bottom: 10 },
  ];
  return (
    <div className="ct-chassis" aria-hidden="true">
      {screws.map((position, index) => (
        <span key={index} className="ct-screw" style={position} />
      ))}
      <div className="ct-side" style={{ left: 7 }}>
        <span className="ct-vent" />
        <span className="ct-knob" />
        <span className="ct-led" />
        <span className="ct-slot" />
      </div>
      <div className="ct-side" style={{ right: 7 }}>
        <span className="ct-led g" />
        <span className="ct-vent" />
        <span className="ct-knob" />
        <span className="ct-slot" />
      </div>
    </div>
  );
}
