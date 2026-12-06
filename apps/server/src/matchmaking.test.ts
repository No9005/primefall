import { ClientMessageType, type ServerMessage, ServerMessageType } from "protocol";
import { describe, expect, it } from "vitest";
import { applyMatchmakingEvent, createMatchmaking, type MatchmakingEnv, type MatchmakingResult, type MatchmakingState, seatForPlace, WAIT_WINDOW_MS } from "./matchmaking";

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
  queue(name: string, now = T0, seatToken?: string): string {
    this.last = applyMatchmakingEvent(this.state, { kind: "message", message: { type: ClientMessageType.Queue, name, ...(seatToken ? { seatToken } : {}) } }, env(now));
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
    const b = m.queue("Bo", T0 + 5000);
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
    const result = applyMatchmakingEvent(m.state, { kind: "message", message: { type: ClientMessageType.Queue, name: "<b>" } }, env());
    expect(result.reply[0]).toMatchObject({ type: ServerMessageType.Error });
    expect(result.state.waiting).toHaveLength(0);
  });

  it("queueing again with the same token changes the entry instead of adding one", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    m.queue("Ada2", T0, a);
    expect(m.state.waiting).toEqual([{ token: a, name: "Ada2" }]);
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
    m.queue("Ada", T0 + 30_000);
    expect(m.state.windowEndsAt).toBe(T0 + 30_000 + WAIT_WINDOW_MS);
  });

  it("puts two humans on opposite Squads and fills the rest with the AI", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    const b = m.queue("Bo");
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby?.lobbyId).toBe("ABC234");
    expect(result.lobby!.members.map((member) => [member.seat, member.token])).toEqual([
      ["left-0", a],
      ["right-0", b],
    ]);
    expect(messagesTo(result, a)).toEqual([{ type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: a, seat: "left-0" }]);
    expect(messagesTo(result, b)).toEqual([{ type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: b, seat: "right-0" }]);
    expect(m.state.waiting).toHaveLength(0);
  });

  it("alternates Squads A, B, A, B, ... for five humans", () => {
    const m = new Harness();
    waitingFill(m, 5);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby!.members.map((member) => member.seat).sort()).toEqual(["left-0", "left-1", "left-2", "right-0", "right-1"]);
    expect([0, 1, 2, 3, 4, 5].map(seatForPlace)).toEqual(["left-0", "right-0", "left-1", "right-1", "left-2", "right-2"]);
  });

  it("takes six of seven; the seventh waits for the next window", () => {
    const m = new Harness();
    const tokens = waitingFill(m, 7);
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby!.members).toHaveLength(6);
    expect(m.state.waiting.map((entry) => entry.token)).toEqual([tokens[6]]);
    expect(m.state.windowEndsAt).toBe(T0 + 2 * WAIT_WINDOW_MS);
    expect(messagesTo(result, tokens[6]!)).toEqual([{ type: ServerMessageType.QueueStatus, waiting: 1, windowEndsAt: T0 + 2 * WAIT_WINDOW_MS }]);
    // The seventh is alone when the next window ends.
    expect(messagesTo(m.alarm(T0 + 2 * WAIT_WINDOW_MS), tokens[6]!)).toEqual([{ type: ServerMessageType.QueueAlone }]);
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
    m.queue("Bo", T0 + 50_000);
    expect(m.state.windowEndsAt).toBe(T0 + 50_000 + WAIT_WINDOW_MS);
  });

  it("makes a Lobby of the remaining two when a third leaves", () => {
    const m = new Harness();
    const [, b] = waitingFill(m, 3);
    m.leave(b!);
    expect(m.alarm(T0 + WAIT_WINDOW_MS).lobby!.members).toHaveLength(2);
  });

  it("survives saving as JSON (eviction)", () => {
    const m = new Harness();
    waitingFill(m, 2);
    const restored = JSON.parse(JSON.stringify(m.state)) as MatchmakingState;
    expect(applyMatchmakingEvent(restored, { kind: "alarm" }, env(T0 + WAIT_WINDOW_MS)).lobby).toBeDefined();
  });
});

describe("the Lobby of the found humans", () => {
  it("lists every human with name and Seat (the class is chosen later, in the Hero Select), so the Lobby can open with them", () => {
    const m = new Harness();
    const a = m.queue("Ada");
    const b = m.queue("Bo");
    const result = m.alarm(T0 + WAIT_WINDOW_MS);
    expect(result.lobby!.hostToken).toBe(b); // the seed (7) picks the second of the two
    expect(result.lobby!.members).toEqual([
      { token: a, name: "Ada", seat: "left-0" },
      { token: b, name: "Bo", seat: "right-0" },
    ]);
  });
});
