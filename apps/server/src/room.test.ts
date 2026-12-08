import { ALL_SEATS, HeroClass, type HeroPlan, type SeatId, seatId, SquadId } from "game-core";
import { ClientMessageType, ErrorReason, type ServerMessage, ServerMessageType } from "protocol";
import { describe, expect, it, vi } from "vitest";
import { MatchRoom } from "./match-room";
import { applyEvent, createRoom, type Output, restoreRoom, type Room, RoomPhase, type RoomSeat, type RoomSetup } from "./room";
import { handleRequest } from "./worker";

const LEFT = seatId(SquadId.Left, 0);
const RIGHT = seatId(SquadId.Right, 0);
const T0 = 1_000_000;
const PLANNING_MS = 60_000;
const TOKEN_LEFT = "a".repeat(32);
const TOKEN_RIGHT = "b".repeat(32);

const setup = (): RoomSetup => ({
  seed: 5,
  planningMs: PLANNING_MS,
  seats: Object.fromEntries(
    ALL_SEATS.map((seat): [SeatId, RoomSeat] => {
      if (seat === LEFT) return [seat, { kind: "human", heroClass: HeroClass.Bruiser, token: TOKEN_LEFT }];
      if (seat === RIGHT) return [seat, { kind: "human", heroClass: HeroClass.Assassin, token: TOKEN_RIGHT }];
      return [seat, { kind: "ai" }];
    }),
  ) as RoomSetup["seats"],
});

const idle = async (room: Room, seat: SeatId): Promise<HeroPlan> => ({ heroId: (await room.host.getSeatView(seat)).ownHero.id, queue: [] });

async function send(room: Room, seat: SeatId, type: "submitPlan" | "commit", now: number): Promise<Output[]> {
  const round = room.state.round;
  const plan = await idle(room, seat);
  if (type === "submitPlan") return applyEvent(room, { kind: "message", seat, message: { type: ClientMessageType.SubmitPlan, round, plan } }, { now });
  return applyEvent(room, { kind: "message", seat, message: { type: ClientMessageType.Commit, round } }, { now });
}

const handIn = async (room: Room, seat: SeatId, now: number): Promise<Output[]> => [...(await send(room, seat, "submitPlan", now)), ...(await send(room, seat, "commit", now))];
const only = (outputs: Output[], seat: SeatId, type: string) => outputs.filter((output) => output.seat === seat && output.message.type === type);

