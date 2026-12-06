// Two real clients play an online match through the Lobby and the match room object (ADR 0028), and a leak test records every
// message each client receives. There is no Cloudflare runtime in CI: the Durable Object class runs for real over an in-memory
// stand-in for its state and sockets, so nothing here needs a network or a secret.

import { HeroClass, type SeatId, seatId, SquadId } from "game-core";
import { ClientMessageType, isSeatToken, LobbyPhase, SeatState, type ServerMessage, ServerMessageType } from "protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchRoom } from "./match-room";
import { type Room, RoomPhase } from "./room";

const LEFT = seatId(SquadId.Left, 0);
const RIGHT = seatId(SquadId.Right, 0);

class FakeSocket {
  raw: string[] = [];
  attachment: unknown = null;
  closed = false;
  send(data: string): void {
    this.raw.push(data);
  }
  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }
  deserializeAttachment(): unknown {
    return this.attachment;
  }
  close(): void {
    this.closed = true;
  }
}

class FakeState {
  stored = new Map<string, unknown>();
  sockets: FakeSocket[] = [];
  storage = {
    get: async (key: string) => this.stored.get(key),
    put: async (key: string, value: unknown) => void this.stored.set(key, JSON.parse(JSON.stringify(value))),
    setAlarm: async () => undefined,
    deleteAlarm: async () => undefined,
    delete: async (key: string) => this.stored.delete(key),
    deleteAll: async () => void this.stored.clear(),
  };
  blockConcurrencyWhile = (callback: () => Promise<void>) => callback();
  acceptWebSocket = (socket: FakeSocket) => void this.sockets.push(socket);
  getWebSockets = () => this.sockets;
}

// A person sends a message every second or so, which the per-connection rate limit allows; only the clock is faked.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

/** One browser: a socket, and everything the server sent it. */
class Client {
  readonly socket = new FakeSocket();
  constructor(private readonly object: MatchRoom) {}

  get messages(): ServerMessage[] {
    return this.socket.raw.map((raw) => JSON.parse(raw) as ServerMessage);
  }
  of<T extends ServerMessageType>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((message): message is Extract<ServerMessage, { type: T }> => message.type === type);
  }
  get token(): string {
    return this.of(ServerMessageType.Joined)[0]!.seatToken;
  }
  get round(): number {
    return this.of(ServerMessageType.RoundStart).at(-1)!.round;
  }
  async connect(): Promise<void> {
    await this.object.connect(undefined, this.socket as unknown as WebSocket);
  }
  async send(message: object): Promise<void> {
    vi.setSystemTime(Date.now() + 1000);
    await this.object.webSocketMessage(this.socket as unknown as WebSocket, JSON.stringify(message));
  }
}

interface Online {
  object: MatchRoom;
  host: Client;
  guest: Client;
  room: () => Room;
}

/** A Lobby from creation to a started match: the host takes LEFT, the guest RIGHT, the other four Seats are the AI's. */
async function startOnlineMatch(): Promise<Online> {
  const object = new MatchRoom(new FakeState() as unknown as DurableObjectState);
  expect((await object.create("ABC234")).status).toBe(204);
  const host = new Client(object);
  const guest = new Client(object);
  await host.connect();
  await host.send({ type: ClientMessageType.Join, name: "Host" });
  await guest.connect();
  await guest.send({ type: ClientMessageType.Join, name: "Guest" });
  expect(isSeatToken(host.token) && isSeatToken(guest.token) && host.token !== guest.token).toBe(true);
  await host.send({ type: ClientMessageType.ChooseSeat, seat: LEFT });
  await guest.send({ type: ClientMessageType.ChooseSeat, seat: RIGHT });
  await guest.send({ type: ClientMessageType.Ready, ready: true });
  await host.send({ type: ClientMessageType.StartMatch });
  // The Hero Select: everybody chooses a class and presses NEXT; the match starts with the last one.
  await guest.send({ type: ClientMessageType.PickHero, heroClass: HeroClass.Assassin });
  await guest.send({ type: ClientMessageType.Ready, ready: true });
  await host.send({ type: ClientMessageType.PickHero, heroClass: HeroClass.Bruiser });
  await host.send({ type: ClientMessageType.Ready, ready: true });
  // The room is private to the object; the tests read it only as an oracle and to move the clock.
  const room = () => (object as unknown as { room: Room }).room;
  return { object, host, guest, room };
}

