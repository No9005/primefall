import { describe, expect, it } from "vitest";
import { ClientMessageType, encodeMessage, ErrorReason, LobbyPhase, type ServerMessage, ServerMessageType } from "protocol";
import { ConnectionState, createRemoteHost, type RemoteHost, seatTokenKey, type SocketLike, toWebSocketBase } from "./remote-host";

const TOKEN = "abcdefghijklmnop1234";

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message: ServerMessage | string) {
    this.onmessage?.({ data: typeof message === "string" ? message : encodeMessage(message) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function setup(options: { clock?: { local: number; server: number }; stored?: Record<string, string>; maxReconnects?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const store = new Map(Object.entries(options.stored ?? {}));
  const timers: { callback: () => void; ms: number }[] = [];
  let local = options.clock?.local ?? 1000;
  const skew = (options.clock?.server ?? local) - local;
  const host: RemoteHost = createRemoteHost({
    serverUrl: "https://server.example/",
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) },
    now: () => local,
    fetchServerTime: async () => local + skew,
    setTimer: (callback, ms) => timers.push({ callback, ms }),
    clearTimer: () => undefined,
    maxReconnects: options.maxReconnects,
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { host, sockets, store, timers, flush, setLocal: (value: number) => (local = value) };
}

const EMPTY_SEATS = ["left-0", "left-1", "left-2", "right-0", "right-1", "right-2"].map((seat) => ({ seat, kind: "empty" })) as never;

describe("remote host client", () => {
  it("connects to a Lobby, joins, and keeps the Seat Token it is given", async () => {
    const { host, sockets, store, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    expect(host.snapshot().connection).toBe(ConnectionState.Connecting);
    await flush();
    expect(sockets[0]!.url).toBe("wss://server.example/lobby/ABC234");
    sockets[0]!.open();
    expect(host.snapshot().connection).toBe(ConnectionState.Connected);
    expect(sockets[0]!.sent).toEqual([{ type: ClientMessageType.Join, name: "Ada" }]);
    sockets[0]!.receive({ type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: TOKEN, seat: "left-1" });
    expect(store.get(seatTokenKey("ABC234"))).toBe(TOKEN);
    expect(host.snapshot().seat).toBe("left-1");
  });

  it("forgets the match of the last contract when the Lobby opens again, but keeps it while the Lobby only says the match is finished", async () => {
    const { host, sockets, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.receive({ type: ServerMessageType.SeatView, view: { seat: "left-1", round: 7 } as never });
    sockets[0]!.receive({ type: ServerMessageType.Lobby, phase: LobbyPhase.Finished, seats: EMPTY_SEATS });
    expect(host.snapshot().view?.round).toBe(7);
    sockets[0]!.receive({ type: ServerMessageType.Lobby, phase: LobbyPhase.Open, seats: EMPTY_SEATS });
    expect(host.snapshot().view).toBeUndefined();
    expect(host.snapshot().events).toEqual([]);
  });

  it("reconnects with backoff and returns with the stored token", async () => {
    const { host, sockets, timers, flush } = setup({ stored: { [seatTokenKey("ABC234")]: TOKEN } });
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.drop();
    expect(host.snapshot().connection).toBe(ConnectionState.Reconnecting);
    expect(timers[0]!.ms).toBe(500);
    timers[0]!.callback();
    await flush();
    expect(sockets[1]!.url).toBe(`wss://server.example/lobby/ABC234?token=${TOKEN}`);
    sockets[1]!.drop();
    expect(timers[1]!.ms).toBe(1000);
    timers[1]!.callback();
    await flush();
    sockets[2]!.open();
    expect(sockets[2]!.sent).toEqual([{ type: ClientMessageType.Join, name: "Ada", seatToken: TOKEN }]);
    expect(host.snapshot().connection).toBe(ConnectionState.Connected);
    // A successful connection resets the backoff.
    sockets[2]!.drop();
    expect(timers[2]!.ms).toBe(500);
  });

  it("closes after too many failed attempts, when replaced, and when closed by the caller", async () => {
    const failing = setup({ maxReconnects: 1 });
    failing.host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await failing.flush();
    failing.sockets[0]!.drop();
    failing.timers[0]!.callback();
    await failing.flush();
    failing.sockets[1]!.drop();
    expect(failing.host.snapshot().connection).toBe(ConnectionState.Closed);

    const replaced = setup();
    replaced.host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await replaced.flush();
    replaced.sockets[0]!.open();
    replaced.sockets[0]!.drop(4000);
    expect(replaced.host.snapshot().connection).toBe(ConnectionState.Closed);
    expect(replaced.timers).toHaveLength(0);

    const closed = setup();
    closed.host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await closed.flush();
    closed.sockets[0]!.open();
    closed.host.close();
    closed.sockets[0]!.drop();
    expect(closed.host.snapshot().connection).toBe(ConnectionState.Closed);
    expect(closed.timers).toHaveLength(0);
  });

  it("turns the server's absolute deadline into a countdown on a skewed clock", async () => {
    // The server's clock is 60 s ahead of ours.
    const { host, sockets, flush, setLocal } = setup({ clock: { local: 10_000, server: 70_000 } });
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    expect(host.clockOffsetMs()).toBe(60_000);
    expect(host.remainingMs()).toBeUndefined();
    sockets[0]!.receive({ type: ServerMessageType.RoundStart, round: 1, deadline: 130_000 });
    expect(host.remainingMs()).toBe(60_000);
    setLocal(40_000);
    expect(host.remainingMs()).toBe(30_000);
    setLocal(99_000);
    expect(host.remainingMs()).toBe(0);
  });

  it("exposes server error reasons as typed values", async () => {
    const { host, sockets, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.receive({ type: ServerMessageType.Error, reason: ErrorReason.StaleRound });
    expect(host.snapshot().error).toBe(ErrorReason.StaleRound);
  });

  it("drops messages the protocol parser rejects", async () => {
    const { host, sockets, flush } = setup();
    let notified = 0;
    host.subscribe(() => (notified += 1));
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    const before = notified;
    sockets[0]!.receive("not json");
    sockets[0]!.receive(JSON.stringify({ type: "nonsense" }));
    sockets[0]!.receive(JSON.stringify({ type: ServerMessageType.RoundStart, round: "one", deadline: 5 }));
    sockets[0]!.receive(JSON.stringify({ type: ServerMessageType.Error, reason: "madeUp" }));
    expect(notified).toBe(before);
    expect(host.snapshot().error).toBeUndefined();
    expect(host.remainingMs()).toBeUndefined();
  });

  it("queues with the stored token and keeps the token of the Lobby it is matched to", async () => {
    const { host, sockets, store, flush } = setup({ stored: { [seatTokenKey()]: TOKEN } });
    host.connect({ kind: "queue", name: "Ada" });
    await flush();
    expect(sockets[0]!.url).toBe("wss://server.example/queue");
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual([{ type: ClientMessageType.Queue, name: "Ada", seatToken: TOKEN }]);
    const newToken = "zyxwvutsrqponmlk9876";
    sockets[0]!.receive({ type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: newToken, seat: "right-0" });
    expect(store.get(seatTokenKey("ABC234"))).toBe(newToken);
    expect(host.snapshot().matched).toEqual({ lobbyId: "ABC234", seat: "right-0" });
  });

  it("works as a Seat host: waits for the view, sends the plan for the current Round, and commits", async () => {
    const { host, sockets, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.sent.length = 0;
    const view = host.getSeatView("left-0");
    const plan = { heroId: "h1", queue: [] };
    const commits = host.submitPlan("left-0", plan, 0);
    sockets[0]!.receive({ type: ServerMessageType.SeatView, view: { seat: "left-0", round: 3 } as never });
    expect((await view).round).toBe(3);
    await flush();
    expect(sockets[0]!.sent).toEqual([{ type: ClientMessageType.SubmitPlan, round: 3, plan }]);
    const state = { round: 3, seats: [{ seat: "left-0" as const, kind: "human" as const, committed: false }] };
    sockets[0]!.receive({ type: ServerMessageType.Commits, commits: state });
    expect(await commits).toEqual(state);
    host.commit();
    expect(sockets[0]!.sent[1]).toEqual({ type: ClientMessageType.Commit, round: 3 });
  });

  it("keeps the plan and the Commit handed in without a line and sends them when it is back", async () => {
    const { host, sockets, timers, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.drop();
    const plan = { heroId: "h1", queue: [] };
    host.send({ type: ClientMessageType.SubmitPlan, round: 3, plan: { heroId: "h1", queue: [{ kind: "wait" }] as never } });
    host.send({ type: ClientMessageType.SubmitPlan, round: 3, plan });
    host.send({ type: ClientMessageType.Commit, round: 3 });
    timers[0]!.callback();
    await flush();
    sockets[1]!.open();
    expect(sockets[1]!.sent).toEqual([
      { type: ClientMessageType.Join, name: "Ada" },
      { type: ClientMessageType.SubmitPlan, round: 3, plan },
      { type: ClientMessageType.Commit, round: 3 },
    ]);
  });

  it("drops a queued plan once the next Round has started", async () => {
    const { host, sockets, timers, flush } = setup();
    host.connect({ kind: "lobby", lobbyId: "ABC234", name: "Ada" });
    await flush();
    sockets[0]!.open();
    sockets[0]!.drop();
    host.send({ type: ClientMessageType.Commit, round: 3 });
    timers[0]!.callback();
    await flush();
    sockets[1]!.onmessage?.({ data: encodeMessage({ type: ServerMessageType.RoundStart, round: 4, deadline: 99_000 }) });
    sockets[1]!.open();
    expect(sockets[1]!.sent).toEqual([{ type: ClientMessageType.Join, name: "Ada" }]);
  });

  it("derives the WebSocket base from an http or ws URL", () => {
    expect(toWebSocketBase("https://a.example/")).toBe("wss://a.example");
    expect(toWebSocketBase("http://localhost:8787")).toBe("ws://localhost:8787");
    expect(toWebSocketBase("ws://x")).toBe("ws://x");
  });
});
