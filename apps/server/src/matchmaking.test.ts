import { HeroClass } from "game-core";
import { ClientMessageType, type ServerMessage, ServerMessageType } from "protocol";
import { describe, expect, it } from "vitest";
import { applyMatchmakingEvent, createMatchmaking, type MatchmakingEnv, type MatchmakingResult, type MatchmakingState, seatForPlace, WAIT_WINDOW_MS } from "./matchmaking";
import { createRoom, seatForToken } from "./room";

const T0 = 1_000_000;
let counter = 0;
const env = (now = T0): MatchmakingEnv => ({
  now,
  newToken: () => `token-${String(++counter).padStart(3, "0")}-${"x".repeat(20)}`,
  newLobbyId: () => "ABC234",
  newSeed: () => 7,
});

class Harness {
  state: MatchmakingState = createMatchmaking();
  last!: MatchmakingResult;
  queue(name: string, heroClass: HeroClass = HeroClass.Bruiser, now = T0, seatToken?: string): string {
    this.last = applyMatchmakingEvent(this.state, { kind: "message", message: { type: ClientMessageType.Queue, name, heroClass, ...(seatToken ? { seatToken } : {}) } }, env(now));
    this.state = this.last.state;
    expect(this.last.token).toBeDefined();
    return this.last.token!;
  }
  leave(token: string, now = T0): void {
    this.last = applyMatchmakingEvent(this.state, { kind: "disconnect", token }, env(now));
    this.state = this.last.state;
  }
  alarm(now: number): MatchmakingResult {
    this.last = applyMatchmakingEvent(this.state, { kind: "alarm" }, env(now));
    this.state = this.last.state;
    return this.last;
  }
}

const messagesTo = (result: MatchmakingResult, token: string): ServerMessage[] => result.outputs.filter((output) => output.token === token).map((output) => output.message);
const waitingFill = (harness: Harness, count: number): string[] => Array.from({ length: count }, (_, i) => harness.queue(`Player${i}`));

describe("waiting list", () => {
  it("starts the wait window with the first human and tells everyone how many wait", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    expect(m.state.windowEndsAt).toBe(T0 + WAIT_WINDOW_MS);
    expect(messagesTo(m.last, a)).toEqual([{ type: ServerMessageType.QueueStatus, waiting: 1, windowEndsAt: T0 + WAIT_WINDOW_MS }]);
    const b = m.queue("Bo", HeroClass.Assassin, T0 + 5000);
    expect(m.state.windowEndsAt).toBe(T0 + WAIT_WINDOW_MS);
    expect(messagesTo(m.last, a)[0]).toMatchObject({ waiting: 2 });
    expect(messagesTo(m.last, b)[0]).toMatchObject({ waiting: 2 });
  });

  it("does nothing before the window ends", () => {
    const m = new Harness();
    waitingFill(m, 2);
    const result = m.alarm(T0 + WAIT_WINDOW_MS - 1);
    expect(result.lobby).toBeUndefined();
    expect(m.state.waiting).toHaveLength(2);
  });

  it("refuses an invalid name", () => {
    const m = new Harness();
    const result = applyMatchmakingEvent(m.state, { kind: "message", message: { type: ClientMessageType.Queue, name: "<b>", heroClass: HeroClass.Bruiser } }, env());
    expect(result.reply[0]).toMatchObject({ type: ServerMessageType.Error });
    expect(result.state.waiting).toHaveLength(0);
  });

  it("queueing again with the same token changes the entry instead of adding one", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    m.queue("Ada2", HeroClass.Assassin, T0, a);
    expect(m.state.waiting).toEqual([{ token: a, name: "Ada2", heroClass: HeroClass.Assassin }]);
  });
});

