// The Contract Terminal (issue #544): after "Start" a ship monitor rises over the start screen. The player enters a name and picks a solo mission, Matchmaking,
// a new Lobby or a link; the Lobby is where the Squads are drawn up. When the contract is taken the monitor powers off and sinks away, and the start screen
// flies on to the Notstrom exactly as it did before (TitleScreen.tsx runs that; this component only says when). The logic is in contract-terminal.ts.

import { type ReactNode, useMemo, useRef } from "react";
import { peekOnlineHost } from "../match/online-handoff";
import { TERMINAL_TEXT } from "./contract-terminal";
import { useTerminalSound } from "./terminal-sound";
import { LobbyPanel, QueuePanel } from "./terminal-lobby";
import { AssignScreen, BootScreen, Chassis, FailureScreen, JoinScreen, MenuScreen } from "./terminal-screens";
import { type Flow, type MonitorState, type Session, useFlow, useMonitor, useServerFollow, useSession, useTimers } from "./use-terminal";
import "./contract-terminal.css";

export interface ContractTerminalProps {
  /** Whether the steps take their time; false runs them all at once (reduced motion, automated browsers). */
  animated: boolean;
  /** The online server; without one the online rows of the menu stay dark and the solo mission is the way in. */
  serverUrl: string | undefined;
  /** A Lobby id from the start parameter `?lobby=ID` (an invite link). */
  inviteLobbyId: string | undefined;
  /** The player closed the terminal: the start screen is back. */
  onClose: () => void;
  /** The contract is taken and the monitor is gone: the start screen flies on to the Notstrom, as it always has. */
  onDepart: () => void;
}

function renderScreen(flow: Flow, session: Session, animated: boolean, onlineReady: boolean): ReactNode {
  const { screen, name } = flow;
  const solo = () => flow.pick("solo");
  switch (screen.kind) {
    case "boot":
      return <BootScreen animated={animated} />;
    case "menu":
      return <MenuScreen name={name} message={screen.message} shakes={screen.shakes} onlineReady={onlineReady} onName={flow.setName} onPick={flow.pick} onDenied={flow.deny} onClose={flow.close} />;
    case "failure":
      return <FailureScreen name={name} onBack={flow.backToMenu} onSolo={solo} />;
    case "join":
      return <JoinScreen name={name} value={screen.value} message={screen.message} onChange={(value) => flow.setScreen({ kind: "join", value })} onBack={flow.backToMenu} onConnect={() => flow.join(screen.value)} />;
    case "queue":
      return <QueuePanel snapshot={session.snapshot} name={name} matched={screen.matched} onCancel={flow.backToMenu} onSolo={solo} />;
    case "lobby":
      return session.snapshot ? <LobbyPanel snapshot={session.snapshot} send={session.send} /> : <p className="ct-dimtext">CONNECTING …</p>;
    case "assign":
      return <AssignScreen rows={screen.rows} clients={screen.clients} animated={animated} />;
  }
}

function monitorClass(state: MonitorState, animated: boolean): string {
  const classes = ["ct-mon"];
  if (state.phase === "rising" && animated) classes.push("rising");
  if (state.phase === "sinking") classes.push(state.sunkAway ? "sinking-away" : "sinking");
  return classes.join(" ");
}

function tubeClass({ powered }: MonitorState, animated: boolean): string {
  if (powered === "dark") return "ct-pw dark";
  if (powered === "off") return animated ? "ct-pw off" : "ct-pw dark";
  return powered === "on" && animated ? "ct-pw on" : "ct-pw";
}

export function ContractTerminal(props: ContractTerminalProps) {
  const { animated, serverUrl } = props;
  const timers = useTimers(animated);
  // A terminal opened by Play Again finds the connection of the contract that was just played held for it (online-handoff.ts).
  const resume = useMemo(() => peekOnlineHost(), []);
  const session = useSession(serverUrl, resume);
  // The menu follows the boot screen; the flow and the monitor refer to each other, so the monitor reads the flow through a handle.
  const opened = useRef<() => void>(() => {});
  const monitor = useMonitor(timers, () => opened.current());
  const flow = useFlow({ ...props, resumed: resume !== undefined }, timers, monitor, session);
  opened.current = flow.openMenu;
  useServerFollow(flow, session);
  const { state } = monitor;
  const rollingBar = useRef<HTMLDivElement>(null);
  useTerminalSound(state, animated, rollingBar);
  const fading = state.sunkAway && state.phase === "sinking";
  return (
    // A click anywhere takes the animation that is running to its end (the pointer goes down before the click does, so a button's own step starts after it).
    <div className="ct" data-testid="terminal" data-screen={flow.screen.kind} data-monitor={state.phase} onPointerDown={(event) => event.button === 0 && timers.skip()}>
      <div className="ct-dim on" aria-hidden="true" style={fading ? { opacity: 0 } : undefined} />
      {!state.bannerGone && (
        <div className={state.bannerLeaving ? "ct-banner leaving" : "ct-banner"} role="status">
          <b>{TERMINAL_TEXT.bannerTitle}</b>
          <span>{TERMINAL_TEXT.bannerLine}</span>
        </div>
      )}
      {state.phase !== "banner" && (
        <div className={monitorClass(state, animated)}>
          <Chassis />
          <div className="ct-hood">
            <div className="ct-glass">
              <div className={tubeClass(state, animated)}>
                <div className="ct-crt">
                  <div className="ct-content">{renderScreen(flow, session, animated, serverUrl !== undefined)}</div>
                </div>
                <div ref={rollingBar} className="ct-fx ct-roll" />
                <div className="ct-fx ct-scan" />
                <div className="ct-fx ct-vig" />
                <div className="ct-fx ct-refl" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
