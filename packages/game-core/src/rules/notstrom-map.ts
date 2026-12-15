// Notstrom Map data (ADR 0016) and the Grid model shared by rules and rendering.

import { COVER_IGNORED_RANGE } from "./numbers";

/** String-valued so Match State stays readable when serialized; always compare against the members. */
export enum TileKind {
  Floor = "floor",
  Wall = "wall",
  FullCover = "fullCover",
  HalfCover = "halfCover",
  PrimeZone = "primeZone",
  Outpost = "outpost",
  OverwatchNest = "overwatchNest",
  DropPoint = "dropPoint",
}

export interface GridPosition {
  col: number;
  row: number;
}

/** Whether two grid positions name the same tile. */
export const samePosition = (a: GridPosition, b: GridPosition): boolean => a.col === b.col && a.row === b.row;

/** A string key of a grid position, for sets and maps of tiles: `"col,row"`. */
export const positionKey = ({ col, row }: GridPosition): string => `${col},${row}`;

/** The maps a match can be played on. Every map has a name of its own (`GLOSSARY.md`). */
export enum MapId {
  Notstrom = "notstrom",
  Polarnacht = "polarnacht",
}

export interface Grid {
  /** The map this Grid was made from, so that Cover that is destroyed or placed can be put back as the map has it. Absent: the Notstrom Map (saves from before the map choice, test Grids). */
  map?: MapId;
  width: number;
  height: number;
  /** Indexed as `tiles[row][col]`. */
  tiles: readonly (readonly TileKind[])[];
  /**
   * Half Cover left by Exhausted Heroes, kept apart from `tiles` so a Prime Zone tile stays a Prime Zone tile.
   * Absent when there is none.
   */
  wrecks?: readonly GridPosition[];
  /**
   * The Prime Zone is closed behind its laser walls (the classic mode before Round 4): no step goes into it. It does not block
   * Line of Sight. Absent when the zone is open.
   */
  zoneClosed?: boolean;
}

// Raw characters only exist here, at the parsing boundary.
const LEGEND: Record<string, TileKind> = {
  ".": TileKind.Floor,
  "#": TileKind.Wall,
  F: TileKind.FullCover,
  H: TileKind.HalfCover,
  P: TileKind.PrimeZone,
  O: TileKind.OverwatchNest,
  X: TileKind.Outpost,
  S: TileKind.DropPoint,
};

/** Parses an ASCII layout (one string per row) into a Grid and rejects ragged or unknown rows. */
export function parseGrid(rows: readonly string[], map?: MapId): Grid {
  const width = rows[0]?.length ?? 0;
  const tiles = rows.map((line, row) => {
    if (line.length !== width) throw new Error(`Row ${row} has width ${line.length}, expected ${width}`);
    return [...line].map((char, col): TileKind => {
      const kind = LEGEND[char];
      if (!kind) throw new Error(`Unknown tile '${char}' at column ${col}, row ${row}`);
      return kind;
    });
  });
  return { ...(map && { map }), width, height: rows.length, tiles };
}

export function tileAt(grid: Grid, { col, row }: GridPosition): TileKind | undefined {
  return grid.tiles[row]?.[col];
}

export function findTiles(grid: Grid, kind: TileKind): GridPosition[] {
  const found: GridPosition[] = [];
  grid.tiles.forEach((line, row) => line.forEach((tile, col) => tile === kind && found.push({ col, row })));
  return found;
}

/** How a tile protects a Hero standing on it against attackers at Range 2 or more (ADR 0020). */
export enum CoverKind {
  None = "none",
  Half = "half",
  Full = "full",
}

/** The Overwatch Nest is a Full Cover tile (ADR 0016). */
export function coverAt(grid: Grid, position: GridPosition): CoverKind {
  const tileCover = tileCoverAt(grid, position);
  return tileCover === CoverKind.None && isWreck(grid, position) ? CoverKind.Half : tileCover;
}

/** The Cover of the tile itself, without wrecks. */
function tileCoverAt(grid: Grid, position: GridPosition): CoverKind {
  switch (tileAt(grid, position)) {
    case TileKind.FullCover:
    case TileKind.OverwatchNest:
      return CoverKind.Full;
    case TileKind.HalfCover:
      return CoverKind.Half;
    default:
      return CoverKind.None;
  }
}

