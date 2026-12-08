// The flow of the Contract Terminal (ContractTerminal.tsx): the life of the monitor (it rises, lights, powers off and sinks), the online session
// behind it, and the screen the player is on. The decisions are in contract-terminal.ts; the pictures are in terminal-screens.tsx.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Client,
  clientsFor,
  lobbyIdFromInput,
  operatorName,
  refusalText,
  type SeatRow,
  seatRowsOf,
  serverStep,
  type ServerStep,
  SkippableTimers,
  soloRows,
  stepMs,
  TERMINAL_TEXT,
  TERMINAL_TIMING,
} from "./contract-terminal";
import { gameAudio } from "../audio/audio";
import { forgetOnlineHost, holdOnlineHost } from "../match/online-handoff";
import { createBrowserRemoteHost, type RemoteHost, type RemoteHostSnapshot, type RemoteTarget } from "../match/remote-host";
import { ErrorReason, type ClientMessage } from "protocol";

const NAME_KEY = "primefall.operator";

type Screen =
  | { kind: "boot" }
  | { kind: "menu"; message?: string; shakes: number }
  | { kind: "failure" }
  | { kind: "join"; message?: string; value: string }
  | { kind: "queue"; matched: boolean }
  | { kind: "lobby" }
  | { kind: "assign"; rows: SeatRow[]; clients: [Client, Client] };

/** Where the monitor is: the banner is up, the monitor rises, it is on, powers off, and sinks (to the player's close, or away after the contract). */
type MonitorPhase = "banner" | "rising" | "on" | "off" | "sinking";
export interface MonitorState {
  phase: MonitorPhase;
  powered: "dark" | "on" | "lit" | "off";
  sunkAway: boolean;
  bannerLeaving: boolean;
  bannerGone: boolean;
}
const FIRST_MONITOR: MonitorState = { phase: "banner", powered: "dark", sunkAway: false, bannerLeaving: false, bannerGone: false };

export interface Timers {
  /** Runs `callback` after `delay` milliseconds, or at once when the terminal is not animated. */
  later: (callback: () => void, delay: number) => void;
  clear: () => void;
  /** A click: the animation that is running goes to its end at once. */
  skip: () => void;
}

export function useTimers(animated: boolean): Timers {
  const queue = useRef<SkippableTimers>(undefined);
  queue.current ??= new SkippableTimers();
  const later = useCallback((callback: () => void, delay: number) => queue.current?.later(callback, stepMs(animated, delay)), [animated]);
  const clear = useCallback(() => queue.current?.clear(), []);
  const skip = useCallback(() => queue.current?.skip(), []);
  useEffect(() => clear, [clear]);
  return useMemo(() => ({ later, clear, skip }), [later, clear, skip]);
}

export interface Monitor {
  state: MonitorState;
  /** Powers the tube off and sinks the monitor (down for a close, back and away after the contract); `after` runs when it is gone. */
  powerDown: (sink: "close" | "away", after: () => void) => void;
}

/** The way in: banner, rising monitor, the tube lighting up; `onBooted` runs when the boot screen is over. */
export function useMonitor({ later, clear }: Timers, onBooted: () => void): Monitor {
  const [state, setState] = useState(FIRST_MONITOR);
  const booted = useRef(onBooted);
  booted.current = onBooted;
  useEffect(() => {
    const { bannerEnterMs, bannerHoldMs, bannerLeaveMs, powerOnMs, bootTotalMs } = TERMINAL_TIMING;
    const open = bannerEnterMs + bannerHoldMs;
    setState(FIRST_MONITOR);
    later(() => setState((now) => ({ ...now, bannerLeaving: true, phase: "rising", powered: "on" })), open);
    later(() => setState((now) => ({ ...now, bannerGone: true })), open + bannerLeaveMs);
    later(() => setState((now) => ({ ...now, phase: "on", powered: "lit" })), open + powerOnMs);
    later(() => booted.current(), open + powerOnMs + bootTotalMs);
  }, [later]);
  const powerDown = useCallback(
    (sink: "close" | "away", after: () => void) => {
      clear();
      setState((now) => ({ ...now, phase: "off", powered: "off" }));
      later(() => {
        setState((now) => ({ ...now, phase: "sinking", sunkAway: sink === "away" }));
        later(after, TERMINAL_TIMING.monitorSinkMs + (sink === "away" ? TERMINAL_TIMING.afterSinkMs : 0));
      }, TERMINAL_TIMING.powerOffMs);
    },
    [clear, later],
  );
  return { state, powerDown };
}

