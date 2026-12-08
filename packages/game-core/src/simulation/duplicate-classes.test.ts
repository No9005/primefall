import { describe, expect, it } from "vitest";
import { planSquad } from "../ai/planner";
import { HeroClass } from "../rules/cards";
import { EventKind } from "./events";
import { SquadId } from "../rules/squads";
import { buildSquadView } from "./build-views";
import { createMatch, type MatchState, startRound } from "./match";
import { ActionKind, validatePlan, type SquadPlan } from "./plan";
import { resolveRound } from "./resolution";

const SQUADS = {
  [SquadId.Left]: [HeroClass.Bruiser, HeroClass.Bruiser, HeroClass.Bruiser],
  [SquadId.Right]: [HeroClass.Assassin, HeroClass.Assassin, HeroClass.Controller],
} as const;

const hero = (match: MatchState, id: string) => match.heroes.find((candidate) => candidate.id === id)!;
const newMatch = (seed = 3) => startRound(createMatch(seed, {}, SQUADS));

describe("a Squad with the same Hero class several times", () => {
  it("gives every Hero its own id and keeps the default ids", () => {
    expect(newMatch().heroes.map(({ id }) => id)).toEqual([
      "left-bruiser", "left-bruiser-2", "left-bruiser-3", "right-assassin", "right-assassin-2", "right-controller",
    ]);
    expect(startRound(createMatch(3)).heroes.map(({ id }) => id)).toEqual([
      "left-bruiser", "left-controller", "left-assassin", "right-bruiser", "right-controller", "right-assassin",
    ]);
  });

  it("moves only the Hero a plan names", () => {
    const match = newMatch();
    const second = hero(match, "left-bruiser-2");
    const firstStart = { ...hero(match, "left-bruiser").position };
    const destination = { col: second.position.col + 1, row: second.position.row };
    const plan: SquadPlan = { squad: SquadId.Left, heroes: [{ heroId: second.id, queue: [{ kind: ActionKind.Move, card: second.hand[0]!, destination }] }] };
    const after = resolveRound(match, [plan]).match;
    expect(hero(after, "left-bruiser").position).toEqual(firstStart);
    expect(hero(after, "left-bruiser-2").position).toEqual(destination);
  });

  it("attacks and Exhausts one of two same-class Heroes", () => {
    const match = newMatch();
    const attacker = hero(match, "left-bruiser-2");
    const target = hero(match, "right-assassin-2");
    const other = hero(match, "right-assassin");
    attacker.position = { col: 8, row: 3 };
    target.position = { col: 10, row: 3 };
    other.position = { col: 30, row: 10 };
    attacker.hand = [0, 1, 2, 3];
    target.deck = [target.deck[0]!];
    target.discard = [];
    const otherDeck = [...other.deck];
    const plan: SquadPlan = { squad: SquadId.Left, heroes: [{ heroId: attacker.id, queue: [{ kind: ActionKind.Primary, card: 0, target: target.id }], pitched: [1] }] };
    const { match: after, events } = resolveRound(match, [plan]);
    expect(events.find(({ kind }) => kind === EventKind.AttackHit)).toMatchObject({ heroId: attacker.id, targetId: target.id });
    expect(hero(after, target.id).exhausted).toBe(true);
    expect(hero(after, other.id).exhausted).toBe(false);
    expect(hero(after, other.id).deck).toEqual(otherDeck);
  });

  it("is planned by the AI with legal queues for every Hero, and plays on", () => {
    let match = newMatch(7);
    for (let round = 1; round <= 12 && !match.result; round++) {
      const plans = [SquadId.Left, SquadId.Right].map((squad) => {
        const view = buildSquadView(match, squad);
        const plan = planSquad(view, undefined, undefined, 7);
        expect(validatePlan(view, plan)).toEqual([]);
        return plan;
      });
      const resolved = resolveRound(match, plans).match;
      match = resolved.result ? resolved : startRound(resolved);
    }
    expect(match.round).toBeGreaterThan(1);
  });

  it("is deterministic for the same seed and composition", () => {
    const play = () => {
      const match = newMatch(11);
      const plans = [SquadId.Left, SquadId.Right].map((squad) => planSquad(buildSquadView(match, squad), undefined, undefined, 11));
      return resolveRound(match, plans);
    };
    expect(play()).toEqual(play());
  });
});