/** Whether an Exhausted Hero left Half Cover on the tile (and it has not been destroyed). */
export const isWreck = (grid: Grid, position: GridPosition): boolean =>
  grid.wrecks?.some((wreck) => samePosition(wreck, position)) ?? false;

/** A copy of the Grid with Half Cover left on `position` by an Exhausted Hero; better Cover on the tile stays. */
export function withWreck(grid: Grid, position: GridPosition): Grid {
  return isWreck(grid, position) ? grid : { ...grid, wrecks: [...(grid.wrecks ?? []), { ...position }] };
}

/** A copy of the Grid with the tile at `position` set to `kind`. */
export function withTile(grid: Grid, position: GridPosition, kind: TileKind): Grid {
  const tiles = grid.tiles.map((line, row) =>
    row === position.row ? line.map((current, col) => (col === position.col ? kind : current)) : line,
  );
  return { ...grid, tiles };
}

/**
 * A copy of the Grid with the Cover on `position` destroyed: the tile becomes open floor, so it can still be
 * occupied but no longer protects or blocks Line of Sight. Tiles without Cover stay as they are.
 */
export function destroyCover(grid: Grid, position: GridPosition): Grid {
  if (coverAt(grid, position) === CoverKind.None) return grid;
  const wrecks = grid.wrecks?.filter((wreck) => wreck.col !== position.col || wreck.row !== position.row);
  const cleared: Grid = wrecks ? { ...grid, wrecks } : grid;
  // A wreck on a Prime Zone (or any tile without Cover of its own) only loses the wreck; the tile keeps its kind.
  if (tileCoverAt(cleared, position) === CoverKind.None) return cleared;
  // Placed Cover gives the tile back as the map has it (for example the Prime Zone); map Cover becomes open floor.
  const original = gridOf(grid.map);
  const base = tileAt(original, position);
  const restored = base !== undefined && tileCoverAt(original, position) === CoverKind.None ? base : TileKind.Floor;
  return withTile(cleared, position, restored);
}

/** Whether no step goes onto the tile: a Wall, or a Prime Zone tile while the zone is closed. */
export function blocksSteps(grid: Grid, position: GridPosition): boolean {
  const kind = tileAt(grid, position);
  return kind === TileKind.Wall || (grid.zoneClosed === true && kind === TileKind.PrimeZone);
}

/**
 * Memoises `build` per terrain: the tiles of a Grid and whether its Prime Zone is closed, the only things a step depends
 * on (wrecks never block one). A Grid keeps its tiles array until Cover changes, so tables built from it stay valid.
 */
export function perTerrain<T>(build: (grid: Grid) => T): (grid: Grid) => T {
  const cache = new WeakMap<Grid["tiles"], { open?: T; closed?: T }>();
  return (grid) => {
    const entry = cache.get(grid.tiles) ?? {};
    cache.set(grid.tiles, entry);
    return grid.zoneClosed ? (entry.closed ??= build(grid)) : (entry.open ??= build(grid));
  };
}

/** A copy of the Grid with the Prime Zone closed or open. */
export const withZoneClosed = (grid: Grid, closed: boolean): Grid =>
  (grid.zoneClosed ?? false) === closed ? grid : { ...grid, zoneClosed: closed };

/** A step is legal into the Grid, not into a Wall or a closed Prime Zone, and a diagonal step may not cut such a corner. */
export function isStepAllowed(from: GridPosition, to: GridPosition, grid: Grid): boolean {
  const wall = (position: GridPosition) => blocksSteps(grid, position);
  if (tileAt(grid, to) === undefined || wall(to)) return false;
  const diagonal = from.col !== to.col && from.row !== to.row;
  return !(diagonal && (wall({ col: to.col, row: from.row }) || wall({ col: from.col, row: to.row })));
}

/** The tile one step from `from` straight towards `destination` (diagonal when both axes differ). */
export function stepTowards(from: GridPosition, destination: GridPosition): GridPosition {
  return {
    col: from.col + Math.sign(destination.col - from.col),
    row: from.row + Math.sign(destination.row - from.row),
  };
}

/** The Cover tiles of the original map that are no longer Cover in `grid`. */
export function destroyedCoverTiles(grid: Grid): GridPosition[] {
  const destroyed: GridPosition[] = [];
  const original = gridOf(grid.map);
  original.tiles.forEach((line, row) =>
    line.forEach((_, col) => {
      const tile = { col, row };
      if (coverAt(original, tile) !== CoverKind.None && coverAt(grid, tile) === CoverKind.None) destroyed.push(tile);
    }),
  );
  return destroyed;
}