export interface Session {
  snapshot: RemoteHostSnapshot | undefined;
  connect: (target: RemoteTarget) => void;
  disconnect: () => void;
  /** Lets go of the connection without closing it, for the Hero Select that follows the flight. */
  release: () => RemoteHost | undefined;
  send: (message: ClientMessage) => void;
}

/** The connection to the online server: one remote host at a time, mirrored into React. */
export function useSession(serverUrl: string | undefined, resume?: RemoteHost): Session {
  const [snapshot, setSnapshot] = useState<RemoteHostSnapshot>();
  const host = useRef<RemoteHost | undefined>(undefined);
  const stop = useRef<(() => void) | undefined>(undefined);
  const disconnect = useCallback(() => {
    stop.current?.();
    stop.current = undefined;
    host.current?.close();
    host.current = undefined;
    forgetOnlineHost();
    setSnapshot(undefined);
  }, []);
  const release = useCallback(() => {
    stop.current?.();
    stop.current = undefined;
    const kept = host.current;
    host.current = undefined;
    setSnapshot(undefined);
    return kept;
  }, []);
  const connect = useCallback(
    (target: RemoteTarget) => {
      if (!serverUrl) return;
      disconnect();
      const next = createBrowserRemoteHost(serverUrl);
      host.current = next;
      stop.current = next.subscribe(setSnapshot);
      setSnapshot(next.snapshot());
      next.connect(target);
    },
    [disconnect, serverUrl],
  );
  const send = useCallback((message: ClientMessage) => host.current?.send(message), []);
  // A terminal that opens after a match (Play Again) goes on with the connection of that contract. Declared before the effect that closes the connection:
  // letting go of it at the end of the effect is not closing it.
  useEffect(() => {
    if (!resume) return;
    host.current = resume;
    stop.current = resume.subscribe(setSnapshot);
    setSnapshot(resume.snapshot());
    return () => {
      stop.current?.();
      stop.current = undefined;
      host.current = undefined;
    };
  }, [resume]);
  useEffect(() => disconnect, [disconnect]);
  return { snapshot, connect, disconnect, release, send };
}

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function keepName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // A full or missing storage only costs the player typing the name again.
  }
}