describe("room rules", () => {
  it("resolves once when both Seats commit, and gives each Seat only its own view and events", async () => {
    const room = createRoom(setup(), { now: T0 });
    const first = await handIn(room, LEFT, T0 + 1);
    expect(first.some((output) => output.message.type === ServerMessageType.SeatView)).toBe(false);
    const outputs = await handIn(room, RIGHT, T0 + 2);
    expect(room.state.round).toBe(2);
    expect(room.state.match.round).toBe(2);
    for (const seat of [LEFT, RIGHT]) {
      expect(only(outputs, seat, ServerMessageType.Events)).toHaveLength(1);
      const views = only(outputs, seat, ServerMessageType.SeatView).map((output) => (output.message as Extract<ServerMessage, { view: unknown }>).view);
      expect(views).toHaveLength(1);
      expect(views[0]!.seat).toBe(seat);
    }
    expect(outputs.every((output) => output.seat === LEFT || output.seat === RIGHT)).toBe(true);
    expect(room.state.deadline).toBe(T0 + 2 + PLANNING_MS);
  });

  it("never sends a draft or another Seat's plan or hand", async () => {
    const room = createRoom(setup(), { now: T0 });
    const outputs = [...(await send(room, LEFT, "submitPlan", T0 + 1)), ...(await handIn(room, RIGHT, T0 + 2))];
    const toRight = JSON.stringify(outputs.filter((output) => output.seat === RIGHT));
    const leftHand = (await room.host.getSeatView(LEFT)).ownHero.hand;
    expect(leftHand.length).toBeGreaterThan(0);
    expect(toRight).not.toContain('"hand":' + JSON.stringify(leftHand));
    expect(only(outputs, LEFT, ServerMessageType.Error)).toHaveLength(0);
  });

  it("waits for a missing plan, and resolves at the deadline with no client message", async () => {
    const room = createRoom(setup(), { now: T0 });
    await handIn(room, LEFT, T0 + 1);
    expect(await applyEvent(room, { kind: "alarm" }, { now: T0 + PLANNING_MS - 1 })).toEqual([]);
    expect(room.state.round).toBe(1);
    const outputs = await applyEvent(room, { kind: "alarm" }, { now: T0 + PLANNING_MS });
    expect(room.state.round).toBe(2);
    expect(only(outputs, RIGHT, ServerMessageType.Events)).toHaveLength(1);
  });

  it("refuses a stale Round, a commit without a plan and a second commit", async () => {
    const room = createRoom(setup(), { now: T0 });
    const stale = await applyEvent(room, { kind: "message", seat: LEFT, message: { type: ClientMessageType.Commit, round: 9 } }, { now: T0 });
    expect(stale[0]!.message).toEqual({ type: ServerMessageType.Error, reason: ErrorReason.StaleRound });
    const empty = await send(room, LEFT, "commit", T0);
    expect(empty[0]!.message).toEqual({ type: ServerMessageType.Error, reason: ErrorReason.InvalidPlan });
    await handIn(room, LEFT, T0);
    const again = await send(room, LEFT, "submitPlan", T0);
    expect(again[0]!.message).toEqual({ type: ServerMessageType.Error, reason: ErrorReason.WrongPhase });
  });

  it("continues after a restart with the same result as without one", async () => {
    const straight = createRoom(setup(), { now: T0 });
    let restarted = createRoom(setup(), { now: T0 });
    for (let round = 0; round < 3; round++) {
      const now = T0 + round * 1000;
      await handIn(straight, LEFT, now);
      await handIn(straight, RIGHT, now);
      // The state goes through JSON, as in storage; the second Round ends on the timer with one plan missing.
      restarted = await restoreRoom(JSON.parse(JSON.stringify(restarted.state)));
      await handIn(restarted, LEFT, now);
      restarted = await restoreRoom(JSON.parse(JSON.stringify(restarted.state)));
      await handIn(restarted, RIGHT, now);
    }
    expect(restarted.state).toEqual(straight.state);
    for (const seat of [LEFT, RIGHT]) expect(await restarted.host.getSeatView(seat)).toEqual(await straight.host.getSeatView(seat));
  });

  it("restores a Round that ended on its timer", async () => {
    const room = createRoom(setup(), { now: T0 });
    await handIn(room, LEFT, T0 + 1);
    await applyEvent(room, { kind: "alarm" }, { now: T0 + PLANNING_MS });
    const restored = await restoreRoom(JSON.parse(JSON.stringify(room.state)));
    expect(restored.state.round).toBe(2);
    expect(await restored.host.getSeatView(RIGHT)).toEqual(await room.host.getSeatView(RIGHT));
  });

  it("loads a room saved before version 3 by playing its plans once", async () => {
    const room = createRoom(setup(), { now: T0 });
    const history: Partial<Record<SeatId, HeroPlan>>[] = [];
    for (let round = 0; round < 3; round++) {
      history.push({ [LEFT]: await idle(room, LEFT), [RIGHT]: await idle(room, RIGHT) });
      await handIn(room, LEFT, T0);
      await handIn(room, RIGHT, T0);
    }
    const saved = { ...JSON.parse(JSON.stringify(room.state)), version: 2, history };
    delete saved.match;
    const restored = await restoreRoom(saved);
    expect(restored.state).toEqual(JSON.parse(JSON.stringify(room.state)));
    for (const seat of [LEFT, RIGHT]) expect(await restored.host.getSeatView(seat)).toEqual(await room.host.getSeatView(seat));
  });

  it("refuses a saved state of an unknown version", async () => {
    await expect(restoreRoom({ version: 0 })).rejects.toThrow("version");
  });

  it("ends the match when a side wins and stops the timer", async () => {
    const room = createRoom({ ...setup(), planningMs: 1 }, { now: T0 });
    let now = T0;
    while (room.state.phase === RoomPhase.Playing && room.state.round < 500) {
      now += 1;
      await applyEvent(room, { kind: "alarm" }, { now });
    }
    expect(room.state.phase).toBe(RoomPhase.Finished);
    expect((await room.host.getSeatView(LEFT)).result).toBeDefined();
  });
});