/** The Cover that protects `target` from an attacker standing at `attacker`; none at Range 1. */
export function coverAgainst(grid: Grid, attacker: GridPosition, target: GridPosition): CoverKind {
  const range = Math.max(Math.abs(attacker.col - target.col), Math.abs(attacker.row - target.row));
  return range <= COVER_IGNORED_RANGE ? CoverKind.None : coverAt(grid, target);
}

/**
 * Line of Sight between two tiles: the straight line between their centres must not cross a Wall or a
 * Full Cover tile between them (the end tiles never block). Half Cover and Heroes never block it.
 * The line is traced from the same end for both directions, so it is symmetric.
 */
export function hasLineOfSight(grid: Grid, a: GridPosition, b: GridPosition, ignoreCover = false): boolean {
  return sightBlockers(grid, a, b, ignoreCover).length === 0;
}

/** The tiles between `a` and `b` that block Line of Sight. */
function sightBlockers(grid: Grid, a: GridPosition, b: GridPosition, ignoreCover = false): GridPosition[] {
  const [from, to] = a.col < b.col || (a.col === b.col && a.row <= b.row) ? [a, b] : [b, a];
  const steps = Math.max(Math.abs(to.col - from.col), Math.abs(to.row - from.row));
  const blockers: GridPosition[] = [];
  for (let i = 1; i < steps; i++) {
    const col = Math.round(from.col + ((to.col - from.col) * i) / steps);
    const row = Math.round(from.row + ((to.row - from.row) * i) / steps);
    const tile = { col, row };
    if (tileAt(grid, tile) === TileKind.Wall || (!ignoreCover && coverAt(grid, tile) === CoverKind.Full)) blockers.push(tile);
  }
  return blockers;
}

const distanceBetween = (a: GridPosition, b: GridPosition) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));

/** The line of fire from an attacker to a target, as the rules see it. */
export interface ShotLine {
  from: GridPosition;
  to: GridPosition;
  inRange: boolean;
  lineOfSight: boolean;
  /** The Cover that protects the target from this attacker (on the target's own tile); none at Range 1. */
  cover: CoverKind;
  /** The blocking tile nearest to the attacker when Line of Sight is missing. */
  blockedAt?: GridPosition;
  /** The last tile of the line within Range when the target is out of Range. */
  rangeEnd?: GridPosition;
  /** The attack can hit: in Range, in Line of Sight and not against Full Cover. */
  canHit: boolean;
}

/** The straight line of fire from `from` to `to` for an attack of `range`, decided by the functions the Resolution uses; an attack that ignores Cover is not stopped by Full Cover. */
export function shotLine(grid: Grid, from: GridPosition, to: GridPosition, range: number, ignoreCover = false): ShotLine {
  const distance = distanceBetween(from, to);
  const inRange = distance <= range;
  const lineOfSight = hasLineOfSight(grid, from, to, ignoreCover);
  const cover = ignoreCover ? CoverKind.None : coverAgainst(grid, from, to);
  const blockedAt = sightBlockers(grid, from, to, ignoreCover).sort((x, y) => distanceBetween(from, x) - distanceBetween(from, y))[0];
  const line: ShotLine = { from, to, inRange, lineOfSight, cover, canHit: inRange && lineOfSight && cover !== CoverKind.Full };
  if (blockedAt) line.blockedAt = blockedAt;
  if (!inRange) {
    line.rangeEnd = {
      col: Math.round(from.col + ((to.col - from.col) * range) / distance),
      row: Math.round(from.row + ((to.row - from.row) * range) / distance),
    };
  }
  return line;
}

/**
 * The Notstrom Map "Crossroads": 45 by 25 tiles, mirror-symmetric left to right and top to bottom (ADR 0016).
 * Three zones: the Prime Zone (5 by 5) in the middle and two Outposts (3 by 3) on the centre column, top and bottom.
 * On purpose not symmetric: the two slabs beside the Prime Zone are point-symmetric (offset by two rows), and the
 * Overwatch Nests exist only in the top half (the bottom half has Full Cover in their place).
 * `#` Wall, `H` Half Cover, `F` Full Cover, `O` Overwatch Nest, `P` Prime Zone, `X` Outpost, `S` Drop Point, `.` open floor.
 */
