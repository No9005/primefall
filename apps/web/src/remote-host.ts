// The remote host client (ADR 0028): the Seat-level host interface over a WebSocket to apps/server, so the game code cannot
// tell it from the local host. It also keeps the connection: Seat Token in storage, reconnect with backoff, a connection
// state for the UI, the server's absolute deadline as a countdown on the local clock, and server error reasons as typed values.
// No screen here. Everything with a side effect (socket, storage, clock, timers) is passed in, so tests run without a browser.

import type { CommitState, HeroPlan, MatchEvent, SeatId, SeatMatchHost, SeatView } from "game-core";
import {
  type ClientMessage,
  ClientMessageType,
  encodeMessage,
  ErrorReason,
  LobbyPhase,
  type LobbySeat,
  parseServerMessage,
  type SeatState,
  type ServerMessage,
  ServerMessageType,
} from "protocol";

export const ConnectionState = {
  Connecting: "connecting",
  Connected: "connected",
  Reconnecting: "reconnecting",
  Closed: "closed",
} as const;
export type ConnectionState = (typeof ConnectionState)[keyof typeof ConnectionState];

/** Where to connect: a Lobby by its id, or the public waiting list. */
export type RemoteTarget = { kind: "lobby"; lobbyId: string; name: string } | { kind: "queue"; name: string };

/**
 * The part of a browser `WebSocket` the client uses.
 * @internal Exported for its test.
 */
