import { ActionKind, ALL_SEATS, HeroClass, type MatchEvent, EventKind } from "game-core";
import { createLocalSeatHost } from "game-core/local-host";
import { describe, expect, it } from "vitest";
import {
  type ClientMessage,
  ClientMessageType,
  encodeMessage,
  ErrorReason,
  generateLobbyId,
  LobbyPhase,
  LobbySeatKind,
  MAX_CLIENT_MESSAGE_SIZE,
  parseClientMessage,
  parseLobbyId,
  parseServerMessage,
  SeatState,
  type ServerMessage,
  ServerMessageType,
  validateName,
} from "./index";

const token = "abcdefghij0123456789";

const clientMessages: ClientMessage[] = [
  { type: ClientMessageType.Join, name: "Ada" },
  { type: ClientMessageType.Join, name: "Ada Lovelace", seatToken: token },
  { type: ClientMessageType.ChooseSeat, seat: "left-1", heroClass: HeroClass.Assassin },
  { type: ClientMessageType.AddAi, seat: "right-2" },
  { type: ClientMessageType.RemoveAi, seat: "right-0" },
  { type: ClientMessageType.Kick, seat: "right-1" },
  { type: ClientMessageType.StartMatch },
  {
    type: ClientMessageType.SubmitPlan,
    round: 3,
    plan: {
      heroId: "left-0",
      queue: [
        { kind: ActionKind.Move, card: 1, destination: { col: 4, row: 7 } },
        { kind: ActionKind.Primary, card: 0, target: "right-1" },
        { kind: ActionKind.Primary, card: 2, target: "left-0", tile: { col: 1, row: 2 } },
        { kind: ActionKind.Wait },
      ],
      pitched: [3, 0],
    },
  },
  { type: ClientMessageType.SubmitPlan, round: 1, plan: { heroId: "left-0", queue: [] } },
  { type: ClientMessageType.Commit, round: 2 },
  { type: ClientMessageType.PlayAgain },
  { type: ClientMessageType.Leave },
  { type: ClientMessageType.Ready, ready: true },
  { type: ClientMessageType.MoveSeat, from: "left-1", to: "right-2" },
  { type: ClientMessageType.Queue, name: "Ada", heroClass: HeroClass.Bruiser, seatToken: "t".repeat(32) },
];

const step: MatchEvent = { kind: EventKind.Step, tick: 1, heroId: "left-0", from: { col: 1, row: 1 }, to: { col: 2, row: 1 } };

async function serverMessages(): Promise<ServerMessage[]> {
  const host = createLocalSeatHost(1, HeroClass.Bruiser, 0);
  const view = await host.getSeatView("left-0");
  return [
    { type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: token },
    { type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: token, seat: "left-2" },
    {
      type: ServerMessageType.Lobby,
      phase: LobbyPhase.Open,
      hostSeat: "left-0",
      seats: [
        { seat: "left-0", kind: LobbySeatKind.Human, name: "Ada", heroClass: HeroClass.Bruiser, connected: true, ready: false },
        { seat: "left-1", kind: LobbySeatKind.Ai },
        { seat: "left-2", kind: LobbySeatKind.Empty },
        { seat: "right-0", kind: LobbySeatKind.Empty },
        { seat: "right-1", kind: LobbySeatKind.Empty },
        { seat: "right-2", kind: LobbySeatKind.Empty },
      ],
    },
    {
      type: ServerMessageType.Lobby,
      phase: LobbyPhase.Open,
      matchmade: true,
      seats: ALL_SEATS.map((seat, index) =>
        index < 2 ? { seat, kind: LobbySeatKind.Human, name: `P${index}`, heroClass: HeroClass.Assassin, connected: index === 0, ready: index === 1 } : { seat, kind: LobbySeatKind.Ai },
      ),
    },
    { type: ServerMessageType.MatchStart, seat: "right-1" },
    { type: ServerMessageType.RoundStart, round: 1, deadline: 1_700_000_060_000 },
    { type: ServerMessageType.SeatView, view },
    { type: ServerMessageType.Events, events: [step] },
    { type: ServerMessageType.Commits, commits: await host.commitState() },
    { type: ServerMessageType.SeatStates, seats: ALL_SEATS.map((seat) => ({ seat, state: SeatState.Human })) },
    { type: ServerMessageType.QueueStatus, waiting: 3, windowEndsAt: 1_700_000_020_000 },
    { type: ServerMessageType.QueueAlone },
    { type: ServerMessageType.Kicked },
    { type: ServerMessageType.Matched, lobbyId: "ABC234", seatToken: "t".repeat(32), seat: "right-1" },
    { type: ServerMessageType.Error, reason: ErrorReason.NotHost },
    { type: ServerMessageType.Error, reason: ErrorReason.LobbyFull, message: "Lobby is full" },
  ];
}