// A stand-in for Cloudflare's object state: storage, alarm and hibernatable sockets.
class FakeSocket {
  sent: ServerMessage[] = [];
  attachment: unknown = null;
  send(data: string): void {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }
  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }
  deserializeAttachment(): unknown {
    return this.attachment;
  }
  closed = false;
  close(): void {
    this.closed = true;
  }
}

class FakeState {
  stored = new Map<string, unknown>();
  alarm: number | null = null;
  sockets: FakeSocket[] = [];
  storage = {
    get: async (key: string) => this.stored.get(key),
    put: async (key: string, value: unknown) => void this.stored.set(key, JSON.parse(JSON.stringify(value))),
    setAlarm: async (time: number) => void (this.alarm = time),
    deleteAlarm: async () => void (this.alarm = null),
    delete: async (key: string) => this.stored.delete(key),
    deleteAll: async () => void this.stored.clear(),
  };
  blockConcurrencyWhile = (callback: () => Promise<void>) => callback();
  acceptWebSocket = (socket: FakeSocket) => void this.sockets.push(socket);
  getWebSockets = () => this.sockets;
}

const makeObject = (state: FakeState) => new MatchRoom(state as unknown as DurableObjectState);
/** An object whose storage already holds a running match, as after a Lobby started it. */
function objectWithMatch(state: FakeState): MatchRoom {
  state.stored.set("room", JSON.parse(JSON.stringify(createRoom(setup(), { now: Date.now() }).state)));
  return makeObject(state);
}
const asSocket = (socket: FakeSocket) => socket as unknown as WebSocket;
const text = (message: object) => JSON.stringify(message);

describe("match room object", () => {
  it("plays a Round over two connections, each getting only its own Seat's data, and the alarm resolves the next", async () => {
    const state = new FakeState();
    const object = objectWithMatch(state);
    const left = new FakeSocket();
    const right = new FakeSocket();
    await object.connect(LEFT, asSocket(left));
    await object.connect(RIGHT, asSocket(right));
    expect(left.sent.map((message) => message.type)).toEqual([ServerMessageType.MatchStart, ServerMessageType.RoundStart, ServerMessageType.SeatView, ServerMessageType.Commits, ServerMessageType.SeatStates, ServerMessageType.SeatStates]);

    const view = (socket: FakeSocket) => socket.sent.find((message) => message.type === ServerMessageType.SeatView) as Extract<ServerMessage, { view: unknown }>;
    for (const [socket, seat] of [[left, LEFT], [right, RIGHT]] as const) {
      const plan: HeroPlan = { heroId: view(socket).view.ownHero.id, queue: [] };
      await object.webSocketMessage(asSocket(socket), text({ type: ClientMessageType.SubmitPlan, round: 1, plan }));
      await object.webSocketMessage(asSocket(socket), text({ type: ClientMessageType.Commit, round: 1 }));
      expect(seat).toBeDefined();
    }
    expect(state.alarm).not.toBeNull();
    for (const socket of [left, right]) {
      expect(socket.sent.filter((message) => message.type === ServerMessageType.Events)).toHaveLength(1);
      const views = socket.sent.filter((message) => message.type === ServerMessageType.SeatView) as Extract<ServerMessage, { view: unknown }>[];
      expect(views.at(-1)!.view.seat).toBe(socket === left ? LEFT : RIGHT);
    }

    // A new object over the same storage resumes the match; its alarm resolves Round 2 with no message.
    const resumed = makeObject(state);
    const again = new FakeSocket();
    await resumed.connect(LEFT, asSocket(again));
    expect(again.sent.find((message) => message.type === ServerMessageType.RoundStart)).toMatchObject({ round: 2 });
    const before = (state.stored.get("room") as { round: number }).round;
    (state.stored.get("room") as { deadline: number }).deadline = Date.now() - 1;
    const overdue = makeObject(state);
    const watcher = new FakeSocket();
    await overdue.connect(LEFT, asSocket(watcher));
    await overdue.alarm();
    expect((state.stored.get("room") as { round: number }).round).toBe(before + 1);
    expect(watcher.sent.some((message) => message.type === ServerMessageType.Events)).toBe(true);
  });

  it("answers a malformed message with an error", async () => {
    const object = objectWithMatch(new FakeState());
    const socket = new FakeSocket();
    await object.connect(LEFT, asSocket(socket));
    await object.webSocketMessage(asSocket(socket), "not json");
    expect(socket.sent.at(-1)).toEqual({ type: ServerMessageType.Error, reason: ErrorReason.Malformed });
  });
});

