import { NOTSTROM_MAP, type Grid, type GridPosition, samePosition } from "game-core";
import { HERO_WORLD_HEIGHT } from "../heroes/hero-style";
import { footOffset, footprintCorners, gridToWorld, pickWallAt, TILE_HEIGHT, TILE_WIDTH, worldToGrid } from "./terrain";

// Pure layout of the isometric board: camera, zoom and pan, and what a tap picks.
// The terrain shapes and the projection are in terrain.ts.

export { gridToWorld, TILE_HEIGHT, TILE_WIDTH };

/** Height of the tallest standing piece, drawn upwards from its tile's bottom vertex; the camera keeps it in view. */
const PROP_HEIGHT = 128;
/** Share of the view left empty on each side of the board. */
const CAMERA_MARGIN = 0.03;

export interface Camera {
  scale: number;
  x: number;
  y: number;
}

/**
 * World rectangle covering every tile footprint of the grid plus the height of tall props.
 * @internal Exported for its test.
 */
export function boardBounds(grid: Grid): { left: number; right: number; top: number; bottom: number } {
  const corners = footprintCorners(grid);
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys) - PROP_HEIGHT, bottom: Math.max(...ys) };
}

/**
 * Scale and offset of the world container so the whole board is shown, as large as fits, centred.
 * @internal Exported for its test.
 */
export function computeCamera(viewWidth: number, viewHeight: number, grid: Grid = NOTSTROM_MAP): Camera {
  const bounds = boardBounds(grid);
  const boardWidth = bounds.right - bounds.left;
  const boardHeight = bounds.bottom - bounds.top;
  const scale = Math.min(viewWidth / boardWidth, viewHeight / boardHeight) * (1 - 2 * CAMERA_MARGIN);
  return {
    scale,
    x: viewWidth / 2 - ((bounds.left + bounds.right) / 2) * scale,
    y: viewHeight / 2 - ((bounds.top + bounds.bottom) / 2) * scale,
  };
}

/**
 * Hero tap tolerance in tile units: a finger within this distance of a targetable Hero's tile centre picks that Hero, even on a neighbouring tile's edge.
 * @internal Exported for its test.
 */
export const HERO_PICK_TOLERANCE = 0.75;

/** Radius of the round clearing in a Wall around a Hero it hides, in world pixels (1.3 tiles). */
export const CLEARING_RADIUS = 1.3 * TILE_WIDTH * 0.5;

/** The label of the token of a Hero that gets a clearing (not a Ghost) is this prefix and the Hero id: the scenery finds the tokens by it. */
export const CLEARING_LABEL = "clearing:";

/** Whether a Hero gets a clearing: every Hero the board draws but a Ghost (an Unknown enemy is not drawn at all). */
export const hasClearing = (hero: { ghost?: boolean }): boolean => !hero.ghost;

/**
 * The middle of a Hero's body in world pixels: the centre of its clearing.
 * @internal Exported for its test.
 */
export function clearingCentre(position: GridPosition): { x: number; y: number } {
  const { x, y } = gridToWorld(position);
  return { x, y: y + footOffset() - HERO_WORLD_HEIGHT / 2 };
}

/**
 * Whether a tap at a world point is in the clearing of a Hero that a Wall in front of it hides, so the Hero is picked before the Wall.
 * A Wall is in front of a Hero when its tile is deeper (larger column plus row) than the Hero's tile.
 */
function inClearing(x: number, y: number, hero: GridPosition, grid: Grid): boolean {
  const centre = clearingCentre(hero);
  if (Math.hypot(x - centre.x, y - centre.y) > CLEARING_RADIUS) return false;
  const wall = pickWallAt(x, y, grid);
  return wall !== undefined && wall.col + wall.row > hero.col + hero.row;
}

/**
 * The tile under a world point, or undefined outside the grid. A Wall stands in front of the tiles behind it,
 * so a point on a drawn Wall (top or side faces) picks the Wall's tile (the nearest one wins), not the floor it hides.
 */
