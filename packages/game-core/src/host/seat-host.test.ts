import { describe, expect, it } from "vitest";
import { HeroClass } from "../rules/cards";
import { EventKind, type MatchEvent } from "../simulation/events";
import { ALL_SEATS, type SeatId, seatId, SquadId } from "../rules/squads";
import { createLocalSeatHost } from "./offline-match";
import { playAiMatch } from "../ai/self-play";
import { ActionKind, type HeroPlan, PlanIssueKind, validateSeatPlan } from "../simulation/plan";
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
  it("with six AI Seats plays the same whole match as AI against AI", async () => {
    const host = createSeatHost({ seed: 11, seats: allAiSeats(), now: T0 });
    const limit = (await host.getSeatView(LEFT_0)).roundLimit;
    for (let round = 0; round < limit && !(await host.getSeatView(LEFT_0)).result; round++) await host.advance(T0);
    const expected = playAiMatch(11, limit);
    for (const seat of ALL_SEATS) {
      const view = await host.getSeatView(seat);
      expect(view.result).toEqual(expected.match.result);
      expect(view.round).toBe(expected.match.round);
      expect(view.scores).toEqual(expected.match.scores);
      const own = expected.match.heroes.find((hero) => hero.id === view.ownHero.id)!;
      expect(view.ownHero.position).toEqual(own.position);
      expect(view.ownHero.deckCount).toBe(own.deck.length);
      expect(view.ownHero.hand).toEqual(own.hand);
    }
  });

  it("plays a mixed match with one waiting human Seat and five AI Seats to the end", async () => {
    const host = createSeatHost({ seed: 21, seats: humans([LEFT_0, HeroClass.Bruiser]), now: T0 });
    const limit = (await host.getSeatView(LEFT_0)).roundLimit;
    let now = T0;
    for (let round = 0; round < limit && !(await host.getSeatView(LEFT_0)).result; round++) {
      now += PLANNING_MS;
      await host.advance(now);
    }
    const view = await host.getSeatView(LEFT_0);
    expect(view.result).toBeDefined();
    expect(view.round).toBeLessThanOrEqual(limit);
    expect((await host.commitState()).deadline).toBeUndefined();
    await expect(host.submitPlan(LEFT_0, idle(view.ownHero.id), now)).rejects.toThrow("over");
    expect((await host.advance(now + PLANNING_MS)).round).toBe(view.round);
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

  it("gives a Seat only the events its Squad perceives, with no Hand, Queue, seed or PRNG state", async () => {
    const seed = 987654;
    const seats = humans([LEFT_0, HeroClass.Bruiser], [LEFT_1, HeroClass.Controller]);
    const host = createSeatHost({ seed, seats, now: T0 });
    const first = await host.getSeatView(LEFT_0);
    const second = await host.getSeatView(LEFT_1);
    const move = { kind: ActionKind.Move as const, card: second.ownHero.hand[0]!, destination: { col: second.ownHero.position.col + 1, row: second.ownHero.position.row } };
    await host.submitPlan(LEFT_1, { heroId: second.ownHero.id, queue: [move], pitched: [second.ownHero.hand[1]!] }, T0 + 1);
    await host.submitPlan(LEFT_0, idle(first.ownHero.id), T0 + 2);

    const publicKeys = new Set(["kind", "tick", "heroId", "from", "to", "amount", "targetId", "absorbed", "crossfire", "damage", "marked", "full", "halfCover", "closeBonus", "casterId", "card", "reason", "distance", "tile", "squad", "zone"]);
    for (const seat of ALL_SEATS) {
      const events = await host.getSeatEvents(seat);
      expect(JSON.stringify(events)).not.toMatch(/seed|rng|prng|hand|queue|energy|pitched/i);
      expect(JSON.stringify(events)).not.toContain(String(seed));
      for (const event of events) for (const key of Object.keys(event)) expect(publicKeys.has(key)).toBe(true);
    }
    // Fog of War: Seats of a Squad share what the Squad perceives, and a Squad does not perceive everything.
    const key = (event: MatchEvent) => JSON.stringify([event.kind, event.tick, event.heroId]);
    const left = await host.getSeatEvents(LEFT_0);
    const right = await host.getSeatEvents(seatId(SquadId.Right, 2));
    expect(await host.getSeatEvents(LEFT_1)).toEqual(left);
    const all = new Set([...left, ...right].map(key));
    expect(left.length).toBeGreaterThan(0);
    expect(new Set(left.map(key)).size).toBeLessThan(all.size);
    expect(new Set(right.map(key)).size).toBeLessThan(all.size);
  });
});