/** What a player does in a Round: plan (the tests borrow the AI's plan for the Hero) and commit. */
async function handIn(online: Online, client: Client, seat: SeatId): Promise<void> {
  const round = client.round;
  const { ownHero } = await online.room().host.getSeatView(seat);
  const plan = ownHero.exhausted ? { heroId: ownHero.id, queue: [] } : await online.room().host.planAsAi(seat);
  await client.send({ type: ClientMessageType.SubmitPlan, round, plan });
  await client.send({ type: ClientMessageType.Commit, round });
}

async function playToTheEnd(online: Online): Promise<void> {
  for (let rounds = 0; online.room().state.phase === RoomPhase.Playing; rounds++) {
    if (rounds > 100) throw new Error(`The match did not end; errors: ${JSON.stringify(online.host.of(ServerMessageType.Error))}`);
    await handIn(online, online.host, LEFT);
    await handIn(online, online.guest, RIGHT);
  }
}

const lastLobby = (client: Client) => client.of(ServerMessageType.Lobby).at(-1)!;
const stateOf = (client: Client, seat: SeatId) => client.of(ServerMessageType.SeatStates).at(-1)!.seats.find((entry) => entry.seat === seat)!.state;

describe("online match, two clients", () => {
  it("runs a Lobby from creation to the end of a match, and each client ends with its own result view", async () => {
    const online = await startOnlineMatch();
    const { host, guest } = online;
    expect(lastLobby(host).phase).toBe(LobbyPhase.Playing);
    for (const [client, seat] of [[host, LEFT], [guest, RIGHT]] as const) {
      expect(client.of(ServerMessageType.MatchStart).at(-1)!.seat).toBe(seat);
      expect(client.of(ServerMessageType.SeatView).at(-1)!.view.seat).toBe(seat);
    }
    await playToTheEnd(online);
    expect(online.room().state.phase).toBe(RoomPhase.Finished);
    expect(lastLobby(host).phase).toBe(LobbyPhase.Finished);
    for (const [client, seat] of [[host, LEFT], [guest, RIGHT]] as const) {
      const view = client.of(ServerMessageType.SeatView).at(-1)!.view;
      expect(view.seat).toBe(seat);
      expect(view.result).toBeDefined();
      expect(client.of(ServerMessageType.Events).length).toBeGreaterThan(0);
    }
    expect(host.of(ServerMessageType.SeatView).at(-1)!.view.result).toEqual(guest.of(ServerMessageType.SeatView).at(-1)!.view.result);
  });

  it("lets the AI play a Seat whose human is gone (Takeover) and gives it back when the human returns", async () => {
    const online = await startOnlineMatch();
    const { host, guest, room } = online;
    // The guest says nothing for two Rounds; the timer (the alarm) resolves each.
    for (let missed = 0; missed < 2; missed++) {
      await handIn(online, host, LEFT);
      room().state.deadline = 0;
      await online.object.alarm();
    }
    expect(room().state.takeover).toEqual([RIGHT]);
    expect(stateOf(host, RIGHT)).toBe(SeatState.Takeover);
    expect(stateOf(guest, RIGHT)).toBe(SeatState.Takeover);
    // The AI's plan stands in the Round that started; the host's commit resolves it without waiting for the guest.
    const before = host.round;
    await handIn(online, host, LEFT);
    expect(host.round).toBe(before + 1);
    // The guest hands in a plan again and has the Seat back.
    await handIn(online, guest, RIGHT);
    expect(room().state.takeover).toEqual([]);
    await handIn(online, host, LEFT);
    expect(stateOf(host, RIGHT)).toBe(SeatState.Human);
  });
});

// ---- the leak test ----

/** Keys of the server's own state: they exist nowhere in anything a client may receive. */
const SERVER_ONLY_KEYS = ["seed", "prng", "rng", "rngState", "drafts", "history", "queue", "energy", "takeover", "missed", "token"];
const SERVER_ONLY_KEY_SET = new Set(SERVER_ONLY_KEYS);