export function pickTileAt(x: number, y: number, grid: Grid = NOTSTROM_MAP): GridPosition | undefined {
  const wall = pickWallAt(x, y, grid);
  if (wall) return wall;
  // A tile is a unit square in grid space, which is exactly its floor polygon on screen.
  const fraction = worldToGrid(x, y);
  const tile = { col: Math.round(fraction.col) + 0, row: Math.round(fraction.row) + 0 }; // + 0 turns -0 into 0
  const inside = tile.col >= 0 && tile.row >= 0 && tile.col < grid.width && tile.row < grid.height;
  return inside ? tile : undefined;
}

/** Inverse of a camera: a point in view pixels to world pixels. Without a camera, the fitted one. */
export function viewToWorld(viewX: number, viewY: number, viewWidth: number, viewHeight: number, ...optional: [grid?: Grid, camera?: Camera]) {
  const [grid = NOTSTROM_MAP, camera = computeCamera(viewWidth, viewHeight, grid)] = optional;
  return { x: (viewX - camera.x) / camera.scale, y: (viewY - camera.y) / camera.scale };
}

// Zoom and pan: a small pure model on top of the fitted camera; the Pixi code only applies it.

/**
 * Largest zoom, as a multiple of the fitted scale.
 * @internal Exported for its test.
 */
export const MAX_ZOOM = 3;
/**
 * Zoom of the Hero view, as a multiple of the fitted scale.
 * @internal Exported for its test.
 */
export const HERO_ZOOM = 2.5;

/** The start framing zooms in on the own Squad: this multiple of the fitted scale ... */
const SQUAD_ZOOM = 1.6;
/** ... but never so far out that a Hero is lower than this on screen (CSS pixels). */
const MIN_HERO_SCREEN_HEIGHT = 40;

export interface CameraView {
  width: number;
  height: number;
  grid?: Grid;
  /** Pixel art: the zoom rests on whole-number steps of the art (`PIXEL_ZOOMS`), so a pixel stays a whole number of screen pixels. */
  pixel?: boolean;
}

/**
 * The zoom steps of the Pixel art style, as multiples of the art (at 1x a pixel of the tileset is one CSS pixel).
 * @internal Exported for its test.
 */
export const PIXEL_ZOOMS = [0.5, 1, 2, 3, 4, 5, 6] as const;
/** The camera scale of 1x in Pixel art: a tile of the tileset is 32 px wide, a world tile 128 px. */
export const PIXEL_WORLD_SCALE = 32 / TILE_WIDTH;
/**
 * How many steps the player can zoom in past the start framing (1x, or the fitted step when that is larger).
 * @internal Exported for its test.
 */
export const PIXEL_STEPS_IN = 3;
/** The whole board is never fitted larger than this step (a large view keeps the 2x it had); the steps above are for zooming in. */
const PIXEL_FIT_MAX_ZOOM = 2;
/** The zoom of the Hero view in Pixel art, as a multiple of the art. */
const PIXEL_HERO_ZOOM = 2;

/** The largest zoom (as a camera scale): `PIXEL_STEPS_IN` steps above 1x, or above the fitted step when the board fits larger than that. */
export function pixelMaxScale(fittedScale: number): number {
  const base = Math.max(pixelStepScale(fittedScale), PIXEL_WORLD_SCALE);
  const index = PIXEL_ZOOMS.findIndex((zoom) => zoom * PIXEL_WORLD_SCALE >= base * 0.9999);
  return PIXEL_ZOOMS[Math.min(PIXEL_ZOOMS.length - 1, index + PIXEL_STEPS_IN)]! * PIXEL_WORLD_SCALE;
}

/** The step `direction` (+1 in, -1 out) from the step that `scale` rests on; the first or last step when there is none further. */
export function pixelStepBy(scale: number, direction: 1 | -1): number {
  const current = PIXEL_ZOOMS.findIndex((zoom) => zoom * PIXEL_WORLD_SCALE >= pixelStepScale(scale) * 0.9999);
  return PIXEL_ZOOMS[Math.min(PIXEL_ZOOMS.length - 1, Math.max(0, current + direction))]! * PIXEL_WORLD_SCALE;
}