describe("round trip", () => {
  it.each(clientMessages.map((message) => [message.type, message] as const))("client %s", (_type, message) => {
    expect(parseClientMessage(encodeMessage(message))).toEqual({ ok: true, message });
  });

  it("every server message", async () => {
    for (const message of await serverMessages()) {
      expect(parseServerMessage(encodeMessage(message))).toEqual({ ok: true, message });
    }
  });

  it("covers every message type", async () => {
    expect(new Set(clientMessages.map((m) => m.type))).toEqual(new Set(Object.values(ClientMessageType)));
    expect(new Set((await serverMessages()).map((m) => m.type))).toEqual(new Set(Object.values(ServerMessageType)));
  });

  it("drops fields the protocol does not know", () => {
    const parsed = parseClientMessage(JSON.stringify({ type: "commit", round: 1, admin: true }));
    expect(parsed).toEqual({ ok: true, message: { type: ClientMessageType.Commit, round: 1 } });
  });
});

const json = JSON.stringify;
const plan = (queue: unknown, extra: object = {}) => json({ type: "submitPlan", round: 1, plan: { heroId: "left-0", queue, ...extra } });

const badClientInput: [string, unknown, ErrorReason][] = [
  ["not text", { type: "leave" }, ErrorReason.Malformed],
  ["undefined", undefined, ErrorReason.Malformed],
  ["empty", "", ErrorReason.Malformed],
  ["invalid JSON", "{type:", ErrorReason.Malformed],
  ["array", "[]", ErrorReason.Malformed],
  ["null", "null", ErrorReason.Malformed],
  ["number", "7", ErrorReason.Malformed],
  ["no type", "{}", ErrorReason.Malformed],
  ["type of wrong type", json({ type: 4 }), ErrorReason.Malformed],
  ["unknown type", json({ type: "teleport" }), ErrorReason.UnknownType],
  ["inherited type name", json({ type: "constructor" }), ErrorReason.UnknownType],
  ["proto type name", json({ type: "__proto__" }), ErrorReason.UnknownType],
  ["a server type", json({ type: "lobby" }), ErrorReason.UnknownType],
  ["oversized", json({ type: "join", name: "x".repeat(MAX_CLIENT_MESSAGE_SIZE) }), ErrorReason.TooLarge],
  ["join without name", json({ type: "join" }), ErrorReason.InvalidName],
  ["join name a number", json({ type: "join", name: 5 }), ErrorReason.InvalidName],
  ["join empty name", json({ type: "join", name: "  " }), ErrorReason.InvalidName],
  ["join long name", json({ type: "join", name: "a".repeat(21) }), ErrorReason.InvalidName],
  ["join markup name", json({ type: "join", name: "<b>x</b>" }), ErrorReason.InvalidName],
  ["join bad token", json({ type: "join", name: "Ada", seatToken: "short" }), ErrorReason.Malformed],
  ["join token a number", json({ type: "join", name: "Ada", seatToken: 12 }), ErrorReason.Malformed],
  ["ready without a flag", json({ type: "ready" }), ErrorReason.Malformed],
  ["ready not a boolean", json({ type: "ready", ready: "yes" }), ErrorReason.Malformed],
  ["move from an unknown seat", json({ type: "moveSeat", from: "left-3", to: "left-0" }), ErrorReason.Malformed],
  ["move without a target", json({ type: "moveSeat", from: "left-0" }), ErrorReason.Malformed],
  ["choose unknown seat", json({ type: "chooseSeat", seat: "left-3", heroClass: "bruiser" }), ErrorReason.Malformed],
  ["choose unknown class", json({ type: "chooseSeat", seat: "left-0", heroClass: "mage" }), ErrorReason.Malformed],
  ["choose no class", json({ type: "chooseSeat", seat: "left-0" }), ErrorReason.Malformed],
  ["addAi without seat", json({ type: "addAi" }), ErrorReason.Malformed],
  ["removeAi seat of wrong type", json({ type: "removeAi", seat: 1 }), ErrorReason.Malformed],
  ["kick without a Seat", json({ type: "kick" }), ErrorReason.Malformed],
  ["commit fractional round", json({ type: "commit", round: 1.5 }), ErrorReason.Malformed],
  ["commit negative round", json({ type: "commit", round: -1 }), ErrorReason.Malformed],
  ["commit round a string", json({ type: "commit", round: "1" }), ErrorReason.Malformed],
  ["plan not an object", json({ type: "submitPlan", round: 1, plan: 3 }), ErrorReason.Malformed],
  ["plan without hero", json({ type: "submitPlan", round: 1, plan: { queue: [] } }), ErrorReason.Malformed],
  ["queue not an array", plan("wait"), ErrorReason.Malformed],
  ["queue too long", plan(Array.from({ length: 5 }, () => ({ kind: "wait" }))), ErrorReason.Malformed],
  ["unknown action", plan([{ kind: "fly" }]), ErrorReason.Malformed],
  ["action null", plan([null]), ErrorReason.Malformed],
  ["move without destination", plan([{ kind: "move", card: 0 }]), ErrorReason.Malformed],
  ["move fractional tile", plan([{ kind: "move", card: 0, destination: { col: 1.5, row: 1 } }]), ErrorReason.Malformed],
  ["primary without target", plan([{ kind: "primary", card: 0 }]), ErrorReason.Malformed],
  ["primary bad tile", plan([{ kind: "primary", card: 0, target: "x", tile: { col: "1", row: 1 } }]), ErrorReason.Malformed],
  ["negative card", plan([{ kind: "move", card: -1, destination: { col: 1, row: 1 } }]), ErrorReason.Malformed],
  ["pitched not numbers", plan([], { pitched: ["a"] }), ErrorReason.Malformed],
  ["pitched too many", plan([], { pitched: [0, 1, 2, 3, 0, 1, 2, 3, 0] }), ErrorReason.Malformed],
];

