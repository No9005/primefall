// How the AI finds its way to the objective, read from the Squad View only: no tile, zone or map is named here.

import { SquadId } from "../rules/squads";
import { type SquadView, Visibility } from "../simulation/views";
import { moveDestinations } from "../rules/movement";
import { type Grid, type GridPosition, isStepAllowed, perTerrain } from "../rules/notstrom-map";

/**
 * What the AI navigates on, read from the Squad View only: the map and the objective (the tiles that score). No tile,
 * zone or map is named in the code; a different map or winning condition only changes these inputs.
 */
export interface Navigation {
  grid: Grid;
  /** Walking distance in steps from the tile to the nearest free objective tile (see `distancesToObjective`); Infinity when none is reachable. */
  distanceTo: (tile: GridPosition) => number;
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

const UNREACHED = -1;
/** The eight tiles around a tile, as column and row offsets. */
const NEIGHBOURS = [-1, 0, 1].flatMap((dr) => [-1, 0, 1].filter((dc) => dc !== 0 || dr !== 0).map((dc) => [dc, dr] as const));

/** For every tile key (row * width + col), the keys of the tiles one legal step away (`isStepAllowed`). */
const stepTable = perTerrain((grid): readonly (readonly number[])[] =>
  grid.tiles.flatMap((line, row) =>
    line.map((_, col) =>
      NEIGHBOURS.map(([dc, dr]) => ({ col: col + dc, row: row + dr }))
        .filter((next) => isStepAllowed({ col, row }, next, grid))
        .map((next) => next.row * grid.width + next.col),
    ),
  ),
);

/**
 * Walking distance in steps from every tile to the nearest objective tile that is not in `blocked`, going around
 * Walls and the blocked tiles (a Move can neither cross nor end on one). A Squad that only counted the Zone as a place to walk to
 * froze at its edge behind Squad mates standing in it (issue 147).
 */
function distancesToObjective(grid: Grid, objective: readonly GridPosition[], blocked: ReadonlySet<number>): Int16Array {
  const { width } = grid;
  const size = width * grid.tiles.length;
  // Indexed by tile key (row * width + col); UNREACHED until the search gets there. The queue holds tile keys.
  const distances = new Int16Array(size).fill(UNREACHED);
  const queue = new Int32Array(size);
  const steps = stepTable(grid);
  let tail = 0;
  for (const { col, row } of objective) {
    const key = row * width + col;
    if (blocked.has(key) || distances[key] !== UNREACHED) continue;
    distances[key] = 0;
    queue[tail++] = key;
  }
  for (let head = 0; head < tail; head++) {
    const key = queue[head]!;
    for (const nextKey of steps[key]!) {
      if (distances[nextKey] !== UNREACHED || blocked.has(nextKey)) continue;
      distances[nextKey] = distances[key]! + 1;
      queue[tail++] = nextKey;
    }
  }
  return distances;
}

type ViewNavigation = { nav: Omit<Navigation, "reverseTies">; blocked: ReadonlySet<number> };

/**
 * The navigations already worked out for a Squad View, by objective (`undefined`: the best zones). The greedy planner
 * runs for many candidate plans of one view, and the search depends on the view and the objective only.
 */
const navigations = new WeakMap<SquadView, Map<readonly GridPosition[] | undefined, ViewNavigation>>();

/** The navigation of a Squad View, and the tiles no Move should end on: enemies and Squad mates that stand on the objective. */
export function buildNavigation(view: SquadView, objective?: readonly GridPosition[], reverseTies = false): { nav: Navigation; blocked: ReadonlySet<number> } {
  const byObjective = navigations.get(view) ?? new Map<readonly GridPosition[] | undefined, ViewNavigation>();
  navigations.set(view, byObjective);
  const known = byObjective.get(objective) ?? navigationOf(view, objective ?? objectiveTiles(view));
  byObjective.set(objective, known);
  return { nav: { ...known.nav, reverseTies }, blocked: known.blocked };
}

function navigationOf(view: SquadView, objective: readonly GridPosition[]): ViewNavigation {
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
  const distances = distancesToObjective(grid, objective, blocked);
  const distanceTo = (tile: GridPosition) => {
    const distance = distances[key(tile)] ?? UNREACHED;
    return distance === UNREACHED ? Infinity : distance;
  };
  return { nav: { grid, distanceTo, key, isObjective }, blocked };
}

/**
 * The Move 3 destinations in the order they are tried. The map is mirrored between the Squads, so the Right Squad
 * tries them in the mirrored order (rows from the top, columns from the right): with the same order for both, the tie
 * between equally good destinations always went to the one with the lowest column, which is a longer advance for the
 * Right Squad and made it win nearly every match (issue 87).
 */
export const destinationsInOrder = (from: GridPosition, squad: SquadId, { grid, reverseTies }: Navigation): readonly GridPosition[] =>
  (squad === SquadId.Left) !== reverseTies
    ? moveDestinations(from, grid)
    : [...moveDestinations(from, grid)].sort((a, b) => a.row - b.row || b.col - a.col);