export interface SocketLike {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface RemoteHostOptions {
  /** `http(s)://` or `ws(s)://` base URL of apps/server. */
  serverUrl: string;
  createSocket: (url: string) => SocketLike;
  storage: TokenStorage;
  /** Local clock in milliseconds. */
  now: () => number;
  /** The server's clock in milliseconds (`GET /time`). A failure leaves the offset at 0. */
  fetchServerTime: () => Promise<number>;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** Reconnect attempts in a row before the connection is closed for good. */
  maxReconnects?: number;
}

export interface RemoteHostSnapshot {
  connection: ConnectionState;
  lobbyId?: string;
  seat?: SeatId;
  lobby?: { phase: LobbyPhase; hostSeat?: SeatId; /** Made by Matchmaking: a public Lobby (its host was chosen at random). */ matchmade?: boolean; seats: readonly LobbySeat[] };
  seatStates: readonly { seat: SeatId; state: SeatState }[];
  round?: number;
  /** The end of the planning timer of the current Round, on the local clock. */
  deadline?: number;
  view?: SeatView;
  events: readonly MatchEvent[];
  commits?: CommitState;
  queue?: { waiting: number; windowEndsAt: number };
  /** The wait window ended with this human alone: no Lobby was made. */
  queueAlone: boolean;
  matched?: { lobbyId: string; seat: SeatId };
  /** The host put this human out of the Lobby. */
  kicked?: boolean;
  /** The last reason the server refused something; the next Lobby update clears it. */
  error?: ErrorReason;
}

export interface RemoteHost extends SeatMatchHost {
  /** Opens the connection. Call once; later reconnects are automatic. */
  connect(target: RemoteTarget): void;
  /** Closes the connection for good (no reconnect). */
  close(): void;
  send(message: ClientMessage): void;
  /** Hands in the plan of the own Seat for the current Round. */
  submitPlan(seat: SeatId, plan: HeroPlan, now?: number): Promise<CommitState>;
  commit(): void;
  snapshot(): RemoteHostSnapshot;
  subscribe(listener: (snapshot: RemoteHostSnapshot) => void): () => void;
  /** Milliseconds left of the planning timer on the local clock, `undefined` before the first Round starts. */
  remainingMs(): number | undefined;
  /** Server clock minus local clock, measured at the last connect. */
  clockOffsetMs(): number;
}

type RoundMessage = Extract<ClientMessage, { type: typeof ClientMessageType.SubmitPlan | typeof ClientMessageType.Commit }>;
const isRoundMessage = (message: ClientMessage): message is RoundMessage => message.type === ClientMessageType.SubmitPlan || message.type === ClientMessageType.Commit;

/** The plan and the Commit handed in while the line is down (the screen says "Commit queued"): sent once it is back, the latest of each, and none of a Round that is over. */
function createRoundQueue() {
  let queued: RoundMessage[] = [];
  return {
    keep(message: ClientMessage) {
      if (isRoundMessage(message)) queued = [...queued.filter((entry) => entry.type !== message.type), message];
    },
    dropBefore(round: number) {
      queued = queued.filter((entry) => entry.round >= round);
    },
    take(): RoundMessage[] {
      const taken = queued;
      queued = [];
      return taken;
    },
  };
}

const TOKEN_KEY = "primefall.seatToken";
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 10_000;
const REPLACED_CLOSE_CODE = 4000;
/** The server closes with this after the host put the human out; there is nothing to reconnect to. */
const KICKED_CLOSE_CODE = 4001;
const SOCKET_OPEN = 1;

/** @internal Exported for its test. */
export const seatTokenKey = (lobbyId?: string): string => (lobbyId ? `${TOKEN_KEY}.${lobbyId}` : TOKEN_KEY);

/**
 * `https://x` becomes `wss://x`, `http://x` becomes `ws://x`; a trailing slash is dropped.
 * @internal Exported for its test.
 */
export function toWebSocketBase(serverUrl: string): string {
  return serverUrl.replace(/\/+$/, "").replace(/^http/, "ws");
}

/** The server URL from the build config (Vite env `VITE_SERVER_URL`); `undefined` when this build has no online play. */
export const configuredServerUrl = (): string | undefined => (import.meta.env.VITE_SERVER_URL as string | undefined) || undefined;

/** A state value with subscribers and `until`, which waits for a value to appear in it. */
function createStore<T>(initial: T) {
  let state = initial;
  const listeners = new Set<(value: T) => void>();
  let waiters: (() => void)[] = [];
  return {
    get: () => state,
    update(patch: Partial<T>) {
      state = { ...state, ...patch };
      const ready = waiters;
      waiters = [];
      ready.forEach((resume) => resume());
      listeners.forEach((listener) => listener(state));
    },
    async until<V>(read: () => V | undefined): Promise<V> {
      for (;;) {
        const value = read();
        if (value !== undefined) return value;
        await new Promise<void>((resume) => waiters.push(resume));
      }
    },
    subscribe(listener: (value: T) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function connectionUrl(wsBase: string, target: RemoteTarget, token: string | null): string {
  if (target.kind === "queue") return `${wsBase}/queue`;
  return `${wsBase}/lobby/${encodeURIComponent(target.lobbyId)}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

/** The first message after connecting: join the Lobby or queue, returning with the Seat Token when there is one. */
function helloMessage(target: RemoteTarget, token: string | null): ClientMessage {
  const seatToken = token ? { seatToken: token } : {};
  if (target.kind === "queue") return { type: ClientMessageType.Queue, name: target.name, ...seatToken };
  return { type: ClientMessageType.Join, name: target.name, ...seatToken };
}

/** Server clock minus local clock; 0 when the server time cannot be read. */
async function measureClockOffset(now: () => number, fetchServerTime: () => Promise<number>): Promise<number> {
  const sentAt = now();
  try {
    const serverNow = await fetchServerTime();
    // The server read its clock about half a round trip after we asked.
    return Number.isFinite(serverNow) ? serverNow - (sentAt + now()) / 2 : 0;
  } catch {
    return 0;
  }
}

/** Keeps the Seat Token the server gives. `key` is the storage key of the connected target. */
function keepSeatToken(storage: TokenStorage, message: ServerMessage, key: string): void {
  if (message.type === ServerMessageType.Joined) storage.setItem(key, message.seatToken);
  // The token belongs to the new Lobby; the caller connects to it next.
  if (message.type === ServerMessageType.Matched) {
    storage.setItem(seatTokenKey(message.lobbyId), message.seatToken);
    storage.setItem(seatTokenKey(), message.seatToken);
  }
}

/** The state of a match that is over: a Lobby that opens again (for the next contract) starts without it. */
const NO_MATCH: Partial<RemoteHostSnapshot> = { view: undefined, events: [], commits: undefined, round: undefined, deadline: undefined };
const isNewContract = (phase: LobbyPhase): boolean => phase === LobbyPhase.Open || phase === LobbyPhase.HeroSelect;

/** What a server message changes in the snapshot. Absolute times (the server's clock) are moved to the local clock. */
function snapshotPatch(message: ServerMessage, serverOffset: number): Partial<RemoteHostSnapshot> {
  switch (message.type) {
    case ServerMessageType.Joined:
      return { lobbyId: message.lobbyId, ...(message.seat ? { seat: message.seat } : {}) };
    case ServerMessageType.Lobby:
      return { error: undefined, ...(isNewContract(message.phase) ? NO_MATCH : {}), lobby: { phase: message.phase, seats: message.seats, ...(message.hostSeat ? { hostSeat: message.hostSeat } : {}), ...(message.matchmade ? { matchmade: true } : {}) } };
    case ServerMessageType.MatchStart:
      return { seat: message.seat };
    case ServerMessageType.RoundStart:
      return { round: message.round, deadline: message.deadline - serverOffset };
    case ServerMessageType.SeatView:
      return { view: message.view, seat: message.view.seat };
    case ServerMessageType.Events:
      return { events: message.events };
    case ServerMessageType.Commits:
      return { commits: message.commits, ...(message.commits.deadline === undefined ? {} : { deadline: message.commits.deadline - serverOffset }) };
    case ServerMessageType.SeatStates:
      return { seatStates: message.seats };
    case ServerMessageType.Error:
      return { error: message.reason };
    default:
      return queuePatch(message, serverOffset);
  }
}

function queuePatch(message: ServerMessage, serverOffset: number): Partial<RemoteHostSnapshot> {
  switch (message.type) {
    case ServerMessageType.QueueStatus:
      return { queue: { waiting: message.waiting, windowEndsAt: message.windowEndsAt - serverOffset } };
    case ServerMessageType.QueueAlone:
      return { queueAlone: true };
    case ServerMessageType.Matched:
      return { matched: { lobbyId: message.lobbyId, seat: message.seat } };
    case ServerMessageType.Kicked:
      return { kicked: true };
    default:
      return {};
  }
}

/** The Seat-level host methods over the store: they wait for the server's answers. */
function seatHostMethods(store: ReturnType<typeof createStore<RemoteHostSnapshot>>, send: (message: ClientMessage) => void) {
  const round = () => store.get().view?.round ?? store.get().round;
  const commits = () => store.until(() => store.get().commits);
  return {
    commit() {
      const current = round();
      if (current !== undefined) send({ type: ClientMessageType.Commit, round: current });
    },
    async submitPlan(_seat: SeatId, plan: HeroPlan): Promise<CommitState> {
      const current = await store.until(round);
      send({ type: ClientMessageType.SubmitPlan, round: current, plan });
      return commits();
    },
    // The server owns the planning timer and resolves the Round itself; there is nothing to advance.
    advance: commits,
    commitState: commits,
    getSeatView: () => store.until(() => store.get().view),
    getSeatEvents: async () => store.get().events,
  };
}

/** @internal Exported for its test. */
export function createRemoteHost(options: RemoteHostOptions): RemoteHost {
  const { createSocket, storage, now, fetchServerTime, setTimer, clearTimer, maxReconnects = 8 } = options;
  const wsBase = toWebSocketBase(options.serverUrl);

  const store = createStore<RemoteHostSnapshot>({ connection: ConnectionState.Connecting, seatStates: [], events: [], queueAlone: false });
  const { update } = store;
  let target: RemoteTarget | undefined;
  let socket: SocketLike | undefined;
  let serverOffset = 0;
  let attempts = 0;
  let retryTimer: unknown;
  let closedByUs = false;

  const tokenKey = () => (target?.kind === "lobby" ? seatTokenKey(target.lobbyId) : seatTokenKey());

  const queue = createRoundQueue();
  const send = (message: ClientMessage) => (socket?.readyState === SOCKET_OPEN ? socket.send(encodeMessage(message)) : queue.keep(message));

  const measureOffset = async () => void (serverOffset = await measureClockOffset(now, fetchServerTime));

  const handle = (message: ServerMessage) => {
    if (message.type === ServerMessageType.RoundStart) queue.dropBefore(message.round);
    keepSeatToken(storage, message, tokenKey());
    update(snapshotPatch(message, serverOffset));
  };

  const open = () => {
    if (!target) return;
    const current = target;
    const ws = createSocket(connectionUrl(wsBase, current, storage.getItem(tokenKey())));
    socket = ws;
    ws.onopen = () => {
      if (socket !== ws) return;
      attempts = 0;
      update({ connection: ConnectionState.Connected });
      send(helloMessage(current, storage.getItem(tokenKey())));
      queue.take().forEach(send);
    };
    ws.onmessage = (event) => {
      if (socket !== ws) return;
      // A message the protocol parser refuses is dropped: the server is trusted, but a broken frame must not break the game.
      const parsed = parseServerMessage(event.data);
      if (parsed.ok) handle(parsed.message);
    };
    ws.onerror = () => undefined;
    ws.onclose = (event) => {
      if (socket !== ws) return;
      socket = undefined;
      if (closedByUs || event.code === REPLACED_CLOSE_CODE || event.code === KICKED_CLOSE_CODE || attempts >= maxReconnects) {
        update({ connection: ConnectionState.Closed });
        return;
      }
      update({ connection: ConnectionState.Reconnecting });
      retryTimer = setTimer(() => {
        void measureOffset().then(open);
      }, Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempts));
      attempts += 1;
    };
  };

  return {
    connect(next) {
      target = next;
      closedByUs = false;
      update({ connection: ConnectionState.Connecting });
      void measureOffset().then(open);
    },
    close() {
      closedByUs = true;
      queue.take(); // nothing queued is sent after a deliberate close
      if (retryTimer !== undefined) clearTimer(retryTimer);
      const ws = socket;
      socket = undefined;
      ws?.close();
      update({ connection: ConnectionState.Closed });
    },
    send,
    ...seatHostMethods(store, send),
    snapshot: store.get,
    subscribe: store.subscribe,
    remainingMs() {
      const { deadline } = store.get();
      return deadline === undefined ? undefined : Math.max(0, deadline - now());
    },
    clockOffsetMs: () => serverOffset,
  };
}

/** The host for a browser: real WebSocket, `localStorage`, `Date.now` and `GET /time`. */
export function createBrowserRemoteHost(serverUrl: string): RemoteHost {
  const httpBase = serverUrl.replace(/\/+$/, "").replace(/^ws/, "http");
  return createRemoteHost({
    serverUrl,
    createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
    storage: localStorage,
    now: () => Date.now(),
    fetchServerTime: async () => Number(await (await fetch(`${httpBase}/time`)).text()),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
}