export const NOTSTROM_MAP: Grid = parseGrid([
  "#############################################",
  "#.........##.........###.........##.........#",
  "#......HH.##..F......XXX......F..##.HH......#",
  "#................F...XXX...F................#",
  "#................F...XXX...F................#",
  "#.........#####....#######....#####.........#",
  "#.........##.....................##.........#",
  "#.........##.O.................O.##.........#",
  "#...#.....##......H.......H......##.....#...#",
  "#...#.....##.....................##.....#...#",
  "#SS.#...........##..PPPPP...............#.SS#",
  "#SS.....H.......##..PPPPP...........H.....SS#",
  "#SS.............##..PPPPP..##.............SS#",
  "#SS.....H...........PPPPP..##.......H.....SS#",
  "#SS.#...............PPPPP..##...........#.SS#",
  "#...#.....##.....................##.....#...#",
  "#...#.....##......H.......H......##.....#...#",
  "#.........##.F.................F.##.........#",
  "#.........##.....................##.........#",
  "#.........#####....#######....#####.........#",
  "#................F...XXX...F................#",
  "#................F...XXX...F................#",
  "#......HH.##..F......XXX......F..##.HH......#",
  "#.........##.........###.........##.........#",
  "#############################################",
], MapId.Notstrom);

/**
 * The Polarnacht Map: a snow field under a polar night, 45 by 25 tiles and point-symmetric (tile (c, r) equals tile (44 - c, 24 - r)),
 * with the zones of the Notstrom Map and no Overwatch Nests. Cliffs are Walls, the barricades and boulders of the expedition are Cover.
 * Ice (ADR 0031) is not built yet: its tiles are open floor (or Prime Zone) here; where they lie is in `docs/design/ice-field/map-concept.md`.
 */
const POLARNACHT_MAP: Grid = parseGrid([
  "#############################################",
  "#...................#####...................#",
  "#.....##........#....XXX.........F..........#",
  "#.....##....HH..#....XXX..F......F..........#",
  "#...F................XXX..F.................#",
  "#...F...........##########..................#",
  "#.......F.............#....##...............#",
  "#.......F.............#.....................#",
  "#...H........F...HH.................#.......#",
  "#...H........F.............F.......H#.......#",
  "#SS.......#....##...PPPPP...........#.....SS#",
  "#SS.......#....##...PPPPP...##............SS#",
  "#SS.......#....##...PPPPP...##....#.......SS#",
  "#SS............##...PPPPP...##....#.......SS#",
  "#SS.....#...........PPPPP...##....#.......SS#",
  "#.......#H.......F.............F........H...#",
  "#.......#.................HH...F........H...#",
  "#.....................#.............F.......#",
  "#...............##....#.............F.......#",
  "#..................##########...........F...#",
  "#.................F..XXX................F...#",
  "#..........F......F..XXX....#..HH....##.....#",
  "#..........F.........XXX....#........##.....#",
  "#...................#####...................#",
  "#############################################",
], MapId.Polarnacht);

const MAPS: Record<MapId, Grid> = { [MapId.Notstrom]: NOTSTROM_MAP, [MapId.Polarnacht]: POLARNACHT_MAP };

/** The Grid of a map as the map has it, before any Cover was destroyed or placed (`Grid.map` absent: the Notstrom Map). */
export const gridOf = (map: MapId = MapId.Notstrom): Grid => MAPS[map];

/** The three Heroes of a Squad start on the middle rows of a column of five or more tiles. */
function middleThree(column: readonly GridPosition[]): GridPosition[] {
  const sorted = [...column].sort((a, b) => a.row - b.row);
  const first = Math.floor((sorted.length - 3) / 2);
  return sorted.slice(first, first + 3);
}

const isOnSide = (grid: Grid, left: boolean, col: number) => (left ? col < grid.width / 2 : col > grid.width / 2);

/** Where a Squad starts: the middle three rows of the inner column of its Drop Point strip. */
export function dropPointStartTiles(grid: Grid, left: boolean): GridPosition[] {
  const dropPoints = findTiles(grid, TileKind.DropPoint).filter(({ col }) => isOnSide(grid, left, col));
  const cols = dropPoints.map(({ col }) => col);
  const innerCol = left ? Math.max(...cols) : Math.min(...cols);
  return middleThree(dropPoints.filter(({ col }) => col === innerCol));
}