describe("the window ends", () => {
  it("makes no Lobby for one human and tells them", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby).toBeUndefined();
    expect(messagesTo(result, a)).toEqual([{ type: ServerMessageType.QueueAlone }]);
    expect(m.state.waiting).toHaveLength(0);
    expect(m.state.windowEndsAt).toBeUndefined();
  });

  it("starts a new window when the same human queues again", () => {
    const m = new Harness();
    m.queue("Ada");
    m.alarm(T0 + WAIT_WINDOW_MS);
    m.queue("Ada", HeroClass.Bruiser, T0 + 30_000);
    expect(m.state.windowEndsAt).toBe(T0 + 30_000 + WAIT_WINDOW_MS);
  });

  it("puts two humans on opposite Squads and fills the rest with the AI", () => {
    const m = new Harness();
    const a = m.queue("Ada", HeroClass.Bruiser);
    const b = m.queue("Bo", HeroClass.Assassin);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby?.lobbyId).toBe("ABC234");
    const seats = result.lobby!.setup.seats;
    expect(seats["left-0"]).toEqual({ kind: "human", heroClass: HeroClass.Bruiser, token: a });
    expect(seats["right-0"]).toEqual({ kind: "human", heroClass: HeroClass.Assassin, token: b });
    expect(Object.values(seats).filter((seat) => seat.kind === "ai")).toHaveLength(4);
    expect(messagesTo(result, a)).toEqual([{ type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: a, seat: "left-0" }]);
    expect(messagesTo(result, b)).toEqual([{ type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: b, seat: "right-0" }]);
    expect(m.state.waiting).toHaveLength(0);
  });

  it("alternates Squads A, B, A, B, ... for five humans", () => {
    const m = new Harness();
    waitingFill(m, 5);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    const seats = result.lobby!.setup.seats;
    expect(Object.entries(seats).filter(([, seat]) => seat.kind === "human").map(([id]) => id).sort()).toEqual(["left-0", "left-1", "left-2", "right-0", "right-1"]);
    expect([0, 1, 2, 3, 4, 5].map(seatForPlace)).toEqual(["left-0", "right-0", "left-1", "right-1", "left-2", "right-2"]);
  });

  it("takes six of seven; the seventh waits for the next window", () => {
    const m = new Harness();
    const tokens = waitingFill(m, 7);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(Object.values(result.lobby!.setup.seats).every((seat) => seat.kind === "human")).toBe(true);
    expect(m.state.waiting.map((entry) => entry.token)).toEqual([tokens[6]]);
    expect(m.state.windowEndsAt).toBe(T0 + 2 * WAIT_WINDOW_MS);
    expect(messagesTo(result, tokens[6]!)).toEqual([{ type: ServerMessageType.QueueStatus, waiting: 1, windowEndsAt: T0 + 2 * WAIT_WINDOW_MS }]);
    // The seventh is alone when the next window ends.
    expect(messagesTo(m.alarm(T0 + 2 * WAIT_WINDOW_MS), tokens[6]!)).toEqual([{ type: ServerMessageType.QueueAlone }]);
  });

  it("allows the same Hero class more than once", () => {
    const m = new Harness();
    m.queue("Ada", HeroClass.Bruiser);
    m.queue("Bo", HeroClass.Bruiser);
    m.queue("Cy", HeroClass.Bruiser);
    const seats = m.alarm(T0 + WAIT_WINDOW_MS).lobby!.setup.seats;
    expect(Object.values(seats).filter((seat) => seat.kind === "human" && seat.heroClass === HeroClass.Bruiser)).toHaveLength(3);
  });
});

describe("leaving", () => {
  it("removes the human; the others are told", () => {
    const m = new Harness();
    const [a, b, c] = waitingFill(m, 3);
    m.leave(b!);
    expect(m.state.waiting.map((entry) => entry.token)).toEqual([a, c]);
    expect(messagesTo(m.last, a!)[0]).toMatchObject({ waiting: 2 });
  });

  it("clears the window when the last human leaves, and a later human starts a fresh one", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    m.leave(a);
    expect(m.state.windowEndsAt).toBeUndefined();
    expect(m.alarm(T0 + WAIT_WINDOW_MS).lobby).toBeUndefined();
    m.queue("Bo", HeroClass.Bruiser, T0 + 50_000);
    expect(m.state.windowEndsAt).toBe(T0 + 50_000 + WAIT_WINDOW_MS);
  });

  it("makes a Lobby of the remaining two when a third leaves", () => {
    const m = new Harness();
    const [, b] = waitingFill(m, 3);
    m.leave(b!);
    expect(Object.values(m.alarm(T0 + WAIT_WINDOW_MS).lobby!.setup.seats).filter((seat) => seat.kind === "human")).toHaveLength(2);
  });

  it("survives saving as JSON (eviction)", () => {
    const m = new Harness();
    waitingFill(m, 2);
    const restored = JSON.parse(JSON.stringify(m.state)) as MatchmakingState;
    expect(applyMatchmakingEvent(restored, { kind: "alarm" }, env(T0 + WAIT_WINDOW_MS)).lobby).toBeDefined();
  });
});

describe("the Lobby of the found humans", () => {
  it("lists every human with name, Seat and class, so the Lobby can open with them", () => {
    const m = new Harness();
    const a = m.queue("Ada", HeroClass.Bruiser);
    const b = m.queue("Bo", HeroClass.Assassin);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby!.hostToken).toBe(b); // the seed (7) picks the second of the two
    expect(result.lobby!.members).toEqual([
      { token: a, name: "Ada", seat: "left-0", heroClass: HeroClass.Bruiser },
      { token: b, name: "Bo", seat: "right-0", heroClass: HeroClass.Assassin },
    ]);
  });
});

describe("the token works on the room", () => {
  it("each matched human's Seat Token finds its Seat in the room made from the setup", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    const b = m.queue("Bo");
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    const room = createRoom(result.lobby!.setup, { now: T0 });
    expect(seatForToken(room.state, a)).toBe("left-0");
    expect(seatForToken(room.state, b)).toBe("right-0");
  });
});
