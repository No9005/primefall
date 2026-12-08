// Movement on the Grid (ADR 0013, ADR 0020): where a Move may be planned to, the path it takes, and where walks end when
// several Heroes move in one Tick.

import { MOVE_DISTANCE } from "./numbers";
import { blocksSteps, type Grid, type GridPosition, isStepAllowed, NOTSTROM_MAP, samePosition, stepTowards, tileAt } from "./notstrom-map";

/** Tiles a Slowed Hero's Move covers: half of the distance, rounded down (a Move 3 becomes a Move 1). */
export const slowedDistance = (distance: number): number => Math.floor(distance / 2);

export function chebyshevDistance(a: GridPosition, b: GridPosition): number {
  return Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
}

/** Tiles a Move 3 from `from` may be planned to: 1 to 3 tiles away, inside the Grid, not a Wall. */
export function moveDestinations(from: GridPosition, grid: Grid = NOTSTROM_MAP, distance = MOVE_DISTANCE): GridPosition[] {
  const found: GridPosition[] = [];
  for (let row = from.row - distance; row <= from.row + distance; row++) {
    for (let col = from.col - distance; col <= from.col + distance; col++) {
      const kind = tileAt(grid, { col, row });
      if (kind !== undefined && !blocksSteps(grid, { col, row }) && chebyshevDistance(from, { col, row }) > 0) {
        found.push({ col, row });
      }
    }
  }
  return found;
}

/** Where a Move 3 towards `destination` really ends: it stops before a Wall or Wall corner (ADR 0020). */
export function moveEnd(from: GridPosition, destination: GridPosition, grid: Grid = NOTSTROM_MAP): GridPosition {
  return movePath(from, destination, grid).at(-1) ?? from;
}

/** The tiles a Move 3 towards `destination` stands on after each step, without other Heroes in the way. */
export function movePath(from: GridPosition, destination: GridPosition, grid: Grid = NOTSTROM_MAP): GridPosition[] {
  const path: GridPosition[] = [];
  let position = from;
  for (let step = 0; step < MOVE_DISTANCE; step++) {
    const next = stepTowards(position, destination);
    if (!isStepAllowed(position, next, grid) || samePosition(next, position)) break;
    position = next;
    path.push(position);
  }
  return path;
}

/** The Move 3 destinations the Hero reaches completely: `moveDestinations` minus tiles behind a Wall or Wall corner. */
export const reachableMoveDestinations = (from: GridPosition, grid: Grid = NOTSTROM_MAP): GridPosition[] =>
  moveDestinations(from, grid).filter((destination) => {
    const end = moveEnd(from, destination, grid);
    return samePosition(end, destination);
  });

export interface WalkRequest {
  heroId: string;
  destination: GridPosition;
  /** Tiles the Move covers at most. */
  distance: number;
}

export interface WalkOutcome {
  heroId: string;
  /** The tiles the Hero stood on after each step, starting with its own tile; the last one is where it stops. */
  path: GridPosition[];
  /** The Hero stops before its destination: a Wall or a Wall corner is in the way, or a step failed because of another Hero. */
  blocked: boolean;
  /** For a Move stopped by Heroes: the Hero that was on the tile of the failed step (standing there or stepping onto it too). */
  occupiedBy?: string;
}

/**
 * Decides where Moves end (ADR 0013). `standing` has every Hero. Each walking Hero plans its walk towards the
 * destination (a Wall or Wall corner ends it). Walking Heroes may cross each other's tiles in the middle of the
 * Tick, but a Hero cannot walk through a Hero that stays, and no two Heroes may be on one tile when the movement
 * ends. A walk is cut one step shorter, for all Heroes at once, when it passes a tile where a Hero stays or ends
 * on a tile another Hero ends on; a Hero left without a step stays, which may cut other walks. This is repeated
 * until nothing changes. The result does not depend on the order of the requests or on the Squad of a Hero.
 */
export function resolveWalks(standing: ReadonlyMap<string, GridPosition>, requests: readonly WalkRequest[], grid: Grid = NOTSTROM_MAP): Map<string, WalkOutcome> {
  const planned = plannedWalks(standing, requests, grid);
  const length = new Map([...planned].map(([heroId, { path }]) => [heroId, path.length - 1]));
  const stoppedBy = new Map<string, string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [heroId, { newLength, by }] of walkCuts(standing, planned, length)) {
      length.set(heroId, newLength);
      stoppedBy.set(heroId, by);
      changed = true;
    }
  }
  return new Map(
    requests.map(({ heroId }) => {
      const { path, wallBlocked } = planned.get(heroId)!;
      const outcome: WalkOutcome = { heroId, path: path.slice(0, length.get(heroId)! + 1), blocked: wallBlocked || stoppedBy.has(heroId) };
      if (stoppedBy.has(heroId)) outcome.occupiedBy = stoppedBy.get(heroId)!;
      return [heroId, outcome];
    }),
  );
}

interface PlannedWalk {
  path: GridPosition[];
  wallBlocked: boolean;
}

/** Each walking Hero's walk towards its destination, as far as the distance and the Walls allow, ignoring other Heroes. */
function plannedWalks(standing: ReadonlyMap<string, GridPosition>, requests: readonly WalkRequest[], grid: Grid): Map<string, PlannedWalk> {
  const planned = new Map<string, PlannedWalk>();
  for (const { heroId, destination, distance } of requests) {
    const path = [{ ...standing.get(heroId)! }];
    let wallBlocked = false;
    for (let step = 0; step < distance && !samePosition(path.at(-1)!, destination); step++) {
      const next = stepTowards(path.at(-1)!, destination);
      if (!isStepAllowed(path.at(-1)!, next, grid)) {
        wallBlocked = true;
        break;
      }
      path.push(next);
    }
    planned.set(heroId, { path, wallBlocked });
  }
  return planned;
}

/** One round of cutting: the walks that pass a Hero that stays, or end where another Hero ends, and the length they are cut to. */
function walkCuts(
  standing: ReadonlyMap<string, GridPosition>,
  planned: ReadonlyMap<string, PlannedWalk>,
  length: ReadonlyMap<string, number>,
): Map<string, { newLength: number; by: string }> {
  const tileOf = (heroId: string) => planned.get(heroId)?.path[length.get(heroId)!] ?? standing.get(heroId)!;
  const cuts = new Map<string, { newLength: number; by: string }>();
  // Heroes that stay for the whole Tick: not moving, or left without a step.
  const stayers = [...standing.keys()].filter((heroId) => (length.get(heroId) ?? 0) === 0).sort();
  for (const [heroId, { path }] of planned) {
    const steps = length.get(heroId)!;
    if (steps === 0) continue;
    for (let index = 1; index <= steps; index++) {
      const stayer = stayers.find((other) => other !== heroId && samePosition(standing.get(other)!, path[index]!));
      if (stayer !== undefined) {
        cuts.set(heroId, { newLength: index - 1, by: stayer });
        break;
      }
    }
    if (cuts.has(heroId)) continue;
    const end = tileOf(heroId);
    const sharing = [...standing.keys()].filter((other) => other !== heroId && samePosition(tileOf(other), end)).sort();
    if (sharing.length > 0) cuts.set(heroId, { newLength: steps - 1, by: sharing[0]! });
  }
  return cuts;
}
