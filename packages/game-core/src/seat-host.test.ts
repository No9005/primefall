import { describe, expect, it } from "vitest";
import { HeroClass } from "./cards";
import { ALL_SEATS, EventKind, type SeatId, seatId, SquadId } from "./host";
import { createLocalSeatHost } from "./local-host";
import { playAiMatch } from "./ai-match";
import { ActionKind, type HeroPlan, PlanIssueKind, validateSeatPlan } from "./plan";
import { allAiSeats, createSeatHost, type SeatSetups, squadComposition } from "./seat-host";

const LEFT_0 = seatId(SquadId.Left, 0);
const LEFT_1 = seatId(SquadId.Left, 1);
const T0 = 1_000;
const PLANNING_MS = 60_000;

const humans = (...chosen: [SeatId, HeroClass][]): SeatSetups => ({
  ...allAiSeats(),
  ...Object.fromEntries(chosen.map(([seat, heroClass]) => [seat, { kind: "human", heroClass }])),
});

const idle = (heroId: string): HeroPlan => ({ heroId, queue: [] });

describe("Seat host", () => {
  it("with six AI Seats plays the same match as AI against AI", async () => {
    const host = createSeatHost({ seed: 11, seats: allAiSeats(), now: T0 });
    for (let round = 0; round < 3; round++) await host.advance(T0);
    const expected = playAiMatch(11, 3);
    const view = await host.getSeatView(LEFT_0);
    expect(view.round).toBe(expected.match.round);
    expect(view.scores).toEqual(expected.match.scores);
    const own = expected.match.heroes.find((hero) => hero.id === view.ownHero.id)!;
    expect(view.ownHero.position).toEqual(own.position);
    expect(view.ownHero.deckCount).toBe(own.deck.length);
  });

  it("gives AI Seats the classes no human of their Squad chose, in default order", () => {
    const seats = humans([LEFT_0, HeroClass.Bruiser]);
    expect(squadComposition(SquadId.Left, seats)).toEqual([HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin]);
    expect(squadComposition(SquadId.Left, humans([LEFT_1, HeroClass.Bruiser]))).toEqual([HeroClass.Controller, HeroClass.Bruiser, HeroClass.Assassin]);
    expect(squadComposition(SquadId.Left, humans([LEFT_0, HeroClass.Assassin]))).toEqual([HeroClass.Assassin, HeroClass.Bruiser, HeroClass.Controller]);
    expect(squadComposition(SquadId.Right, seats)).toEqual([HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin]);
  });

  it("starts the Resolution at the deadline, and a Seat without a plan waits", async () => {
    const host = createLocalSeatHost(7, HeroClass.Bruiser, T0);
    const before = await host.getSeatView(LEFT_0);
    const state = await host.commitState();
    expect(state.deadline).toBe(T0 + PLANNING_MS);
    expect((await host.advance(T0 + PLANNING_MS - 1)).round).toBe(1);
    const after = await host.advance(T0 + PLANNING_MS);
    expect(after.round).toBe(2);
    expect(after.deadline).toBe(T0 + 2 * PLANNING_MS);
    expect((await host.getSeatView(LEFT_0)).ownHero.position).toEqual(before.ownHero.position);
    const events = await host.getSeatEvents(LEFT_0);
    expect(events.filter((event) => event.kind === EventKind.Wait && event.heroId === before.ownHero.id).length).toBeGreaterThan(0);
    expect(events.some((event) => event.kind === EventKind.Step)).toBe(true);
  });

  it("resolves early when every human Seat has committed, and not before", async () => {
    const host = createSeatHost({ seed: 5, seats: humans([LEFT_0, HeroClass.Bruiser], [LEFT_1, HeroClass.Controller]), now: T0 });
    const first = await host.getSeatView(LEFT_0);
    const second = await host.getSeatView(LEFT_1);
    const committed = await host.submitPlan(LEFT_0, idle(first.ownHero.id), T0 + 1);
    expect(committed.round).toBe(1);
    expect(committed.seats.find((entry) => entry.seat === LEFT_0)!.committed).toBe(true);
    expect(committed.seats.find((entry) => entry.seat === LEFT_1)!.committed).toBe(false);
    expect(committed.seats.filter((entry) => entry.committed)).toHaveLength(5);
    expect((await host.submitPlan(LEFT_1, idle(second.ownHero.id), T0 + 2)).round).toBe(2);
  });

  it("rejects a plan for another Seat's Hero and a plan for an AI Seat", async () => {
    const host = createLocalSeatHost(3, HeroClass.Bruiser, T0);
    const ally = (await host.getSeatView(LEFT_0)).allies[0]!;
    await expect(host.submitPlan(LEFT_0, idle(ally.id), T0)).rejects.toThrow("own Hero");
    await expect(host.submitPlan(LEFT_1, idle(ally.id), T0)).rejects.toThrow("AI");
    const view = await host.getSeatView(LEFT_0);
    expect(validateSeatPlan(view, idle(ally.id))[0]!.kind).toBe(PlanIssueKind.NotOwnHero);
    const badCard: HeroPlan = { heroId: view.ownHero.id, queue: [{ kind: ActionKind.Move, card: 99, destination: view.ownHero.position }] };
    await expect(host.submitPlan(LEFT_0, badCard, T0)).rejects.toThrow("Invalid plan");
  });

  it("shows a Seat no ally's or enemy's Hand, Energy, Queue, plan, seed or PRNG state", async () => {
    const host = createSeatHost({ seed: 987654, seats: humans([LEFT_0, HeroClass.Bruiser], [LEFT_1, HeroClass.Controller]), now: T0 });
    const other = await host.getSeatView(LEFT_1);
    const move = { kind: ActionKind.Move as const, card: other.ownHero.hand[0]!, destination: { col: other.ownHero.position.col + 1, row: other.ownHero.position.row } };
    const planned: HeroPlan = { heroId: other.ownHero.id, queue: [move], pitched: [other.ownHero.hand[1]!] };
    // LEFT_1 has committed; LEFT_0 still plans.
    await host.submitPlan(LEFT_1, planned, T0 + 1);
    for (const seat of ALL_SEATS) {
      const view = await host.getSeatView(seat);
      expect(Object.keys(view.ownHero)).toContain("hand");
      for (const hero of [...view.allies, ...view.enemies]) {
        expect(Object.keys(hero)).not.toContain("hand");
        expect(Object.keys(hero)).not.toContain("energy");
        expect(Object.keys(hero)).not.toContain("queue");
      }
      expect(JSON.stringify(view)).not.toMatch(/seed|rng|queue|energy|pitched/i);
    }
    const mine = await host.getSeatView(LEFT_0);
    expect(JSON.stringify(mine)).not.toContain(`"hand":${JSON.stringify(other.ownHero.hand)}`);
    expect(JSON.stringify(await host.commitState())).not.toMatch(/queue|pitched|destination|card/i);
  });
});
