import { HAND_SIZE, ROUND_LIMIT } from "../rules/numbers";
import { describe, expect, it } from "vitest";
import { HERO_DECKS } from "../rules/cards";
import { seatId, SquadId } from "../rules/squads";
import { ActionKind, type HeroPlan } from "../simulation/plan";
import { createLocalSeatMatch, restoreLocalSeatMatch } from "./offline-match";
import { SNAPSHOT_VERSION } from "./snapshot";
import { HeroClass } from "../rules/cards";
import { buildSquadView } from "../simulation/build-views";
import { createMatch, DEFAULT_SQUADS, startRound } from "../simulation/match";

describe("the Squad View of a new match", () => {
  it("shows the Squad's own Heroes with their Hands and counts", () => {
    const view = buildSquadView(startRound(createMatch(42)), SquadId.Left);
    expect(view.round).toBe(1);
    expect(view.roundLimit).toBe(ROUND_LIMIT);
    expect(view.heroes).toHaveLength(3);
    for (const hero of view.heroes) {
      expect(hero.hand).toHaveLength(HAND_SIZE);
      expect(hero.deckCount).toBe(HERO_DECKS[hero.heroClass].length - HAND_SIZE);
      expect(hero.exileCount).toBe(0);
      expect(hero.discardCount).toBe(0);
      expect(hero.position.col).toBeLessThan(15);
    }
  });

  it("contains no enemy Hands, Deck order, seed or PRNG state", () => {
    const view = buildSquadView(startRound(createMatch(123456)), SquadId.Left);
    const json = JSON.stringify(view);
    expect(Object.keys(view).sort()).toEqual(["destroyedCover", "enemies", "grid", "heroes", "ownPlacedCover", "placedCover", "revealedAreas", "round", "roundLimit", "scannedAreas", "scores", "scrapFields", "squad", "visibleTiles", "wreckCover", "zones"]);
    expect(Object.keys(view.heroes[0]!).sort()).toEqual(["deckCount", "discardCount", "exhausted", "exileCount", "hand", "heroClass", "hidden", "id", "marked", "position", "scrap", "slowed"]);
    expect(view.enemies).toHaveLength(3);
    // At the Drop Point areas no enemy is in sight yet, so nothing but identity is delivered.
    expect(view.enemies.map((enemy) => Object.keys(enemy).sort())).toEqual(
      Array(3).fill(["heroClass", "id", "visibility"]),
    );
    expect(json).not.toMatch(/seed|rng/i);
  });
});