/** The step nearest to `scale` on a logarithmic scale (a zoom in or out by the same ratio is the same distance). */
export function nearestPixelStepScale(scale: number): number {
  const zoom = scale / PIXEL_WORLD_SCALE;
  const nearest = PIXEL_ZOOMS.reduce((best, step) => (Math.abs(Math.log(step / zoom)) < Math.abs(Math.log(best / zoom)) ? step : best));
  return nearest * PIXEL_WORLD_SCALE;
}

/**
 * The largest zoom step (as a camera scale) that is not above `scale`; the smallest step when `scale` is below all of them.
 * @internal Exported for its test.
 */
export function pixelStepScale(scale: number): number {
  const step = [...PIXEL_ZOOMS].reverse().find((zoom) => zoom * PIXEL_WORLD_SCALE <= scale * 1.0001) ?? PIXEL_ZOOMS[0];
  return step * PIXEL_WORLD_SCALE;
}

export function fitCamera(view: CameraView): Camera {
  const fitted = computeCamera(view.width, view.height, view.grid);
  if (!view.pixel) return fitted;
  // The whole board at a whole-number zoom: the largest step that fits (0.5x at least), centred.
  const scale = Math.min(pixelStepScale(fitted.scale), PIXEL_FIT_MAX_ZOOM * PIXEL_WORLD_SCALE);
  const offset = { x: (fitted.x - view.width / 2) / fitted.scale, y: (fitted.y - view.height / 2) / fitted.scale };
  return { scale, x: view.width / 2 + offset.x * scale, y: view.height / 2 + offset.y * scale };
}

/** True when the camera is zoomed in past the fitted view (so the board can be panned). */
export function isZoomed(camera: Camera, view: CameraView): boolean {
  return camera.scale > fitCamera(view).scale * 1.001;
}

/**
 * Keeps the scale within fitted..MAX_ZOOM times fitted and the view within the board plus its margin (centred when the board is smaller than the view).
 * @internal Exported for its test.
 */
export function clampCamera(camera: Camera, view: CameraView): Camera {
  return clampCameraIn(camera, view, { left: 0, top: 0, right: view.width, bottom: view.height });
}

/** Like clampCamera, but the board only has to cover `area` (a part of the view) instead of the whole view. */
function clampCameraIn(camera: Camera, view: CameraView, area: Rect): Camera {
  const { grid = NOTSTROM_MAP } = view;
  const fitted = fitCamera(view);
  const clamped = Math.min(Math.max(camera.scale, fitted.scale), view.pixel ? pixelMaxScale(fitted.scale) : fitted.scale * MAX_ZOOM);
  const scale = view.pixel ? Math.max(pixelStepScale(clamped), fitted.scale) : clamped;
  const bounds = boardBounds(grid);
  const marginX = (bounds.right - bounds.left) * CAMERA_MARGIN;
  const marginY = (bounds.bottom - bounds.top) * CAMERA_MARGIN;
  return {
    scale,
    x: clampAxis(camera.x, scale, { near: area.left, far: area.right, low: bounds.left, high: bounds.right, margin: marginX }),
    y: clampAxis(camera.y, scale, { near: area.top, far: area.bottom, low: bounds.top, high: bounds.bottom, margin: marginY }),
  };
}

/** One axis of the clamp: `near`/`far` are the area's edges, `low`/`high` the board's, all in the same unit as the offset. */
interface AxisSpan {
  near: number;
  far: number;
  low: number;
  high: number;
  margin: number;
}

function clampAxis(offset: number, scale: number, { near, far, low, high, margin }: AxisSpan): number {
  const min = far - (high + margin) * scale; // the area's far edge at the board's far edge plus margin
  const max = near - (low - margin) * scale; // the area's near edge at the board's near edge minus margin
  return min > max ? (min + max) / 2 : Math.min(Math.max(offset, min), max);
}

