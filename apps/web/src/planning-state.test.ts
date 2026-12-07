import { ActionKind, type CardIndex, cardIndex, CardTarget, HERO_DECKS, HeroClass } from "game-core";
import { describe, expect, it } from "vitest";
import { IDLE, openCard, press } from "./card-pull";
import { initialPlanningState, type PlanningAction, planningReducer, type PlanningState } from "./planning-state";
import { CardUse } from "./planning-selection";

const KIT = { heroId: "L-assassin", heroClass: HeroClass.Assassin };
const LONG_SHOT = cardIndex(HeroClass.Assassin, "Long Shot");
const TEMPORARY_SOLUTION = cardIndex(HeroClass.Controller, "Temporary Solution");
/** A card of the Assassin that is played on the Hero itself, so it needs no target. */
const SELF_CARD = HERO_DECKS[HeroClass.Assassin].findIndex((card) => card.target === CardTarget.SelfHero) as CardIndex;
const TILE = { col: 4, row: 9 };

const start = initialPlanningState(KIT.heroId);
const run = (actions: readonly PlanningAction[], from: PlanningState = start) => actions.reduce(planningReducer, from);
const choose = (card: CardIndex, face: CardUse): PlanningAction => ({ kind: "pull", pull: IDLE, chosen: { card, face, owner: KIT } });