describe("parseClientMessage rejects", () => {
  it.each(badClientInput)("%s", (_name, raw, reason) => {
    expect(parseClientMessage(raw)).toEqual({ ok: false, reason });
  });
});

const badServerInput: [string, unknown, ErrorReason][] = [
  ["not text", {}, ErrorReason.Malformed],
  ["invalid JSON", "nope", ErrorReason.Malformed],
  ["unknown type", json({ type: "chat" }), ErrorReason.UnknownType],
  ["a client type", json({ type: "join", name: "Ada" }), ErrorReason.UnknownType],
  ["oversized", json({ type: "error", reason: "malformed", message: "x".repeat(300_000) }), ErrorReason.TooLarge],
  ["joined without token", json({ type: "joined", lobbyId: "ABC234" }), ErrorReason.Malformed],
  ["lobby with five seats", json({ type: "lobby", phase: "open", seats: [] }), ErrorReason.Malformed],
  ["lobby with unknown phase", json({ type: "lobby", phase: "paused", seats: [] }), ErrorReason.Malformed],
  ["matchStart without seat", json({ type: "matchStart" }), ErrorReason.Malformed],
  ["roundStart with text deadline", json({ type: "roundStart", round: 1, deadline: "soon" }), ErrorReason.Malformed],
  ["roundStart with null deadline", json({ type: "roundStart", round: 1, deadline: null }), ErrorReason.Malformed],
  ["seatView without view", json({ type: "seatView" }), ErrorReason.Malformed],
  ["events not an array", json({ type: "events", events: {} }), ErrorReason.Malformed],
  ["events with a bad event", json({ type: "events", events: [{ kind: 1 }] }), ErrorReason.Malformed],
  ["commits without seats", json({ type: "commits", commits: { round: 1 } }), ErrorReason.Malformed],
  ["commits with bad entry", json({ type: "commits", commits: { round: 1, seats: [{ seat: "left-0", kind: "bot", committed: true }] } }), ErrorReason.Malformed],
  ["error with unknown reason", json({ type: "error", reason: "because" }), ErrorReason.Malformed],
];

describe("parseServerMessage rejects", () => {
  it.each(badServerInput)("%s", (_name, raw, reason) => {
    expect(parseServerMessage(raw)).toEqual({ ok: false, reason });
  });
});

describe("validateName", () => {
  it.each([
    ["Ada", "Ada"],
    ["  Ada   Lovelace ", "Ada Lovelace"],
    ["Zoë", "Zoë"],
    ["山田太郎", "山田太郎"],
    ["a", "a"],
    ["O'Neil-2.0_x", "O'Neil-2.0_x"],
  ])("accepts %j", (raw, name) => {
    expect(validateName(raw)).toEqual({ ok: true, name });
  });

  it.each(["", "   ", "a".repeat(21), "-Ada", "a\nb", "a\u0000b", "<script>", "a/b", 7, null, undefined])("rejects %j", (raw) => {
    expect(validateName(raw)).toEqual({ ok: false });
  });
});

describe("Lobby ids", () => {
  it("generates ids that parse back", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 50; i++) {
      const id = generateLobbyId(random);
      expect(parseLobbyId(id)).toBe(id);
    }
  });

  it("gives the same id for the same random source", () => {
    expect(generateLobbyId(() => 0)).toBe("AAAAAA");
    expect(generateLobbyId(() => 0.999999)).toBe("999999");
  });

  it("normalises case and whitespace", () => {
    expect(parseLobbyId(" abc234 ")).toBe("ABC234");
  });

  it.each(["", "ABC23", "ABC2345", "ABC0O1", "ABC 23", "ABC23!", 123456, null, undefined])("rejects %j", (raw) => {
    expect(parseLobbyId(raw)).toBeUndefined();
  });
});
