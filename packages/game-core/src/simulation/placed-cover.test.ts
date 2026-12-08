import { MAX_PLACED_COVER_PER_SQUAD } from "../rules/numbers";
import { describe, expect, it } from "vitest";
import { cardIndex, HeroClass } from "../rules/cards";
import { EventKind } from "./events";
import { SquadId } from "../rules/squads";
import { buildSquadView } from "./build-views";
import { createMatch, type MatchState, startRound } from "./match";
import { ActionKind, type SquadPlan } from "./plan";
import { CoverKind, coverAgainst, coverAt, type GridPosition, tileAt, TileKind } from "../rules/notstrom-map";
import { resolveRound } from "./resolution";

const LEFT_CONTROLLER = "left-controller";
const RIGHT_CONTROLLER = "right-controller";
const RIGHT_BRUISER = "right-bruiser";

// Urban Renewal (card 4) is Pitch fodder where Temporary Solution is played; Scrap makes its Cover Full.
const TEMPORARY_SOLUTION = cardIndex(HeroClass.Controller, "Temporary Solution");
const URBAN_RENEWAL = cardIndex(HeroClass.Controller, "Urban Renewal");
const LEFT_ASSASSIN = "left-assassin";
const LONG_SHOT = 0; // Assassin card 0: damage 3, Range 3 to 7
const BRUISER_SLAM_SHOT = 2; // Pitch fodder

const hero = (match: MatchState, id: string) => match.heroes.find((candidate) => candidate.id === id)!;
const tileOf = (index: number): GridPosition => ({ col: 8 + index, row: 3 });

/** Plays Temporary Solution with the Controller of `squad` onto `tile`, in a new Round; with `scrap` it makes Full Cover. */
function place(match: MatchState, squad: SquadId, card: number, tile: GridPosition, scrap = false) {
  const next = startRound(match);
  const id = squad === SquadId.Left ? LEFT_CONTROLLER : RIGHT_CONTROLLER;
  hero(next, id).position = { col: tile.col, row: tile.row + 1 };
  hero(next, id).hand = [card, 4, 1, 5];
  hero(next, id).scrap = scrap;
  const plan: SquadPlan = {
    squad,
    heroes: [{ heroId: id, queue: [{ kind: ActionKind.Primary, card, target: id, tile }], pitched: [4] }],
  };
  return resolveRound(next, [plan]);
}