describe("local Seat match", () => {
  const left = (index: 0 | 1 | 2) => seatId(SquadId.Left, index);
  /** The class of the first Hero of the default Left Squad: the human then plays the Hero a Squad-level match gave the player. */
  const FIRST = DEFAULT_SQUADS[SquadId.Left][0];
  const wait = (heroId: string): HeroPlan => ({ heroId, queue: [{ kind: ActionKind.Wait }], pitched: [] });

  it("lets the AI move the allied Heroes", async () => {
    const match = createLocalSeatMatch(7, FIRST);
    const before = await match.getSeatView();
    const { view, events } = await match.submitPlan(wait(before.ownHero.id));
    expect(view).toEqual(await match.getSeatView());
    expect(view.round).toBe(before.round + 1);
    expect(view.allies.map((ally) => ally.position)).not.toEqual(before.allies.map((ally) => ally.position));
    expect(events.length).toBeGreaterThan(0);
  });

  it("moves the Hero, discards the card and draws a new one the next Round", async () => {
    const match = createLocalSeatMatch(7, FIRST);
    const before = (await match.getSeatView()).ownHero;
    const destination = { col: 1, row: before.position.row - 2 };
    const result = await match.submitPlan({ heroId: before.id, queue: [{ kind: ActionKind.Move, card: before.hand[0]!, destination }], pitched: [] });
    const own = result.events.filter((event) => event.heroId === before.id);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((event) => event.tick === 1)).toBe(true);
    expect(result.view.ownHero.position).toEqual(destination);
    expect(result.view.ownHero.hand).toHaveLength(HAND_SIZE);
    expect(result.view.ownHero.hand).not.toContain(before.hand[0]);
  });

  it("replays a recorded seed and plans to the same final state", async () => {
    async function play(seed: number, recorded?: HeroPlan[]) {
      const match = createLocalSeatMatch(seed, FIRST);
      const plans: HeroPlan[] = [];
      const events = [];
      let view = await match.getSeatView();
      while (!view.result) {
        const recordedPlan = recorded?.[plans.length];
        let result;
        if (recordedPlan) {
          result = await match.submitPlan(recordedPlan);
          plans.push(recordedPlan);
        } else {
          // Scripted player: the Own Hero steps one column along the Row each Round with its first card. If the host
          // rejects the step, the Queue stays empty (as after a timeout).
          const hero = view.ownHero;
          const step = { col: hero.position.col + (hero.position.col < 5 ? 1 : -1), row: hero.position.row };
          const moving: HeroPlan = { heroId: hero.id, queue: [{ kind: ActionKind.Move, card: hero.hand[0]!, destination: step }], pitched: [] };
          const idle: HeroPlan = { heroId: hero.id, queue: [], pitched: [] };
          let plan = moving;
          try {
            result = await match.submitPlan(moving);
          } catch {
            plan = idle;
            result = await match.submitPlan(idle);
          }
          plans.push(plan);
        }
        events.push(result.events);
        view = result.view;
      }
      return { plans, events, view };
    }
    const first = await play(2024);
    expect(first.plans.some((plan) => plan.queue.length > 0)).toBe(true);
    const replay = await play(2024, first.plans);
    expect(replay.view).toEqual(first.view);
    expect(replay.events).toEqual(first.events);
    expect(first.view.result).toBeDefined();
  }, 60_000);

  it("resumes a match saved when the Drop Point was still called spawn", () => {
    const match = createLocalSeatMatch(5, FIRST);
    const text = match.snapshot();
    expect(text).toContain('"dropPoint"');
    const resumed = restoreLocalSeatMatch(text.replaceAll('"dropPoint"', '"spawn"'), { seat: match.seat })!;
    expect(resumed.snapshot()).toBe(text);
  });

  it("rejects an invalid plan", async () => {
    const match = createLocalSeatMatch(7, FIRST);
    const hero = (await match.getSeatView()).ownHero;
    const move = { kind: ActionKind.Move as const, card: hero.hand[0]!, destination: { col: 20, row: 5 } };
    await expect(match.submitPlan({ heroId: hero.id, queue: [move], pitched: [] })).rejects.toThrow("Invalid plan");
  });

  it("gives the human the first Seat of the Left Squad with the chosen class; the AI Seats take the other classes", async () => {
    const view = await createLocalSeatMatch(7, HeroClass.Assassin).getSeatView();
    expect(view.seat).toBe(left(0));
    expect(view.ownHero.heroClass).toBe(HeroClass.Assassin);
    expect(view.allies.map((ally) => ally.heroClass).sort()).toEqual([HeroClass.Bruiser, HeroClass.Controller]);
    expect(view.allies.every((ally) => !("hand" in ally))).toBe(true);
  });

  it("resolves the Round with the plan of the human's Hero and shows the next Round", async () => {
    const match = createLocalSeatMatch(7, HeroClass.Bruiser);
    const { ownHero } = await match.getSeatView();
    const { view, events } = await match.submitPlan({ heroId: ownHero.id, queue: [{ kind: ActionKind.Wait }], pitched: [] });
    expect(view.round).toBe(2);
    expect(events.length).toBeGreaterThan(0);
    expect(view.ownHero.id).toBe(ownHero.id);
  });

  it("plans the allies the way the Resolution does", async () => {
    const match = createLocalSeatMatch(7, HeroClass.Controller);
    const { ownHero, allies } = await match.getSeatView();
    const plan = await match.getAllyPlan();
    expect(plan.heroes.map((hero) => hero.heroId).sort()).toEqual(allies.map((ally) => ally.id).sort());
    expect(plan.heroes.some((hero) => hero.heroId === ownHero.id)).toBe(false);
  });

  it("resumes a saved match in the same Seat and Round", async () => {
    const match = createLocalSeatMatch(9, HeroClass.Controller);
    const { ownHero } = await match.getSeatView();
    await match.submitPlan({ heroId: ownHero.id, queue: [{ kind: ActionKind.Wait }], pitched: [] });
    const resumed = restoreLocalSeatMatch(match.snapshot(), { seat: match.seat })!;
    expect(resumed.seed).toBe(9);
    expect(await resumed.getSeatView()).toEqual(await match.getSeatView());
    expect(resumed.snapshot()).toBe(match.snapshot());
    // Both continue identically.
    expect(await resumed.submitPlan(wait(ownHero.id))).toEqual(await match.submitPlan(wait(ownHero.id)));
  });

  it("finds the Seat of a save from before Seats by the class of its Own Hero", async () => {
    const snapshot = createLocalSeatMatch(9, HeroClass.Bruiser).snapshot();
    const resumed = restoreLocalSeatMatch(snapshot, { legacyHeroClass: HeroClass.Assassin })!;
    expect(resumed.seat).toBe(left(2));
    expect((await resumed.getSeatView()).ownHero.heroClass).toBe(HeroClass.Assassin);
  });

  it("refuses an unreadable text, another schema version and a Seat that does not exist or is the enemy's", () => {
    const snapshot = createLocalSeatMatch(9, HeroClass.Bruiser).snapshot();
    expect(restoreLocalSeatMatch("nope", { seat: left(0) })).toBeUndefined();
    expect(restoreLocalSeatMatch(JSON.stringify({ ...JSON.parse(snapshot), version: -1 }), { seat: left(0) })).toBeUndefined();
    expect(restoreLocalSeatMatch(snapshot, { seat: "left-7" as never })).toBeUndefined();
    expect(restoreLocalSeatMatch(snapshot, { seat: seatId(SquadId.Right, 0) })).toBeUndefined();
    expect(restoreLocalSeatMatch("null", { seat: left(0) })).toBeUndefined();
    expect(restoreLocalSeatMatch(JSON.stringify({ version: SNAPSHOT_VERSION, match: {} }), { seat: left(0) })).toBeUndefined();
  });

  it("tells two Heroes of the same class apart by Seat: the Own Hero is the one of the Seat", async () => {
    const twins = { [SquadId.Left]: [HeroClass.Bruiser, HeroClass.Bruiser, HeroClass.Controller], [SquadId.Right]: [HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin] } as const;
    const snapshot = JSON.stringify({ version: SNAPSHOT_VERSION, match: startRound(createMatch(3, {}, twins)) });
    const first = (await restoreLocalSeatMatch(snapshot, { seat: left(0) })!.getSeatView()).ownHero;
    const second = restoreLocalSeatMatch(snapshot, { seat: left(1) })!;
    const view = await second.getSeatView();
    expect(first.heroClass).toBe(HeroClass.Bruiser);
    expect(view.ownHero.heroClass).toBe(HeroClass.Bruiser);
    expect(view.ownHero.id).not.toBe(first.id);
    expect(view.allies.map((ally) => ally.id)).toContain(first.id);
    const { view: next } = await second.submitPlan({ heroId: view.ownHero.id, queue: [{ kind: ActionKind.Wait }], pitched: [] });
    expect(next.round).toBe(2);
    expect(next.ownHero.id).toBe(view.ownHero.id);
  });
});