describe("reconnect and idle deletion", () => {
  it("replaces an earlier connection of the same Seat and tells every Seat who plays what", async () => {
    const state = new FakeState();
    const object = objectWithMatch(state);
    const first = new FakeSocket();
    const second = new FakeSocket();
    const other = new FakeSocket();
    await object.connect(LEFT, asSocket(first));
    await object.connect(RIGHT, asSocket(other));
    await object.connect(LEFT, asSocket(second));
    expect(first.closed).toBe(true);
    state.sockets = state.sockets.filter((socket) => !socket.closed); // the runtime drops a closed socket
    expect(other.closed).toBe(false);
    const last = (socket: FakeSocket) => socket.sent.filter((message) => message.type === ServerMessageType.SeatStates).at(-1) as Extract<ServerMessage, { type: "seatStates" }>;
    expect(last(second).seats.find((entry) => entry.seat === LEFT)!.state).toBe("human");
    expect(last(second).seats.find((entry) => entry.seat === seatId(SquadId.Left, 1))!.state).toBe("ai");
    await object.webSocketClose(asSocket(second));
    expect(last(other).seats.find((entry) => entry.seat === LEFT)!.state).toBe("disconnected");
  });

  it("deletes a Lobby with nobody connected after 10 minutes: its state is gone and sockets are closed", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(T0);
      const state = new FakeState();
      const object = makeObject(state);
      await object.create("ABC234");
      const socket = new FakeSocket();
      await object.connect(undefined, asSocket(socket));
      await object.webSocketMessage(asSocket(socket), text({ type: ClientMessageType.Join, name: "Ada" }));
      await object.webSocketClose(asSocket(socket));
      expect(state.stored.size).toBeGreaterThan(0);
      const lingering = new FakeSocket();
      state.sockets.push(lingering);
      vi.setSystemTime(T0 + 10 * 60_000 + 1);
      await object.alarm();
      expect(state.stored.size).toBe(0);
      expect(state.alarm).toBeNull();
      expect(lingering.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("worker", () => {
  const requests: Request[] = [];
  const env = {
    ALLOWED_ORIGINS: "https://play.example, http://localhost:5173",
    MATCH_ROOM: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async (request: Request) => {
          requests.push(request);
          return new Response("routed");
        },
      }),
    },
  } as unknown as Parameters<typeof handleRequest>[1];
  const upgrade = (path: string, origin?: string) => new Request(`https://server.example${path}`, { headers: { Upgrade: "websocket", ...(origin ? { Origin: origin } : {}) } });

  it("answers /health with CORS headers for an allowed origin only", async () => {
    const ok = await handleRequest(new Request("https://server.example/health", { headers: { Origin: "https://play.example" } }), env);
    expect(await ok.text()).toBe("ok");
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://play.example");
    const other = await handleRequest(new Request("https://server.example/health", { headers: { Origin: "https://evil.example" } }), env);
    expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("answers /time with the server clock in milliseconds", async () => {
    const response = await handleRequest(new Request("https://server.example/time", { headers: { Origin: "https://play.example" } }), env);
    expect(Math.abs(Number(await response.text()) - Date.now())).toBeLessThan(5000);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://play.example");
  });

  it("routes a WebSocket upgrade of an allowed origin to the room, and refuses everything else", async () => {
    expect(await (await handleRequest(upgrade("/lobby/ABC234", "https://play.example"), env)).text()).toBe("routed");
    expect(requests).toHaveLength(1);
    expect((await handleRequest(upgrade("/lobby/ABC234", "https://evil.example"), env)).status).toBe(403);
    expect((await handleRequest(upgrade("/lobby/ABC234"), env)).status).toBe(403);
    expect((await handleRequest(upgrade("/lobby/nope", "https://play.example"), env)).status).toBe(400);
    expect((await handleRequest(new Request("https://server.example/lobby/ABC234", { headers: { Origin: "https://play.example" } }), env)).status).toBe(426);
    expect((await handleRequest(upgrade("/other", "https://play.example"), env)).status).toBe(404);
    expect(requests).toHaveLength(1);
  });
});