/** `POST /lobbies`: a room with a fresh Lobby id; `undefined` when the server did not answer. */
async function createLobby(serverUrl: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${serverUrl.replace(/\/+$/, "").replace(/^ws/, "http")}/lobbies`, { method: "POST" });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { lobbyId?: unknown };
    return typeof body.lobbyId === "string" ? body.lobbyId : undefined;
  } catch {
    return undefined;
  }
}

export interface FlowOptions {
  serverUrl: string | undefined;
  /** The terminal opens in the Lobby of the contract that was just played (Play Again), not in the menu. */
  resumed?: boolean;
  inviteLobbyId: string | undefined;
  onClose: () => void;
  onDepart: () => void;
}

export interface Flow {
  screen: Screen;
  name: string;
  setName: (name: string) => void;
  setScreen: (screen: Screen) => void;
  /** After the boot screen: the menu. */
  openMenu: () => void;
  pick: (option: "solo" | "match" | "create" | "join") => void;
  /** A dark option of the menu was tapped: the sound of a blocked key, and the ID field shakes. */
  deny: () => void;
  join: (value: string) => void;
  backToMenu: () => void;
  close: () => void;
  /** What a server answer does to the screen. */
  follow: (step: ServerStep, rows: SeatRow[], lobbyId: string) => void;
}

export function useFlow(options: FlowOptions, timers: Timers, monitor: Monitor, session: Session): Flow {
  const { serverUrl, inviteLobbyId, resumed, onClose, onDepart } = options;
  const [screen, setScreen] = useState<Screen>({ kind: "boot" });
  const [name, setName] = useState(readName);
  const { later, clear } = timers;
  const { connect, disconnect, release } = session;

  const takeContract = useCallback(
    (rows: SeatRow[], lobbyId: string, online: boolean) => {
      clear();
      setScreen({ kind: "assign", rows, clients: clientsFor(lobbyId) });
      later(() => {
        // An online contract keeps its connection: the Hero Select of the hangar goes on with it. A solo mission has none.
        const kept = online ? release() : undefined;
        if (kept) holdOnlineHost(kept);
        else disconnect();
        monitor.powerDown("away", onDepart);
      }, TERMINAL_TIMING.assignBarMs);
    },
    [clear, later, disconnect, release, monitor, onDepart],
  );
  const backToMenu = useCallback(() => {
    disconnect();
    setScreen({ kind: "menu", shakes: 0 });
  }, [disconnect]);
  const openMenu = useCallback(() => {
    if (resumed) return setScreen({ kind: "lobby" });
    setScreen({ kind: "menu", shakes: 0, ...(inviteLobbyId ? { message: "CONTRACT LINK READY: enter your ID, then choose JOIN BY LINK." } : {}) });
  }, [inviteLobbyId, resumed]);

  const pick = (option: "solo" | "match" | "create" | "join") => {
    const valid = operatorName(name);
    if (option === "solo") return takeContract(soloRows(), String(Date.now()), false);
    if (!valid) {
      gameAudio.playUi("terminalDenied");
      return setScreen((now) => ({ kind: "menu", message: TERMINAL_TEXT.nameRejected, shakes: now.kind === "menu" ? now.shakes + 1 : 1 }));
    }
    keepName(valid);
    setName(valid);
    if (option === "join") return setScreen({ kind: "join", value: inviteLobbyId ?? "" });
    if (option === "match") {
      connect({ kind: "queue", name: valid });
      return setScreen({ kind: "queue", matched: false });
    }
    void (async () => {
      const lobbyId = serverUrl ? await createLobby(serverUrl) : undefined;
      if (!lobbyId) return setScreen({ kind: "failure" });
      connect({ kind: "lobby", lobbyId, name: valid });
      setScreen({ kind: "lobby" });
    })();
  };

  const deny = () => {
    gameAudio.playUi("terminalDenied");
    setScreen((now) => (now.kind === "menu" ? { ...now, shakes: now.shakes + 1 } : now));
  };

  const join = (value: string) => {
    const lobbyId = lobbyIdFromInput(value);
    const valid = operatorName(name);
    if (!lobbyId || !valid) return setScreen({ kind: "join", value, message: refusalText(ErrorReason.LobbyNotFound) });
    connect({ kind: "lobby", lobbyId, name: valid });
    setScreen({ kind: "join", value });
  };

  const close = () => {
    disconnect();
    monitor.powerDown("close", onClose);
  };

  const follow = (step: ServerStep, rows: SeatRow[], lobbyId: string) => {
    if (step.step === "take") return takeContract(rows, lobbyId, true);
    if (step.step === "lobby") return setScreen({ kind: "lobby" });
    if (step.step === "matched") {
      setScreen({ kind: "queue", matched: true });
      return later(() => {
        const valid = operatorName(name);
        if (valid) connect({ kind: "lobby", lobbyId: step.lobbyId, name: valid });
        setScreen({ kind: "lobby" });
      }, TERMINAL_TIMING.matchFoundMs);
    }
    disconnect();
    if (step.step === "kicked") return setScreen({ kind: "menu", shakes: 0, message: TERMINAL_TEXT.kicked });
    setScreen(step.step === "failure" ? { kind: "failure" } : { kind: "join", value: screen.kind === "join" ? screen.value : "", message: step.message });
  };

  return { screen, name, setName, setScreen, openMenu, pick, deny, join, backToMenu, close, follow };
}

/** Moves the screen along when the server says something (a refusal, a Lobby, a match, the line closing). */
export function useServerFollow(flow: Flow, session: Session): void {
  const { screen, follow } = flow;
  const { snapshot } = session;
  useEffect(() => {
    if (!snapshot || (screen.kind !== "join" && screen.kind !== "queue" && screen.kind !== "lobby")) return;
    const step = serverStep(screen.kind, snapshot, screen.kind === "queue" && screen.matched);
    if (step) follow(step, snapshot.lobby ? seatRowsOf(snapshot.lobby, snapshot.seat) : [], snapshot.lobbyId ?? "");
  }, [snapshot, screen.kind]); // a step follows a new answer of the server or a new screen, not a new closure
}
