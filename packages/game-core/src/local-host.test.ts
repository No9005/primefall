import { HAND_SIZE, ROUND_LIMIT } from "./rules";
import { describe, expect, it } from "vitest";
import { HERO_DECKS } from "./cards";
import { seatId, SquadId } from "./host";
import { ActionKind, type SquadPlan } from "./plan";
import { createLocalHost, createLocalSeatMatch, restoreLocalHost, restoreLocalSeatMatch, SNAPSHOT_VERSION } from "./local-host";
import { HeroClass } from "./cards";
import { createMatch, startRound } from "./match";

describe("local host", () => {
  it("answers asynchronously with the Squad's own Heroes, Hands and counts", async () => {
    const pending = createLocalHost(42).getSquadView(SquadId.Left);
    expect(pending).toBeInstanceOf(Promise);
    const view = await pending;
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

  it("contains no enemy Hands, Deck order, seed or PRNG state", async () => {
    const view = await createLocalHost(123456).getSquadView(SquadId.Left);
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

  it("lets the AI move the allied Heroes the player did not plan", async () => {
    const host = createLocalHost(7);
    const before = await host.getSquadView(SquadId.Left);
    const result = await host.submitPlan({ squad: SquadId.Left, heroes: [] });
    expect(result.view).toEqual(await host.getSquadView(SquadId.Left));
    expect(result.view.round).toBe(before.round + 1);
    expect(result.view.heroes.map((hero) => hero.position)).not.toEqual(before.heroes.map((hero) => hero.position));
    expect(result.events.length).toBeGreaterThan(0);
  });

  it("leaves the allied Heroes the player planned to the player", async () => {
    const host = createLocalHost(7);
    const before = await host.getSquadView(SquadId.Left);
    const plan = { squad: SquadId.Left, heroes: before.heroes.map((hero) => ({ heroId: hero.id, queue: [] })) };
    const result = await host.submitPlan(plan);
    expect(result.view.heroes.map((hero) => hero.position)).toEqual(before.heroes.map((hero) => hero.position));
  });

  it("moves the Hero, discards the card and draws a new one the next Round", async () => {
    const host = createLocalHost(7);
    const before = (await host.getSquadView(SquadId.Left)).heroes[0]!;
    const plan = {
      squad: SquadId.Left,
      heroes: [{ heroId: before.id, queue: [{ kind: ActionKind.Move as const, card: before.hand[0]!, destination: { col: 1, row: before.position.row - 2 } }] }],
    };
    const result = await host.submitPlan(plan);
    const own = result.events.filter((event) => event.heroId === before.id);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((event) => event.tick === 1)).toBe(true);
    const after = result.view.heroes[0]!;
    expect(after.position).toEqual({ col: 1, row: before.position.row - 2 });
    expect(after.hand).toHaveLength(HAND_SIZE);
    expect(after.hand).not.toContain(before.hand[0]);
  });

  it("replays a recorded seed and plans to the same final state", async () => {
    async function play(seed: number, recorded?: SquadPlan[]) {
      const host = createLocalHost(seed);
      const plans: SquadPlan[] = [];
      const events = [];
      let view = await host.getSquadView(SquadId.Left);
      while (!view.result) {
        const recordedPlan = recorded?.[plans.length];
        let result;
        if (recordedPlan) {
          result = await host.submitPlan(recordedPlan);
          plans.push(recordedPlan);
        } else {
          // Scripted player: the first Hero steps one column along the Row each Round with its
          // first card. If the host rejects the step, the Queue stays empty (as after a timeout).
          const hero = view.heroes[0]!;
          const step = { col: hero.position.col + (hero.position.col < 5 ? 1 : -1), row: hero.position.row };
          const moving: SquadPlan = {
            squad: SquadId.Left,
            heroes: [{ heroId: hero.id, queue: [{ kind: ActionKind.Move as const, card: hero.hand[0]!, destination: step }] }],
          };
          const idle: SquadPlan = { squad: SquadId.Left, heroes: [{ heroId: hero.id, queue: [] }] };
          let plan = moving;
          try {
            result = await host.submitPlan(moving);
          } catch {
            plan = idle;
            result = await host.submitPlan(idle);
          }
          plans.push(plan);
        }
        events.push(result.events);
        view = result.view;
      }
      return { plans, events, view };
    }
    const first = await play(2024);
    expect(first.plans.some((plan) => plan.heroes.some((hero) => hero.queue.length > 0))).toBe(true);
    const replay = await play(2024, first.plans);
    expect(replay.view).toEqual(first.view);
    expect(replay.events).toEqual(first.events);
    expect(first.view.result).toBeDefined();
  }, 60_000);

  it("resumes a saved match with the same Round, Decks, Hands and positions", async () => {
    const host = createLocalHost(11);
    await host.submitPlan({ squad: SquadId.Left, heroes: [] });
    const resumed = restoreLocalHost(host.snapshot())!;
    expect(resumed.seed).toBe(11);
    expect(await resumed.getSquadView(SquadId.Left)).toEqual(await host.getSquadView(SquadId.Left));
    // Both continue identically.
    const plan = { squad: SquadId.Left, heroes: [] };
    expect(await resumed.submitPlan(plan)).toEqual(await host.submitPlan(plan));
  });

  it("ignores a snapshot with another schema version or garbage", () => {
    const saved = JSON.parse(createLocalHost(1).snapshot());
    expect(restoreLocalHost(JSON.stringify({ ...saved, version: SNAPSHOT_VERSION + 1 }))).toBeUndefined();
    expect(restoreLocalHost("not json")).toBeUndefined();
    expect(restoreLocalHost("null")).toBeUndefined();
    expect(restoreLocalHost(JSON.stringify({ version: SNAPSHOT_VERSION, match: {} }))).toBeUndefined();
  });

  it("resumes a match saved when the Drop Point was still called spawn", async () => {
    const text = createLocalHost(5).snapshot();
    expect(text).toContain('"dropPoint"');
    const old = text.replaceAll('"dropPoint"', '"spawn"');
    const resumed = restoreLocalHost(old)!;
    expect(resumed.snapshot()).toBe(text);
  });

  it("rejects an invalid plan", async () => {
    const host = createLocalHost(7);
    const hero = (await host.getSquadView(SquadId.Left)).heroes[0]!;
    const move = { kind: ActionKind.Move as const, card: hero.hand[0]!, destination: { col: 20, row: 5 } };
    await expect(host.submitPlan({ squad: SquadId.Left, heroes: [{ heroId: hero.id, queue: [move] }] })).rejects.toThrow("Invalid plan");
  });
});

describe("local Seat match", () => {
  const left = (index: 0 | 1 | 2) => seatId(SquadId.Left, index);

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
    expect(await resumed.getSeatView()).toEqual(await match.getSeatView());
    expect(resumed.snapshot()).toBe(match.snapshot());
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
