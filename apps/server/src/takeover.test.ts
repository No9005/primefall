import { ALL_SEATS, HeroClass, type HeroPlan, type SeatId, seatId, SquadId } from "game-core";
import { ClientMessageType, SeatState, ServerMessageType } from "protocol";
import { describe, expect, it } from "vitest";
import { applyEvent, createRoom, MISSED_ROUNDS_FOR_TAKEOVER, restoreRoom, type Room, type RoomSeat, type RoomSetup, seatForToken, seatStates } from "./room";

const LEFT = seatId(SquadId.Left, 0);
const RIGHT = seatId(SquadId.Right, 0);
const T0 = 1_000_000;
const PLANNING_MS = 60_000;
const TOKEN_LEFT = "a".repeat(32);
const TOKEN_RIGHT = "b".repeat(32);

const setup = (seed = 5): RoomSetup => ({
  seed,
  planningMs: PLANNING_MS,
  seats: Object.fromEntries(
    ALL_SEATS.map((seat): [SeatId, RoomSeat] => {
      if (seat === LEFT) return [seat, { kind: "human", heroClass: HeroClass.Bruiser, token: TOKEN_LEFT }];
      if (seat === RIGHT) return [seat, { kind: "human", heroClass: HeroClass.Assassin, token: TOKEN_RIGHT }];
      return [seat, { kind: "ai" }];
    }),
  ) as RoomSetup["seats"],
});

async function handIn(room: Room, seat: SeatId, now: number): Promise<void> {
  const round = room.state.round;
  const plan: HeroPlan = { heroId: (await room.host.getSeatView(seat)).ownHero.id, queue: [] };
  await applyEvent(room, { kind: "message", seat, message: { type: ClientMessageType.SubmitPlan, round, plan } }, { now });
  await applyEvent(room, { kind: "message", seat, message: { type: ClientMessageType.Commit, round } }, { now });
}

/** A Round in which only RIGHT hands in a plan; LEFT is silent and the timer ends it. */
async function roundWithoutLeft(room: Room): Promise<void> {
  const now = room.state.deadline - 1;
  await handIn(room, RIGHT, now);
  await applyEvent(room, { kind: "alarm" }, { now: room.state.deadline });
}

describe("Takeover", () => {
  it("waits for one missed Round, and starts with the next Round after the second", async () => {
    const room = createRoom(setup(), { now: T0 });
    await roundWithoutLeft(room);
    expect(room.state.round).toBe(2);
    expect(room.state.takeover).toEqual([]);
    expect(room.state.committed[LEFT]).toBeUndefined();

    await roundWithoutLeft(room);
    expect(MISSED_ROUNDS_FOR_TAKEOVER).toBe(2);
    expect(room.state.round).toBe(3);
    expect(room.state.takeover).toEqual([LEFT]);
    // The AI has planned the Seat for the Round that just started.
    expect(room.state.committed[LEFT]).toBeDefined();
    expect(seatStates(room.state, [LEFT, RIGHT]).find((entry) => entry.seat === LEFT)!.state).toBe(SeatState.Takeover);
  });

  it("keeps Takeover over later Rounds without the human, and the AI Round does not count as a hand-in", async () => {
    const room = createRoom(setup(), { now: T0 });
    await roundWithoutLeft(room);
    await roundWithoutLeft(room);
    const before = room.state.round;
    await handIn(room, RIGHT, T0 + 1);
    expect(room.state.round).toBe(before + 1);
    expect(room.state.takeover).toEqual([LEFT]);
  });

  it("ends when the human hands in a plan again; the Round the AI planned stands and the next one is theirs", async () => {
    const room = createRoom(setup(), { now: T0 });
    await roundWithoutLeft(room);
    await roundWithoutLeft(room);
    await handIn(room, LEFT, T0 + 1);
    expect(room.state.takeover).toEqual([]);
    expect(room.state.missed[LEFT]).toBe(0);
    // Round 3 is still open for RIGHT only; after it LEFT must plan for itself again.
    await handIn(room, RIGHT, T0 + 2);
    expect(room.state.round).toBe(4);
    expect(room.state.committed[LEFT]).toBeUndefined();
    await applyEvent(room, { kind: "alarm" }, { now: room.state.deadline });
    expect(room.state.missed[LEFT]).toBe(1);
    expect(room.state.takeover).toEqual([]);
  });

  it("starts at once when the human leaves on purpose, also for the Round in progress", async () => {
    const room = createRoom(setup(), { now: T0 });
    await handIn(room, RIGHT, T0 + 1);
    expect(room.state.round).toBe(1);
    const outputs = await applyEvent(room, { kind: "leave", seat: LEFT }, { now: T0 + 2 });
    expect(room.state.takeover).toEqual([LEFT]);
    expect(room.state.round).toBe(2);
    expect(room.state.committed[LEFT]).toBeDefined();
    expect(outputs.some((output) => output.seat === RIGHT && output.message.type === ServerMessageType.Events)).toBe(true);
  });

  it("is deterministic for the same seed and events, also across a restart from JSON", async () => {
    const run = async (restart: boolean): Promise<Room> => {
      let room = createRoom(setup(9), { now: T0 });
      for (let round = 0; round < 4; round++) {
        await roundWithoutLeft(room);
        if (restart) room = await restoreRoom(JSON.parse(JSON.stringify(room.state)));
      }
      return room;
    };
    const first = await run(false);
    const second = await run(false);
    const restarted = await run(true);
    expect(first.state.takeover).toEqual([LEFT]);
    expect(second.state).toEqual(first.state);
    expect(restarted.state).toEqual(first.state);
    expect(await restarted.host.getSeatView(LEFT)).toEqual(await first.host.getSeatView(LEFT));
    // Three whole matches of four Rounds: about 3 s locally, which is too close to the default 5 s on a CI runner.
  }, 30_000);

  it("reports human, AI, disconnected and Takeover Seats without any hidden information", async () => {
    const room = createRoom(setup(), { now: T0 });
    const states = seatStates(room.state, [LEFT]);
    expect(states.find((entry) => entry.seat === LEFT)!.state).toBe(SeatState.Human);
    expect(states.find((entry) => entry.seat === RIGHT)!.state).toBe(SeatState.Disconnected);
    expect(states.find((entry) => entry.seat === seatId(SquadId.Left, 1))!.state).toBe(SeatState.Ai);
    expect(Object.keys(states[0]!).sort()).toEqual(["seat", "state"]);
  });

  it("gives a Seat back only to its own token", () => {
    const room = createRoom(setup(), { now: T0 });
    expect(seatForToken(room.state, TOKEN_LEFT)).toBe(LEFT);
    expect(seatForToken(room.state, TOKEN_RIGHT)).toBe(RIGHT);
    expect(seatForToken(room.state, "c".repeat(32))).toBeUndefined();
    expect(seatForToken(room.state, "")).toBeUndefined();
  });
});