/** Sets the scale (clamped) so that the world point under the view point stays under it. */
export function zoomAt(camera: Camera, scale: number, viewX: number, viewY: number, view: CameraView): Camera {
  const worldX = (viewX - camera.x) / camera.scale;
  const worldY = (viewY - camera.y) / camera.scale;
  const clamped = clampCamera({ scale, x: camera.x, y: camera.y }, view).scale;
  return clampCamera({ scale: clamped, x: viewX - worldX * clamped, y: viewY - worldY * clamped }, view);
}

/** Moves the board by a view-pixel delta; does nothing at the fitted scale, where the whole board is visible. */
export function panBy(camera: Camera, dx: number, dy: number, view: CameraView): Camera {
  if (!isZoomed(camera, view)) return camera;
  return clampCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }, view);
}

/** The Hero view: HERO_ZOOM times the fitted scale with the world point in the middle of the view (as far as the board allows). */
export function zoomOnPoint(world: { x: number; y: number }, view: CameraView): Camera {
  const fitted = fitCamera(view).scale;
  const scale = view.pixel ? Math.min(pixelMaxScale(fitted), Math.max(PIXEL_HERO_ZOOM * PIXEL_WORLD_SCALE, pixelStepBy(fitted, 1))) : fitted * HERO_ZOOM;
  return clampCamera({ scale, x: view.width / 2 - world.x * scale, y: view.height / 2 - world.y * scale }, view);
}

/**
 * The camera for placing a Move (or another pick of a tile): the Hero and its highlighted tiles, with a margin of one tile,
 * as large as fits into `free` (the part of the view no HUD element covers; the whole view when missing) and within the
 * zoom limits, centred in it. At the border of the board the board edge, not the view edge, ends the camera, so the
 * tiles stay inside `free`.
 */
export function frameMoveCamera(hero: GridPosition, highlights: readonly GridPosition[], view: CameraView, free?: Rect): Camera {
  const area = free ?? { left: 0, top: 0, right: view.width, bottom: view.height };
  const points = [hero, ...highlights].map((tile) => gridToWorld(tile));
  const left = Math.min(...points.map((p) => p.x)) - TILE_WIDTH / 2 - TILE_WIDTH;
  const right = Math.max(...points.map((p) => p.x)) + TILE_WIDTH / 2 + TILE_WIDTH;
  const top = Math.min(...points.map((p) => p.y)) - TILE_HEIGHT / 2 - TILE_HEIGHT;
  const bottom = Math.max(...points.map((p) => p.y)) + TILE_HEIGHT / 2 + TILE_HEIGHT;
  // Limit the scale first, so the offset below centres the box at the scale that is really used.
  const wanted = Math.min((area.right - area.left) / (right - left), (area.bottom - area.top) / (bottom - top));
  const scale = clampCamera({ ...fitCamera(view), scale: wanted }, view).scale;
  const centreX = (left + right) / 2;
  const centreY = (top + bottom) / 2;
  const x = (area.left + area.right) / 2 - centreX * scale;
  const y = (area.top + area.bottom) / 2 - centreY * scale;
  return clampCameraIn({ scale, x, y }, view, area);
}

/**
 * The start framing: zoomed in on the own Squad so the Heroes are readable, with the midpoint between the Squad and
 * the Prime Zone in the middle of `free`. Then it shifts the least that keeps every Hero tile (and, if both fit, the
 * Zone tile) inside `free` with a tile of margin; the Heroes win over the Zone. It uses only the positions passed in,
 * never an enemy's, so Fog of War stays intact.
 */