describe("planning state", () => {
  it("starts with nothing planned for the Own Hero", () => {
    expect(start).toEqual({ selectedId: KIT.heroId, queue: [], pitched: [], armed: undefined, aiming: undefined, pull: IDLE });
  });

  it("pitches a card chosen on its Pitch face", () => {
    expect(run([choose(2, CardUse.Pitch)])).toMatchObject({ pitched: [2], pull: IDLE });
  });

  it("arms a card chosen on its Move face and queues the Move on the tapped tile", () => {
    const armed = run([choose(1, CardUse.Move)]);
    expect(armed.armed).toBe(1);
    const moved = planningReducer(armed, { kind: "tapTile", tile: TILE, aimsAtTile: false, heroId: KIT.heroId });
    expect(moved).toMatchObject({ armed: undefined, queue: [{ kind: ActionKind.Move, card: 1, destination: TILE }] });
  });

  it("queues a Primary that targets the Hero itself at once", () => {
    expect(SELF_CARD).toBeGreaterThanOrEqual(0);
    expect(run([choose(SELF_CARD, CardUse.Primary)])).toMatchObject({ aiming: undefined, queue: [{ kind: ActionKind.Primary, card: SELF_CARD, target: KIT.heroId }] });
  });

  it("aims a Primary with an enemy target and queues it on the tapped enemy", () => {
    const aiming = run([choose(LONG_SHOT, CardUse.Primary)]);
    expect(aiming).toMatchObject({ aiming: LONG_SHOT, queue: [] });
    expect(planningReducer(aiming, { kind: "aimAtHero", targetId: "R-bruiser" })).toMatchObject({
      aiming: undefined,
      queue: [{ kind: ActionKind.Primary, card: LONG_SHOT, target: "R-bruiser" }],
    });
  });

  it("queues a card aimed at a tile on the tapped tile", () => {
    const controller = { heroId: "L-controller", heroClass: HeroClass.Controller };
    const aiming = run([{ kind: "pull", pull: IDLE, chosen: { card: TEMPORARY_SOLUTION, face: CardUse.Primary, owner: controller } }], initialPlanningState(controller.heroId));
    const placed = planningReducer(aiming, { kind: "tapTile", tile: TILE, aimsAtTile: true, heroId: controller.heroId });
    expect(placed).toMatchObject({ aiming: undefined, queue: [{ kind: ActionKind.Primary, card: TEMPORARY_SOLUTION, target: controller.heroId, tile: TILE }] });
  });

  it("ignores a tapped tile or enemy while no card waits for one", () => {
    expect(run([{ kind: "tapTile", tile: TILE, aimsAtTile: false, heroId: KIT.heroId }, { kind: "aimAtHero", targetId: "R-bruiser" }])).toEqual(start);
  });

  it("takes the card in use back, and the pulled card with it on put back", () => {
    const aiming = run([choose(LONG_SHOT, CardUse.Primary), { kind: "pull", pull: openCard(3) }]);
    expect(planningReducer(aiming, { kind: "cancelUse" })).toMatchObject({ aiming: undefined, pull: openCard(3) });
    expect(planningReducer(aiming, { kind: "putBack" })).toMatchObject({ aiming: undefined, pull: IDLE });
  });

  it("frees a used card when it is tapped, and opens a free one", () => {
    const planned = run([choose(2, CardUse.Pitch), choose(1, CardUse.Move), { kind: "tapTile", tile: TILE, aimsAtTile: false, heroId: KIT.heroId }]);
    expect(planningReducer(planned, { kind: "toggleCard", card: 2, opens: false })).toMatchObject({ pitched: [], queue: planned.queue });
    expect(planningReducer(planned, { kind: "toggleCard", card: 1, opens: false })).toMatchObject({ pitched: [2], queue: [] });
    expect(planningReducer(planned, { kind: "toggleCard", card: 4, opens: true }).pull).toEqual(openCard(4));
  });

  it("drops a pulled card into the Queue the way the tap flow does", () => {
    const pulled = run([{ kind: "pull", pull: press(1, { x: 0, y: 0 }) }]);
    expect(planningReducer(pulled, { kind: "drop", card: 1, drop: { use: CardUse.Move, tile: TILE } })).toMatchObject({
      pull: IDLE,
      queue: [{ kind: ActionKind.Move, card: 1, destination: TILE }],
    });
  });

  it("queues a Wait and removes a queued action", () => {
    const waited = run([{ kind: "wait" }, choose(1, CardUse.Move), { kind: "tapTile", tile: TILE, aimsAtTile: false, heroId: KIT.heroId }]);
    expect(waited.queue.map((action) => action.kind)).toEqual([ActionKind.Wait, ActionKind.Move]);
    expect(planningReducer(waited, { kind: "removeQueued", index: 0 }).queue).toEqual([{ kind: ActionKind.Move, card: 1, destination: TILE }]);
  });

  it("undoes the last queued action first, then the last Pitch", () => {
    const planned = run([choose(2, CardUse.Pitch), { kind: "wait" }]);
    const once = planningReducer(planned, { kind: "undo" });
    expect(once).toMatchObject({ queue: [], pitched: [2] });
    expect(planningReducer(once, { kind: "undo" })).toMatchObject({ queue: [], pitched: [] });
    expect(planningReducer(planningReducer(planned, { kind: "unpitchLast" }), { kind: "undo" })).toMatchObject({ queue: [], pitched: [] });
  });

  it("empties the Queue when the planning time runs out, and resets the plan after the Resolution", () => {
    const planned = run([choose(2, CardUse.Pitch), { kind: "wait" }, choose(1, CardUse.Move)]);
    expect(planningReducer(planned, { kind: "clearQueue" })).toMatchObject({ queue: [], pitched: [2], armed: 1 });
    expect(planningReducer(planned, { kind: "resolved" })).toMatchObject({ queue: [], pitched: [], armed: undefined, pull: IDLE });
  });

  it("takes the aimed card back at the Commit and after the Resolution, so the next Round starts with nothing in use", () => {
    const aimingAtCommit = run([choose(2, CardUse.Pitch), { kind: "wait" }, choose(LONG_SHOT, CardUse.Primary), { kind: "pull", pull: openCard(3) }]);
    const committed = planningReducer(aimingAtCommit, { kind: "committed" });
    expect(committed).toMatchObject({ queue: aimingAtCommit.queue, pitched: [2], armed: undefined, aiming: undefined, pull: IDLE });
    // The reset after the Resolution takes it back on its own too, so no aimed card outlives the Round.
    expect(planningReducer(aimingAtCommit, { kind: "resolved" })).toEqual(start);
  });

  it("keeps the plan when the selected Hero is selected again, but takes the card in use back", () => {
    const planned = run([{ kind: "wait" }, choose(LONG_SHOT, CardUse.Primary)]);
    expect(planningReducer(planned, { kind: "select", heroId: KIT.heroId, playing: false })).toMatchObject({ queue: planned.queue, aiming: undefined, pull: IDLE });
  });
});