/** Every place in `value` that a client must not see, as a path. `path` is where `value` is in the message. */
function hiddenPaths(value: unknown, path: string, found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((entry, index) => hiddenPaths(entry, `${path}[${String(index)}]`, found));
  else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      const here = `${path}.${key}`;
      if (SERVER_ONLY_KEY_SET.has(key)) found.push(here);
      // Commits has a boolean `committed` per Seat; the server's map of committed plans is an object.
      else if (key === "committed" && typeof entry === "object") found.push(here);
      // A Hand is private to its Seat: only `ownHero` of a Seat View has one.
      else if (key === "hand" && !path.endsWith("view.ownHero")) found.push(here);
      else hiddenPaths(entry, here, found);
    }
  }
  return found;
}

interface Secrets {
  /** The other Seat Tokens and the seed: strings and numbers that must not appear in what this client receives. */
  tokens: string[];
  seed: number;
}

/** Everything wrong with what one client received, empty when it saw only what its Seat may. */
function leaks(messages: readonly ServerMessage[], seat: SeatId, secrets: Secrets): string[] {
  const problems: string[] = [];
  messages.forEach((message, index) => {
    const at = `#${String(index)} ${message.type}`;
    for (const path of hiddenPaths(message, "message")) problems.push(`${at}: ${path}`);
    const text = JSON.stringify(message);
    for (const token of secrets.tokens) if (text.includes(token)) problems.push(`${at}: another Seat Token`);
    if (text.includes(`"seed":${String(secrets.seed)}`)) problems.push(`${at}: the seed`);
    if (message.type === ServerMessageType.SeatView && message.view.seat !== seat) problems.push(`${at}: the view of ${message.view.seat}`);
    if (message.type === ServerMessageType.MatchStart && message.seat !== seat) problems.push(`${at}: matchStart of ${message.seat}`);
    // A plan is never echoed: Commits says who has committed and nothing more.
    if (message.type === ServerMessageType.Commits) {
      for (const entry of message.commits.seats) if (Object.keys(entry).sort().join() !== "committed,kind,seat") problems.push(`${at}: commits entry has ${Object.keys(entry).join()}`);
    }
  });
  return problems;
}

describe("leak test", () => {
  it("finds a leak: the full Match State, another Seat's Hand, a plan and the seed are all reported", () => {
    const secrets: Secrets = { tokens: ["t".repeat(32)], seed: 77 };
    const full = { type: ServerMessageType.SeatView, view: { seat: RIGHT, ownHero: { hand: [1] }, seed: 77 } } as unknown as ServerMessage;
    expect(leaks([full], LEFT, secrets).length).toBeGreaterThanOrEqual(2);
    const state = { type: ServerMessageType.Commits, commits: { round: 1, seats: [{ seat: LEFT, kind: "human", committed: true, plan: { queue: [] } }] }, committed: {}, history: [] } as unknown as ServerMessage;
    expect(leaks([state], LEFT, secrets).length).toBeGreaterThanOrEqual(3);
    expect(leaks([{ type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: "t".repeat(32) }], LEFT, secrets)).toHaveLength(1);
  });

  it("never sends a client another Seat's Hand, Energy, queued actions, plan, token, the seed or PRNG state, over a whole match", async () => {
    const online = await startOnlineMatch();
    const { host, guest } = online;
    await playToTheEnd(online);
    const seed = online.room().state.seed;
    expect(host.messages.length).toBeGreaterThan(20);
    expect(leaks(host.messages, LEFT, { tokens: [guest.token], seed })).toEqual([]);
    expect(leaks(guest.messages, RIGHT, { tokens: [host.token], seed })).toEqual([]);
    // What a client perceives of a Resolution is exactly what its Seat's host gave it: the Fog of War is applied on the server.
    for (const [client, seat] of [[host, LEFT], [guest, RIGHT]] as const) {
      const lastEvents = client.of(ServerMessageType.Events).at(-1)!.events;
      expect(lastEvents).toEqual(await online.room().host.getSeatEvents(seat));
    }
  });

  it("also holds during Takeover: the AI's plan for a Seat reaches nobody", async () => {
    const online = await startOnlineMatch();
    const { host, guest, room } = online;
    for (let missed = 0; missed < 2; missed++) {
      await handIn(online, host, LEFT);
      room().state.deadline = 0;
      await online.object.alarm();
    }
    await handIn(online, host, LEFT);
    const seed = room().state.seed;
    expect(leaks(host.messages, LEFT, { tokens: [guest.token], seed })).toEqual([]);
    expect(leaks(guest.messages, RIGHT, { tokens: [host.token], seed })).toEqual([]);
  });
});