export function frameSquadCamera(heroes: readonly GridPosition[], zone: GridPosition, view: CameraView, free: Rect): Camera {
  if (heroes.length === 0) return fitCamera(view);
  const fitted = fitCamera(view);
  // Pixel art starts at 1x; otherwise the Heroes are zoomed to a readable size.
  const scale = view.pixel
    ? Math.max(fitted.scale, PIXEL_WORLD_SCALE)
    : Math.min(Math.max(fitted.scale * SQUAD_ZOOM, MIN_HERO_SCREEN_HEIGHT / HERO_WORLD_HEIGHT), fitted.scale * MAX_ZOOM);
  const world = (tile: GridPosition) => gridToWorld(tile);
  const squadPoints = heroes.map(world);
  const squad = { x: average(squadPoints.map((p) => p.x)), y: average(squadPoints.map((p) => p.y)) };
  const zonePoint = world(zone);
  const middle = { x: (squad.x + zonePoint.x) / 2, y: (squad.y + zonePoint.y) / 2 };
  const centre = { x: (free.left + free.right) / 2, y: (free.top + free.bottom) / 2 };
  const offset = { x: centre.x - middle.x * scale, y: centre.y - middle.y * scale };

  // Screen box of the tiles that must stay in view, with a tile of margin around the tile shapes.
  const margin = TILE_WIDTH * scale;
  const boxOf = (points: readonly { x: number; y: number }[]) => ({
    left: Math.min(...points.map((p) => p.x)) * scale - (TILE_WIDTH * scale) / 2 - margin,
    right: Math.max(...points.map((p) => p.x)) * scale + (TILE_WIDTH * scale) / 2 + margin,
    top: Math.min(...points.map((p) => p.y)) * scale - (TILE_HEIGHT * scale) / 2 - margin,
    bottom: Math.max(...points.map((p) => p.y)) * scale + (TILE_HEIGHT * scale) / 2 + margin,
  });
  const fits = (box: Rect) => box.right - box.left <= free.right - free.left && box.bottom - box.top <= free.bottom - free.top;
  const withZone = boxOf([...squadPoints, zonePoint]);
  const keep = fits(withZone) ? withZone : boxOf(squadPoints);
  const shift = (low: number, high: number, areaLow: number, areaHigh: number, at: number) => {
    if (high - low > areaHigh - areaLow) return (areaLow + areaHigh) / 2 - (low + high) / 2;
    return Math.min(Math.max(at + low, areaLow), areaHigh - (high - low)) - (at + low);
  };
  return clampCamera(
    {
      scale,
      x: offset.x + shift(keep.left, keep.right, free.left, free.right, offset.x),
      y: offset.y + shift(keep.top, keep.bottom, free.top, free.bottom, offset.y),
    },
    view,
  );
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Automatic framing of an armed Move: remembers the view to return to, and stops once the player moves the camera by hand. */
export interface MoveFraming {
  restore: Camera;
  automatic: boolean;
}

export function beginMoveFraming(camera: Camera): MoveFraming {
  return { restore: camera, automatic: true };
}

export function takeOverFraming(framing: MoveFraming | undefined): MoveFraming | undefined {
  return framing && { ...framing, automatic: false };
}

/** The camera after the Move is placed or cancelled: the previous view, unless the player has moved the camera since. */
export function endMoveFraming(framing: MoveFraming, current: Camera): Camera {
  return framing.automatic ? framing.restore : current;
}

/** A point on screen, in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/** A rectangle on screen, in CSS pixels. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type TapTarget = { kind: "hero"; id: string } | { kind: "tile"; tile: GridPosition } | { kind: "none" };

/** What the board has under a point: the Hero or highlighted tile the tap picking finds, and the tile below it. */
export interface BoardPick {
  target: TapTarget;
  ground: GridPosition | undefined;
}

/** What the board has under a viewport point. */
export type BoardPicker = (point: Point) => BoardPick;

export interface TapCandidates {
  /** Heroes drawn on the board (own, allied and visible enemies). */
  heroes: readonly { id: string; position: GridPosition; ghost?: boolean }[];
  /** Heroes that are valid targets right now. */
  targetableIds: readonly string[];
  /** Tiles that are valid targets right now. */
  highlights: readonly GridPosition[];
}

/** Smallest finger area, as a radius in CSS pixels on screen, whatever the zoom: Heroes and highlighted tiles count as hit within it. */
const MIN_TOUCH_RADIUS = 22;

/** Distance from a point to a convex polygon (0 inside). */
function distanceToPolygon(point: { x: number; y: number }, corners: readonly { x: number; y: number }[]): number {
  let inside = true;
  let nearest = Infinity;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const along = Math.min(Math.max(((point.x - a.x) * ex + (point.y - a.y) * ey) / (ex * ex + ey * ey), 0), 1);
    nearest = Math.min(nearest, Math.hypot(point.x - (a.x + along * ex), point.y - (a.y + along * ey)));
    if (ex * (point.y - a.y) - ey * (point.x - a.x) < 0) inside = false;
  });
  return inside ? 0 : nearest;
}

