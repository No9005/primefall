// How the AI finds its way to the objective, read from the Squad View only: no tile, zone or map is named here.

import { SquadId } from "../rules/squads";
import { type SquadView, Visibility } from "../simulation/views";
import { moveDestinations } from "../rules/movement";
import { type Grid, type GridPosition, isStepAllowed } from "../rules/notstrom-map";

/**
 * What the AI navigates on, read from the Squad View only: the map and the objective (the tiles that score). No tile,
 * zone or map is named in the code; a different map or winning condition only changes these inputs.
 */
export interface Navigation {
  grid: Grid;
  /** Walking distance in steps from every tile to the nearest free objective tile (see `distancesToObjective`). */
  distances: ReadonlyMap<number, number>;
  key: (tile: GridPosition) => number;
  isObjective: (tile: GridPosition) => boolean;
  /** Tries equally good destinations in the other order: a different tie-break gives a different candidate plan. */
  reverseTies: boolean;
}

/**
 * The tiles the AI heads for: the tiles of the zones with the highest value (the most Credits per Resolution).
 * A zone that is not unlocked yet counts for the value it will have: the AI walks toward it and arrives when it scores.
 * Who controls a zone is not read here: a held zone stays the goal so the Squad keeps it.
 */
function objectiveTiles(view: SquadView): GridPosition[] {
  const { zones } = view;
  const best = Math.max(0, ...zones.map((zone) => zone.value));
  return zones.filter((zone) => zone.value === best).flatMap((zone) => [...zone.tiles]);
}

/**
 * Walking distance in steps from every tile to the nearest objective tile that is not in `blocked`, going around
 * Walls and the blocked tiles (a Move can neither cross nor end on one). A Squad that only counted the Zone as a place to walk to
 * froze at its edge behind Squad mates standing in it (issue 147).
 */
function distancesToObjective(
  grid: Grid,
  key: (tile: GridPosition) => number,
  objective: readonly GridPosition[],
  blocked: ReadonlySet<number>,
): ReadonlyMap<number, number> {
  const free = objective.filter((tile) => !blocked.has(key(tile)));
  const distances = new Map<number, number>(free.map((tile) => [key(tile), 0]));
  const queue = [...free];
  for (const tile of queue) {
    for (let row = tile.row - 1; row <= tile.row + 1; row++) {
      for (let col = tile.col - 1; col <= tile.col + 1; col++) {
        const next = { col, row };
        if (distances.has(key(next)) || blocked.has(key(next)) || !isStepAllowed(tile, next, grid)) continue;
        distances.set(key(next), distances.get(key(tile))! + 1);
        queue.push(next);
      }
    }
  }
  return distances;
}

/** The navigation of a Squad View, and the tiles no Move should end on: enemies and Squad mates that stand on the objective. */
export function buildNavigation(
  view: SquadView,
  objective: readonly GridPosition[] = objectiveTiles(view),
  reverseTies = false,
): { nav: Navigation; blocked: Set<number> } {
  const { grid } = view;
  const key = ({ col, row }: GridPosition) => row * grid.width + col;
  const objectiveKeys = new Set(objective.map(key));
  const isObjective = (tile: GridPosition) => objectiveKeys.has(key(tile));
  const blocked = new Set<number>();
  for (const hero of view.heroes) {
    if (!hero.exhausted && isObjective(hero.position)) blocked.add(key(hero.position));
  }
  for (const enemy of view.enemies) {
    if (enemy.visibility === Visibility.Visible && !enemy.exhausted) blocked.add(key(enemy.position));
  }
  return { nav: { grid, distances: distancesToObjective(grid, key, objective, blocked), key, isObjective, reverseTies }, blocked };
}

/**
 * The Move 3 destinations in the order they are tried. The map is mirrored between the Squads, so the Right Squad
 * tries them in the mirrored order (rows from the top, columns from the right): with the same order for both, the tie
 * between equally good destinations always went to the one with the lowest column, which is a longer advance for the
 * Right Squad and made it win nearly every match (issue 87).
 */
export const destinationsInOrder = (from: GridPosition, squad: SquadId, { grid, reverseTies }: Navigation): GridPosition[] =>
  (squad === SquadId.Left) !== reverseTies
    ? moveDestinations(from, grid)
    : moveDestinations(from, grid).sort((a, b) => a.row - b.row || b.col - a.col);