describe("Placed Cover", () => {
  it("is still there after many Rounds", () => {
    let { match } = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, tileOf(0));
    for (let round = 0; round < 5; round += 1) match = resolveRound(startRound(match), []).match;
    expect(coverAt(match.grid, tileOf(0))).toBe(CoverKind.Half);
  });

  it("removes the oldest tile of the Squad when a fourth is placed, and says so with a destroyed-Cover event", () => {
    let match = startRound(createMatch(5));
    for (let index = 0; index < MAX_PLACED_COVER_PER_SQUAD; index += 1) {
      match = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(index)).match;
    }
    expect(match.placedCover).toHaveLength(MAX_PLACED_COVER_PER_SQUAD);
    const fourth = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(3));
    expect(fourth.events).toContainEqual(expect.objectContaining({ kind: EventKind.CoverDestroyed, to: tileOf(0) }));
    expect(coverAt(fourth.match.grid, tileOf(0))).toBe(CoverKind.None);
    for (const index of [1, 2, 3]) expect(coverAt(fourth.match.grid, tileOf(index))).toBe(CoverKind.Half);
    expect(fourth.match.placedCover.map(({ position }) => position)).toEqual([tileOf(1), tileOf(2), tileOf(3)]);
  });

  it("counts per Squad", () => {
    let match = startRound(createMatch(5));
    for (let index = 0; index < MAX_PLACED_COVER_PER_SQUAD; index += 1) {
      match = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(index)).match;
    }
    const right = place(match, SquadId.Right, TEMPORARY_SOLUTION, tileOf(5));
    expect(right.events.some(({ kind }) => kind === EventKind.CoverDestroyed)).toBe(false);
    expect(right.match.placedCover).toHaveLength(MAX_PLACED_COVER_PER_SQUAD + 1);
    expect(coverAt(right.match.grid, tileOf(0))).toBe(CoverKind.Half);
  });

  it("lists the own Placed Cover in the order of placing, and the oldest goes first when a fourth is placed", () => {
    let match = startRound(createMatch(5));
    for (let index = 0; index < MAX_PLACED_COVER_PER_SQUAD; index += 1) {
      match = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(index)).match;
    }
    expect(buildSquadView(match, SquadId.Left).ownPlacedCover).toEqual([tileOf(0), tileOf(1), tileOf(2)]);
    const fourth = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(3));
    expect(buildSquadView(fourth.match, SquadId.Left).ownPlacedCover).toEqual([tileOf(1), tileOf(2), tileOf(3)]);
  });

  it("shows the enemy Placed Cover it sees as not its own, and none it has not seen", () => {
    const placed = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, tileOf(0)).match;
    // Out of sight: the Right Squad knows nothing of it.
    const unseen = buildSquadView(placed, SquadId.Right);
    expect([unseen.placedCover, unseen.ownPlacedCover]).toEqual([[], []]);
    // In sight (a Right Hero near the tile): it is in `placedCover` and not in `ownPlacedCover`.
    hero(placed, RIGHT_BRUISER).position = { col: tileOf(0).col + 2, row: tileOf(0).row };
    const seen = buildSquadView(placed, SquadId.Right);
    expect(seen.placedCover).toEqual([tileOf(0)]);
    expect(seen.ownPlacedCover).toEqual([]);
    expect(buildSquadView(placed, SquadId.Left).ownPlacedCover).toEqual([tileOf(0)]);
  });

  it("does not count the Cover wreck of an Exhausted Hero", () => {
    let match = startRound(createMatch(5));
    hero(match, RIGHT_BRUISER).position = { col: 12, row: 8 };
    hero(match, RIGHT_BRUISER).deck = [];
    match = startRound(resolveRound(match, []).match);
    expect(hero(match, RIGHT_BRUISER).exhausted).toBe(true);
    expect(match.placedCover).toEqual([]);
    for (let index = 0; index < MAX_PLACED_COVER_PER_SQUAD; index += 1) {
      match = place(match, SquadId.Right, TEMPORARY_SOLUTION, tileOf(index)).match;
    }
    expect(coverAt(match.grid, { col: 12, row: 8 })).toBe(CoverKind.Half);
    expect(match.placedCover).toHaveLength(MAX_PLACED_COVER_PER_SQUAD);
  });

  /** The Left Assassin at (5,3) attacks the Right Bruiser on (8,3), where Cover was placed. */
  function attackOnCoveredTile(cover: CoverKind) {
    const placed = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, tileOf(0), cover === CoverKind.Full).match;
    expect(coverAt(placed.grid, tileOf(0))).toBe(cover);
    const next = startRound(placed);
    hero(next, LEFT_ASSASSIN).position = { col: 5, row: 3 };
    hero(next, LEFT_ASSASSIN).hand = [LONG_SHOT, 1, 2, 3];
    hero(next, RIGHT_BRUISER).position = tileOf(0);
    const plan: SquadPlan = {
      squad: SquadId.Left,
      heroes: [{ heroId: LEFT_ASSASSIN, queue: [{ kind: ActionKind.Primary, card: LONG_SHOT, target: RIGHT_BRUISER }], pitched: [1] }],
    };
    return resolveRound(next, [plan]);
  }

  it("is not destroyed by a normal Attack, and Half Cover reduces it by 1", () => {
    const { match, events } = attackOnCoveredTile(CoverKind.Half);
    expect(events.find(({ kind }) => kind === EventKind.AttackHit)).toMatchObject({ damage: 2 });
    expect(events.some(({ kind }) => kind === EventKind.CoverDestroyed)).toBe(false);
    expect(coverAt(match.grid, tileOf(0))).toBe(CoverKind.Half);
  });

  it("Full Cover blocks an Attack", () => {
    const { match, events } = attackOnCoveredTile(CoverKind.Full);
    expect(coverAgainst(match.grid, { col: 5, row: 3 }, tileOf(0))).toBe(CoverKind.Full);
    expect(events.some(({ kind }) => kind === EventKind.AttackHit)).toBe(false);
    expect(events.some(({ kind }) => kind === EventKind.AttackFailed)).toBe(true);
    expect(coverAt(match.grid, tileOf(0))).toBe(CoverKind.Full);
  });

  it("is destroyed by Urban Renewal and then no longer counts", () => {
    const placed = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, tileOf(0)).match;
    const next = startRound(placed);
    hero(next, LEFT_CONTROLLER).position = { col: 5, row: 3 };
    hero(next, LEFT_CONTROLLER).hand = [URBAN_RENEWAL, BRUISER_SLAM_SHOT, 1, 5];
    const plan: SquadPlan = {
      squad: SquadId.Left,
      heroes: [{
        heroId: LEFT_CONTROLLER,
        queue: [{ kind: ActionKind.Primary, card: URBAN_RENEWAL, target: LEFT_CONTROLLER, tile: tileOf(0) }],
        pitched: [BRUISER_SLAM_SHOT, 1],
      }],
    };
    const { match, events } = resolveRound(next, [plan]);
    expect(events.some(({ kind }) => kind === EventKind.CoverDestroyed)).toBe(true);
    expect(coverAt(match.grid, tileOf(0))).toBe(CoverKind.None);
    expect(match.placedCover).toEqual([]);
  });

  describe("on a Prime Zone tile", () => {
    const primeTile: GridPosition = { col: 22, row: 12 };

    it("gives the Prime Zone tile back when a Urban Renewal destroys the Cover", () => {
      const placed = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, primeTile).match;
      expect(tileAt(placed.grid, primeTile)).toBe(TileKind.HalfCover);
      const next = startRound(placed);
      hero(next, LEFT_CONTROLLER).position = { col: 19, row: 12 };
      hero(next, LEFT_CONTROLLER).hand = [URBAN_RENEWAL, BRUISER_SLAM_SHOT, 1, 5];
      const plan: SquadPlan = {
        squad: SquadId.Left,
        heroes: [{
          heroId: LEFT_CONTROLLER,
          queue: [{ kind: ActionKind.Primary, card: URBAN_RENEWAL, target: LEFT_CONTROLLER, tile: primeTile }],
          pitched: [BRUISER_SLAM_SHOT, 1],
        }],
      };
      const { match } = resolveRound(next, [plan]);
      expect(tileAt(match.grid, primeTile)).toBe(TileKind.PrimeZone);
    });

    it("gives the Prime Zone tile back when a fourth placement removes the oldest Cover", () => {
      let match = place(startRound(createMatch(5)), SquadId.Left, TEMPORARY_SOLUTION, primeTile).match;
      for (let index = 0; index < MAX_PLACED_COVER_PER_SQUAD; index += 1) {
        match = place(match, SquadId.Left, TEMPORARY_SOLUTION, tileOf(index)).match;
      }
      expect(tileAt(match.grid, primeTile)).toBe(TileKind.PrimeZone);
    });
  });
});