/**
 * What a tap at a world point selects: a valid target Hero within tolerance first, then a valid tile, then any Hero on the picked tile,
 * and last the nearest valid tile within the minimum touch radius. `scale` is the camera scale, which turns that radius into world pixels.
 */
export function resolveTap(
  x: number,
  y: number,
  { heroes, targetableIds, highlights }: TapCandidates,
  ...optional: [grid?: Grid, scale?: number]
): TapTarget {
  const [grid = NOTSTROM_MAP, scale = 1] = optional;
  const point = worldToGrid(x, y);
  const touchRadius = MIN_TOUCH_RADIUS / scale;
  let nearest: { id: string; distance: number } | undefined;
  for (const hero of heroes) {
    if (!targetableIds.includes(hero.id)) continue;
    const gridDistance = Math.hypot(point.col - hero.position.col, point.row - hero.position.row);
    const centre = gridToWorld(hero.position);
    const pixelDistance = Math.hypot(x - centre.x, y - centre.y);
    if (gridDistance > HERO_PICK_TOLERANCE && pixelDistance > touchRadius) continue;
    // Rank by the distance in world pixels, which is what the finger sees.
    if (!nearest || pixelDistance < nearest.distance) nearest = { id: hero.id, distance: pixelDistance };
  }
  if (nearest) return { kind: "hero", id: nearest.id };
  // A highlighted tile is a valid target, so its floor diamond wins over a Wall sprite whose rectangle also covers the point.
  const floor = { col: Math.round(point.col) + 0, row: Math.round(point.row) + 0 };
  if (highlights.some((h) => samePosition(h, floor))) return { kind: "tile", tile: floor };
  const cleared = heroes.find((hero) => hasClearing(hero) && inClearing(x, y, hero.position, grid));
  if (cleared) return { kind: "hero", id: cleared.id };
  const tile = pickTileAt(x, y, grid);
  if (tile) {
    if (highlights.some((h) => samePosition(h, tile))) return { kind: "tile", tile };
    const hero = heroes.find((h) => samePosition(h.position, tile));
    if (hero) return { kind: "hero", id: hero.id };
  }
  return nearestHighlight(x, y, highlights, touchRadius);
}

/** The highlighted tile whose floor is nearest to the point, if within the radius (world pixels). */
function nearestHighlight(x: number, y: number, highlights: readonly GridPosition[], radius: number): TapTarget {
  let best: { tile: GridPosition; distance: number } | undefined;
  for (const tile of highlights) {
    const corners = [
      { col: tile.col - 0.5, row: tile.row - 0.5 },
      { col: tile.col + 0.5, row: tile.row - 0.5 },
      { col: tile.col + 0.5, row: tile.row + 0.5 },
      { col: tile.col - 0.5, row: tile.row + 0.5 },
    ].map((corner) => gridToWorld(corner));
    // The inside test needs one winding of the corners.
    const distance = Math.min(distanceToPolygon({ x, y }, corners), distanceToPolygon({ x, y }, [...corners].reverse()));
    if (distance <= radius && (!best || distance < best.distance)) best = { tile, distance };
  }
  return best ? { kind: "tile", tile: best.tile } : { kind: "none" };
}
