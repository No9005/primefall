import { describe, expect, it } from "vitest";
import { playAiMatch } from "../ai/self-play";
import { SquadId } from "./squads";
import { createMatch, zonesOf } from "../simulation/match";
import { CoverKind, coverAt, destroyCover, dropPointStartTiles, findTiles, gridOf, type GridPosition, hasLineOfSight, isStepAllowed, MapId, positionKey, TileKind, tileAt, withTile } from "./notstrom-map";

const grid = gridOf(MapId.Polarnacht);
const centres = [{ col: 22, row: 3 }, { col: 22, row: 12 }, { col: 22, row: 21 }];
const dropPoints = (left: boolean) => findTiles(grid, TileKind.DropPoint).filter(({ col }) => (left ? col < 22 : col > 22));
const blocks = (tile: GridPosition) => tileAt(grid, tile) === TileKind.Wall || coverAt(grid, tile) === CoverKind.Full;

/** Steps from `from` to the nearest tile of `target`, by legal steps. */
function distanceTo(from: GridPosition, target: readonly GridPosition[]): number {
  const goal = new Set(target.map(positionKey));
  const seen = new Set([positionKey(from)]);
  let frontier = [from];
  for (let steps = 0; frontier.length > 0; steps++) {
    if (frontier.some((tile) => goal.has(positionKey(tile)))) return steps;
    const next: GridPosition[] = [];
    for (const tile of frontier) {
      for (let row = tile.row - 1; row <= tile.row + 1; row++) {
        for (let col = tile.col - 1; col <= tile.col + 1; col++) {
          const step = { col, row };
          if (seen.has(positionKey(step)) || !isStepAllowed(tile, step, grid)) continue;
          seen.add(positionKey(step));
          next.push(step);
        }
      }
    }
    frontier = next;
  }
  return Infinity;
}

describe("Polarnacht Map", () => {
  it("is 45 by 25 tiles, enclosed by Walls, and has no Overwatch Nests", () => {
    expect([grid.width, grid.height]).toEqual([45, 25]);
    for (let col = 0; col < 45; col++) expect([tileAt(grid, { col, row: 0 }), tileAt(grid, { col, row: 24 })]).toEqual([TileKind.Wall, TileKind.Wall]);
    for (let row = 0; row < 25; row++) expect([tileAt(grid, { col: 0, row }), tileAt(grid, { col: 44, row })]).toEqual([TileKind.Wall, TileKind.Wall]);
    expect(findTiles(grid, TileKind.OverwatchNest)).toEqual([]);
  });

  it("is point-symmetric: tile (c, r) equals tile (44 - c, 24 - r)", () => {
    for (let row = 0; row < 25; row++) for (let col = 0; col < 45; col++) expect(tileAt(grid, { col, row }), `${col},${row}`).toBe(tileAt(grid, { col: 44 - col, row: 24 - row }));
  });

  it("has the zones of the Notstrom Map: a 5 by 5 Prime Zone in the middle and a 3 by 3 Outpost north and south of it", () => {
    const [prime, north, south] = zonesOf(grid);
    expect([prime!.tiles.length, north!.tiles.length, south!.tiles.length]).toEqual([25, 9, 9]);
    expect(prime!.tiles.every(({ col, row }) => col >= 20 && col <= 24 && row >= 10 && row <= 14 && coverAt(grid, { col, row }) === CoverKind.None)).toBe(true);
    expect(north!.tiles.every(({ col, row }) => col >= 21 && col <= 23 && row >= 2 && row <= 4)).toBe(true);
    expect(south!.tiles.every(({ col, row }) => col >= 21 && col <= 23 && row >= 20 && row <= 22)).toBe(true);
  });

  it("gives each Squad a 2 by 5 Drop Point strip and starts its Heroes on the middle rows of the inner column", () => {
    expect(dropPoints(true)).toHaveLength(10);
    expect(dropPoints(false)).toHaveLength(10);
    expect(dropPointStartTiles(grid, true)).toEqual([11, 12, 13].map((row) => ({ col: 2, row })));
    expect(dropPointStartTiles(grid, false)).toEqual([11, 12, 13].map((row) => ({ col: 42, row })));
  });

  it("has no Line of Sight from a Drop Point of one Squad to a Drop Point of the other", () => {
    for (const a of dropPoints(true)) for (const b of dropPoints(false)) expect(hasLineOfSight(grid, a, b), `${positionKey(a)} to ${positionKey(b)}`).toBe(false);
  });

  it("has no open tile that sees the centres of the Prime Zone and of both Outposts at once", () => {
    for (let row = 0; row < 25; row++) {
      for (let col = 0; col < 45; col++) {
        if (blocks({ col, row })) continue;
        expect(centres.every((centre) => hasLineOfSight(grid, { col, row }, centre)), `${col},${row}`).toBe(false);
      }
    }
  });

  it("has no open straight run of more than 24 tiles along a row or a column", () => {
    for (const [lines, length, at] of [[25, 45, (a: number, b: number) => ({ col: b, row: a })], [45, 25, (a: number, b: number) => ({ col: a, row: b })]] as const) {
      for (let line = 0; line < lines; line++) {
        let run = 0;
        for (let i = 0; i < length; i++) {
          run = blocks(at(line, i)) ? 0 : run + 1;
          expect(run).toBeLessThanOrEqual(24);
        }
      }
    }
  });

  it("is equally far from both Squads to every zone", () => {
    const [left, right] = [dropPointStartTiles(grid, true)[1]!, dropPointStartTiles(grid, false)[1]!];
    for (const zone of zonesOf(grid)) {
      const toLeft = distanceTo(left, zone.tiles);
      expect(toLeft).toBeLessThan(Infinity);
      expect(distanceTo(right, zone.tiles)).toBe(toLeft);
    }
  });

  it("is the Grid a match on it is played on, and gives destroyed Placed Cover back as this map has it", () => {
    const match = createMatch(1, { map: MapId.Polarnacht });
    expect(match.grid.map).toBe(MapId.Polarnacht);
    expect(match.heroes.filter((hero) => hero.squad === SquadId.Left).map((hero) => hero.position)).toEqual(dropPointStartTiles(grid, true));
    const centre = { col: 22, row: 12 };
    const placed = withTile(match.grid, centre, TileKind.HalfCover);
    expect(tileAt(destroyCover(placed, centre), centre)).toBe(TileKind.PrimeZone);
  });

  it("is played to its end by the AI without an illegal plan", () => {
    for (const seed of [1, 2, 3]) {
      const { match, issues } = playAiMatch(seed, 15, 1, { map: MapId.Polarnacht });
      expect(issues, `seed ${seed}`).toEqual([]);
      expect(match.grid.map).toBe(MapId.Polarnacht);
      expect(match.result ?? match.round).toBeTruthy();
    }
  });
});
