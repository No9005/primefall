import { type Grid, type GridPosition, TileKind, tileAt, positionKey } from "game-core";
import { Assets, Container, Sprite, Texture } from "pixi.js";
import { CLEARING_LABEL, CLEARING_RADIUS, PIXEL_WORLD_SCALE } from "./board-layout";
import { HERO_WORLD_HEIGHT } from "../heroes/hero-style";
import { gridToWorld } from "./terrain";

// The Notstrom Map of the Pixel art style, built from the tileset "Notstrom" (docs/design/notstrom-map/README.md; the rules of
// which tile goes where are those of tools/assemble.js). Tiles are 32 x 16 px art; the board's world is four times that, so a
// sprite scaled by `PIXEL_SCALE` and put on `gridToWorld` of its tile sits exactly where the art says.
//
// `pixelLayout` is pure (the grid in, sprite names and tiles out). The floor and its decals are baked once into one texture
// together with the light map; walls, Cover, plants and the core stay sprites, because Heroes walk between them and are sorted
// with them by depth. The texture is baked again only when the standing Cover of the map changes.

/**
 * World pixels per art pixel.
 * @internal Exported for its test.
 */
export const PIXEL_SCALE = 1 / PIXEL_WORLD_SCALE;
const FRAME_PREFIX = "deck.";
const ASSET_DIR = `${import.meta.env.BASE_URL}assets/notstrom-map/`;

type LightKind = "core" | "breach" | "lamp" | "cover";

/**
 * What `tileset.json` says that the sheet format cannot.
 * @internal Exported for its test.
 */
export interface Tileset {
  lighting: { ambient: string; lights: Record<LightKind, { color: string; alpha: number; scale: number }> };
  groups: Record<string, string[]>;
  texts: Record<string, { text: string; tiles: number }>;
  sprites: Record<string, { glow?: string }>;
}

/** A frame placed on a tile; `dx` and `dy` move it by art pixels. */
export interface Placed {
  name: string;
  col: number;
  row: number;
  dx?: number;
  dy?: number;
}

export interface Standing extends Placed {
  kind: "wall" | "cover" | "plant" | "text";
  /** The sort order against Heroes (a Hero stands at the depth of its tile plus 0.5). */
  depth: number;
  /** Cover only: the piece is closed at the front (towards the camera) and open at the back, as it stands in the upper half of the map. */
  closedAtFront?: boolean;
}

interface PixelLayout {
  /** The floor and what is painted on it, in drawing order. */
  floors: Placed[];
  /** Everything that stands, in drawing order. */
  standing: Standing[];
  lights: { kind: LightKind; col: number; row: number; dx: number }[];
  /** The tile the core stands on: the middle of the Prime Zone. */
  core?: GridPosition;
}

/** The wall texts of the layout, as in the reference map: `south` runs towards larger columns, `east` towards smaller rows. */
const TEXTS: readonly { face: "south" | "east"; col: number; row: number; id: string }[] = [
  { face: "south", col: 2, row: 0, id: "hangar_06" },
  { face: "south", col: 14, row: 0, id: "deck_c" },
  { face: "south", col: 26, row: 0, id: "cargo_02" },
  { face: "south", col: 36, row: 0, id: "reactor_left" },
  { face: "east", col: 0, row: 8, id: "airlock" },
  { face: "east", col: 0, row: 22, id: "bay_03" },
];

/**
 * A stable number in [0, 1) for a tile and a salt: which variant of a tile is used must not change between draws.
 * @internal Exported for its test.
 */
export function tileHash(col: number, row: number, salt = 0): number {
  let n = (Math.imul(col | 0, 374761393) + Math.imul(row | 0, 668265263) + Math.imul(salt | 0, 1274126177)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

const depthOf = (col: number, row: number) => col + row;
/** How far above the depth of its tile a piece of Cover that is closed at the front stands: over the Hero on the tile (0.5), under the Hero in front of it (1.5). */
const CLOSED_FRONT_DEPTH = 0.75;

/** The tile kind as characters of the reference layout: '#' wall, 'H', 'F', 'P', 'X', 'S', '.', ' ' outside. */
function kindAt(grid: Grid, col: number, row: number): TileKind | undefined {
  return tileAt(grid, { col, row });
}

const isOpen = (kind: TileKind | undefined) => kind !== undefined && kind !== TileKind.Wall;

function components(grid: Grid, kind: TileKind): GridPosition[][] {
  const seen = new Set<string>();
  const found: GridPosition[][] = [];
  grid.tiles.forEach((line, row) =>
    line.forEach((tile, col) => {
      if (tile !== kind || seen.has(positionKey({ col, row }))) return;
      const group: GridPosition[] = [];
      const queue = [{ col, row }];
      seen.add(positionKey({ col, row }));
      for (let next = queue.pop(); next; next = queue.pop()) {
        group.push(next);
        for (const [dCol, dRow] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const near = { col: next.col + dCol, row: next.row + dRow };
          if (kindAt(grid, near.col, near.row) !== kind || seen.has(positionKey(near))) continue;
          seen.add(positionKey(near));
          queue.push(near);
        }
      }
      found.push(group);
    }),
  );
  return found;
}

const middleOf = (tiles: readonly GridPosition[]): GridPosition => {
  const col = tiles.reduce((sum, tile) => sum + tile.col, 0) / tiles.length;
  const row = tiles.reduce((sum, tile) => sum + tile.row, 0) / tiles.length;
  return tiles.reduce((best, tile) => (Math.hypot(tile.col - col, tile.row - row) < Math.hypot(best.col - col, best.row - row) ? tile : best));
};

/**
 * Whether a wall text has a wall block with an open face for each of its tiles.
 * @internal Exported for its test.
 */
export function textFits(grid: Grid, text: (typeof TEXTS)[number], tiles: number): boolean {
  for (let i = 0; i < tiles; i++) {
    const [col, row] = text.face === "south" ? [text.col + i, text.row] : [text.col, text.row - i];
    const [faceCol, faceRow] = text.face === "south" ? [col, row + 1] : [col + 1, row];
    if (kindAt(grid, col, row) !== TileKind.Wall || !isOpen(kindAt(grid, faceCol, faceRow))) return false;
  }
  return true;
}

/** The floor frames of a plain tile: a few grates, some rust, mostly plates, picked by a hash value from 0 to 1. */
const floorGroupFor = (v: number): string => {
  if (v < 0.12) return "floor_grate";
  return v < 0.3 ? "floor_rust" : "floor_plate";
};

/** What the layout steps share: the tileset, a pick of a frame of a group by a hash of the tile, and the kind of a tile. */
interface LayoutTools {
  grid: Grid;
  tileset: Pick<Tileset, "groups" | "texts">;
  pick: (group: string, col: number, row: number, salt: number) => string;
  kind: (col: number, row: number) => TileKind | undefined;
}

/**
 * Which frame goes on which tile, by the rules of `tools/assemble.js`. Nothing is drawn for what the layout has no frame for.
 * @internal Exported for its test.
 */
export function pixelLayout(grid: Grid, tileset: Pick<Tileset, "groups" | "texts">): PixelLayout {
  const tools: LayoutTools = {
    grid,
    tileset,
    pick: (group, col, row, salt) => {
      const names = tileset.groups[group]!;
      return names[Math.floor(tileHash(col, row, salt) * names.length)]!;
    },
    kind: (col, row) => kindAt(grid, col, row),
  };
  const layout: PixelLayout = { floors: [], standing: [], lights: [] };
  addFloors(layout, tools);
  const zoneTiles = components(grid, TileKind.PrimeZone).flat();
  if (zoneTiles.length > 0) addGuideLights(layout, tools, zoneTiles);
  addStandingPieces(layout, tools);
  addWallTexts(layout, tools);
  if (zoneTiles.length > 0) {
    layout.core = middleOf(zoneTiles);
    layout.lights.push({ kind: "core", col: layout.core.col, row: layout.core.row, dx: 0 });
  }
  return layout;
}

/** The floor frames of every open tile: the floor itself, the hazard edge around the Prime Zone and the corners of an Outpost. */
function addFloors(layout: PixelLayout, { grid, pick, kind }: LayoutTools): void {
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      const here = kind(col, row);
      if (here === TileKind.Wall || here === undefined) continue;
      const floor = (name: string) => layout.floors.push({ name, col, row });
      floor(floorFrame(here, { col, row }, pick));
      if (here !== TileKind.PrimeZone) addHazardEdges(floor, kind, col, row);
      if (here === TileKind.Outpost) addOutpostCorners(floor, kind, col, row);
    }
  }
}

function floorFrame(here: TileKind, { col, row }: GridPosition, pick: LayoutTools["pick"]): string {
  if (here === TileKind.PrimeZone) return "prime_floor";
  if (here === TileKind.Outpost) return "outpost_floor";
  if (here === TileKind.DropPoint) return pick("spawn_floor", col, row, 2);
  return pick(floorGroupFor(tileHash(col, row, 3)), col, row, 4);
}

/** The hazard edge on each side of a tile that touches the Prime Zone, and the corner where only the diagonal does. */
function addHazardEdges(floor: (name: string) => unknown, kind: LayoutTools["kind"], col: number, row: number): void {
  const zone = (dCol: number, dRow: number) => kind(col + dCol, row + dRow) === TileKind.PrimeZone;
  const [n, s, w, e] = [zone(0, -1), zone(0, 1), zone(-1, 0), zone(1, 0)];
  const edges = [["hazard_edge_n", n], ["hazard_edge_s", s], ["hazard_edge_w", w], ["hazard_edge_e", e]] as const;
  for (const [name, touches] of edges) if (touches) floor(name);
  const corners = [
    ["hazard_corner_nw", !n && !w, -1, -1],
    ["hazard_corner_ne", !n && !e, 1, -1],
    ["hazard_corner_se", !s && !e, 1, 1],
    ["hazard_corner_sw", !s && !w, -1, 1],
  ] as const;
  for (const [name, open, dCol, dRow] of corners) if (open && zone(dCol, dRow)) floor(name);
}

function addOutpostCorners(floor: (name: string) => unknown, kind: LayoutTools["kind"], col: number, row: number): void {
  const outside = (c: number, r: number) => kind(c, r) !== TileKind.Outpost;
  const [n, s, w, e] = [outside(col, row - 1), outside(col, row + 1), outside(col - 1, row), outside(col + 1, row)];
  if (n && w) floor("outpost_corner_nw");
  if (n && e) floor("outpost_corner_ne");
  if (s && e) floor("outpost_corner_se");
  if (s && w) floor("outpost_corner_sw");
}

/** Guide lights lead from each Drop Point along its middle row to the Prime Zone, over the open floor in between. */
function addGuideLights(layout: PixelLayout, { grid, kind }: LayoutTools, zoneTiles: readonly GridPosition[]): void {
  const zoneMiddle = middleOf(zoneTiles);
  for (const dropPoint of components(grid, TileKind.DropPoint)) {
    const middle = middleOf(dropPoint);
    const towards = zoneMiddle.col > middle.col ? 1 : -1;
    const edge = towards === 1 ? Math.max(...dropPoint.map((tile) => tile.col)) : Math.min(...dropPoint.map((tile) => tile.col));
    for (let col = edge + towards; kind(col, middle.row) !== TileKind.PrimeZone && kind(col, middle.row) !== undefined; col += towards) {
      if (kind(col, middle.row) === TileKind.Floor) layout.floors.push({ name: "guide_col", col, row: middle.row });
    }
    layout.lights.push({ kind: "breach", col: middle.col, row: middle.row, dx: middle.col < grid.width / 2 ? -10 : 10 });
  }
}

/**
 * The standing pieces (walls, Cover, plants), tile by tile in the order they are drawn, back to front. The closed side of a
 * piece of Cover faces the middle line of the map, where the fighting is: in the upper half that is the front, in the lower
 * half the back (the way the pieces are drawn). The row of the middle line itself counts to the upper half.
 */
function addStandingPieces(layout: PixelLayout, tools: LayoutTools): void {
  const { grid, kind } = tools;
  const middleDepth = (grid.width + grid.height - 2) / 2;
  const inUpperHalf = (col: number, row: number) => depthOf(col, row) <= middleDepth;
  // A Hero stands at the depth of its tile plus 0.5. A piece that is closed at the front stands over the Hero behind it, so the Hero
  // crouches behind the front of the piece; a piece that is open at the front stays under the Hero, who stands in front of it.
  const coverDepth = (col: number, row: number) => depthOf(col, row) + (inUpperHalf(col, row) ? CLOSED_FRONT_DEPTH : 0);
  for (let sum = 0; sum <= grid.width + grid.height - 2; sum++) {
    for (let row = 0; row < grid.height; row++) {
      const col = sum - row;
      if (col < 0 || col >= grid.width) continue;
      const here = kind(col, row)!;
      const stand = (kindOfSprite: Standing["kind"], name: string, extra: Partial<Placed> & { closedAtFront?: boolean } = {}, depth = depthOf(col, row)) =>
        layout.standing.push({ kind: kindOfSprite, name, col, row, depth, ...extra });
      if (here === TileKind.Wall) {
        addWall(layout, tools, stand, col, row);
      } else if (here === TileKind.HalfCover) {
        stand("cover", tools.pick("half_cover", col, row, 11), { closedAtFront: inUpperHalf(col, row) }, coverDepth(col, row));
        layout.lights.push({ kind: "cover", col, row, dx: 0 });
      } else if (here === TileKind.FullCover || here === TileKind.OverwatchNest) {
        // The Overwatch Nest is a Full Cover tile (ADR 0016) and the tileset has no frame of its own for it.
        stand("cover", "full_cover", { closedAtFront: inUpperHalf(col, row) }, coverDepth(col, row));
        layout.lights.push({ kind: "cover", col, row, dx: 0 });
      } else if (here !== TileKind.PrimeZone && tileHash(col, row, 12) < (here === TileKind.DropPoint ? 0.5 : 0.04)) {
        stand("plant", tools.pick("fern", col, row, 13), { dx: Math.round((tileHash(col, row, 14) - 0.5) * 14), dy: Math.round(tileHash(row, col, 15) * 5) });
      }
    }
  }
}

type StandFn = (kindOfSprite: Standing["kind"], name: string, extra?: Partial<Placed> & { closedAtFront?: boolean }, depth?: number) => unknown;

/** A wall block: the cut wall at the near edges of the map, a wall with a lamp where it has an open face (and a lamp light), else a plain wall. */
function addWall(layout: PixelLayout, { grid, pick, kind }: LayoutTools, stand: StandFn, col: number, row: number): void {
  const near = row === grid.height - 1 || col === grid.width - 1;
  const lampWall = tileHash(col, row, 10) < 0.3 && (isOpen(kind(col, row + 1)) || isOpen(kind(col + 1, row)));
  if (near) {
    stand("wall", pick("wall_cut", col, row, 9));
  } else if (lampWall) {
    stand("wall", "wall_lamp");
    const facing = isOpen(kind(col, row + 1)) ? { col, row: row + 1 } : { col: col + 1, row };
    layout.lights.push({ kind: "lamp", col: facing.col, row: facing.row, dx: 0 });
  } else {
    stand("wall", pick("wall", col, row, 9));
  }
}

/** A wall text is drawn once the last wall block of its run stands. */
function addWallTexts(layout: PixelLayout, { grid, tileset }: LayoutTools): void {
  for (const text of TEXTS) {
    const tiles = tileset.texts[text.id]?.tiles;
    if (tiles === undefined || !textFits(grid, text, tiles)) continue;
    const last = text.face === "south" ? { col: text.col + tiles - 1, row: text.row } : { col: text.col, row: text.row };
    layout.standing.push({ kind: "text", name: `text_${text.face}_${text.id}`, col: text.col, row: text.row, depth: depthOf(last.col, last.row) + 0.1 });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading, baking and the sprites. Browser only.

interface FrameData {
  frame: { x: number; y: number; w: number; h: number };
  anchor: { x: number; y: number };
}

export interface PixelAtlas {
  tileset: Tileset;
  textures: Record<string, Texture>;
  frames: Record<string, FrameData>;
  image: HTMLImageElement;
}

let atlasReady: Promise<PixelAtlas> | undefined;

/** The sheet the stage destroys when the board is left. */
export const PIXEL_ATLAS_URL = `${ASSET_DIR}notstrom.json`;

/** Forgets the loaded atlas (its textures were destroyed), so the next `loadPixelAtlas` loads it again. */
export function resetPixelAtlas(): void {
  atlasReady = undefined;
}

/** Loads the atlas, its sheet data and tileset.json once. */
export function loadPixelAtlas(): Promise<PixelAtlas> {
  atlasReady ??= (async () => {
    const [sheet, tileset, data, image] = await Promise.all([
      Assets.load(`${ASSET_DIR}notstrom.json`),
      fetch(`${ASSET_DIR}tileset.json`).then((response) => response.json() as Promise<Tileset>),
      fetch(`${ASSET_DIR}notstrom.json`).then((response) => response.json() as Promise<{ frames: Record<string, FrameData> }>),
      loadImage(`${ASSET_DIR}notstrom.png`),
    ]);
    sheet.textureSource.scaleMode = "nearest";
    return { tileset, textures: sheet.textures as Record<string, Texture>, frames: data.frames, image };
  })();
  return atlasReady;
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

const turned = new WeakMap<PixelAtlas, Map<string, Texture>>();

/**
 * A piece of Cover as the sheet draws it is a V of two panels with its point at the back, closed at the back and open to the front.
 * The turned piece has the point at the front: every column of the sprite moves up or down so that the foot of the panels runs the
 * other way round (the point of the V stays where it is), which turns the piece around without drawing a second one.
 */
function closedAtFrontTexture(atlas: PixelAtlas, name: string): Texture {
  const cache = turned.get(atlas) ?? new Map<string, Texture>();
  turned.set(atlas, cache);
  const known = cache.get(name);
  if (known) return known;
  const { frame, anchor } = atlas.frames[FRAME_PREFIX + name]!;
  const source = document.createElement("canvas");
  source.width = frame.w;
  source.height = frame.h;
  const sourceContext = source.getContext("2d", { willReadFrequently: true })!;
  sourceContext.drawImage(atlas.image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
  const pixels = sourceContext.getImageData(0, 0, frame.w, frame.h);
  const lowest = (x: number) => {
    for (let y = frame.h - 1; y >= 0; y--) if (pixels.data[(y * frame.w + x) * 4 + 3]! > 0) return y;
    return undefined;
  };
  const middle = Math.round(anchor.x * frame.w - 0.5);
  const point = lowest(middle) ?? frame.h - 1;
  const shifts = Array.from({ length: frame.w }, (_, x) => {
    const foot = lowest(x);
    return foot === undefined ? 0 : 2 * (point - foot);
  });
  const lift = Math.max(0, ...shifts.map((shift) => -shift));
  const drop = Math.max(0, ...shifts);
  const out = document.createElement("canvas");
  out.width = frame.w;
  out.height = frame.h + lift + drop;
  const context = out.getContext("2d")!;
  shifts.forEach((shift, x) => context.drawImage(source, x, 0, 1, frame.h, x, lift + shift, 1, frame.h));
  const { source: textureSource } = Texture.from(out);
  textureSource.scaleMode = "nearest";
  const texture = new Texture({ source: textureSource, defaultAnchor: { x: anchor.x, y: (anchor.y * frame.h + lift) / out.height } });
  cache.set(name, texture);
  return texture;
}

/** The ambient colour of the light map as a Pixi tint: whatever stands on the floor is multiplied by it, like the floor is. */
const ambientTint = (tileset: Tileset) => Number.parseInt(tileset.lighting.ambient.slice(1), 16);

/**
 * `tint` darkened to `share` of its brightness: the look of a standing piece the Squad does not see.
 * @internal Exported for its test.
 */
export function dimmed(tint: number, share: number): number {
  const channel = (shift: number) => Math.round(((tint >> shift) & 255) * share) << shift;
  return channel(16) | channel(8) | channel(0);
}

/** Where the baked floor texture sits, in art pixels. */
function floorBounds(grid: Grid) {
  const pad = 8;
  return { x: -grid.height * 16 - pad, y: -8 - pad, width: (grid.width + grid.height) * 16 + 2 * pad, height: (grid.width + grid.height) * 8 + 16 + 2 * pad };
}

const artCentre = (col: number, row: number) => ({ x: (col - row) * 16, y: (col + row) * 8 });

/** Paints the light map: the ambient colour over everything, then the pool of each floor light added to it. */
function paintLightMap(light: CanvasRenderingContext2D, atlas: PixelAtlas, layout: PixelLayout, bounds: ReturnType<typeof floorBounds>): void {
  const { lighting } = atlas.tileset;
  light.fillStyle = lighting.ambient;
  light.fillRect(0, 0, bounds.width, bounds.height);
  const { frame: lightFrame, anchor: lightAnchor } = atlas.frames[`${FRAME_PREFIX}light`]!;
  const pool = document.createElement("canvas");
  for (const lamp of layout.lights) {
    const kind = lighting.lights[lamp.kind];
    pool.width = Math.ceil(lightFrame.w * kind.scale);
    pool.height = Math.ceil(lightFrame.h * kind.scale);
    const poolContext = pool.getContext("2d")!;
    poolContext.imageSmoothingEnabled = false;
    poolContext.globalCompositeOperation = "source-over";
    poolContext.clearRect(0, 0, pool.width, pool.height);
    poolContext.drawImage(atlas.image, lightFrame.x, lightFrame.y, lightFrame.w, lightFrame.h, 0, 0, pool.width, pool.height);
    poolContext.globalCompositeOperation = "source-in";
    poolContext.fillStyle = kind.color;
    poolContext.fillRect(0, 0, pool.width, pool.height);
    const { x, y } = artCentre(lamp.col, lamp.row);
    light.globalCompositeOperation = "lighter";
    light.globalAlpha = kind.alpha;
    light.drawImage(pool, Math.round(x + lamp.dx - lightAnchor.x * pool.width - bounds.x), Math.round(y - lightAnchor.y * pool.height - bounds.y));
  }
  light.globalAlpha = 1;
}

/** Draws the floor and its decals, then the light map multiplied over it and the glow of the floor lights added: the three layers of the README. */
function bakeFloor(atlas: PixelAtlas, layout: PixelLayout, grid: Grid): HTMLCanvasElement {
  const bounds = floorBounds(grid);
  const make = () => {
    const canvas = document.createElement("canvas");
    canvas.width = bounds.width;
    canvas.height = bounds.height;
    const context = canvas.getContext("2d")!;
    context.imageSmoothingEnabled = false;
    return context;
  };
  const [map, glow, light, out] = [make(), make(), make(), make()];
  const draw = (context: CanvasRenderingContext2D, name: string, x: number, y: number) => {
    const { frame, anchor } = atlas.frames[FRAME_PREFIX + name]!;
    context.drawImage(atlas.image, frame.x, frame.y, frame.w, frame.h, Math.round(x - anchor.x * frame.w - bounds.x), Math.round(y - anchor.y * frame.h - bounds.y), frame.w, frame.h);
  };
  for (const { name, col, row } of layout.floors) {
    const { x, y } = artCentre(col, row);
    draw(map, name, x, y);
    const glowName = atlas.tileset.sprites[name]?.glow;
    if (glowName) draw(glow, glowName, x, y);
  }

  paintLightMap(light, atlas, layout, bounds);

  out.drawImage(map.canvas, 0, 0);
  out.globalCompositeOperation = "multiply";
  out.drawImage(light.canvas, 0, 0);
  out.globalCompositeOperation = "destination-in";
  out.drawImage(map.canvas, 0, 0);
  out.globalCompositeOperation = "lighter";
  out.drawImage(glow.canvas, 0, 0);
  return out.canvas;
}

/**
 * The orb hangs above the core tile and a Hero stands under it (a Hero is at the depth of its tile plus 0.5): the orb and its halo are drawn
 * over a Hero there, so the Hero does not show through the light; the claw in front is over the orb.
 */
const CORE_ORB_DEPTH = 0.55;
const CORE_FRONT_DEPTH = 0.7;
/** How long one frame of the breathing halo of the core shows, in ms. */
const PULSE_FRAME_MS = 200;
const PULSE_FRAMES = 8;
/** The share of its brightness a wall, plant or text keeps where the Squad does not see. */
const FOG_SHARE = 0.45;

/** How long a clearing takes to fade in or out, in ms. */
const CLEARING_FADE_MS = 150;
/** The share of the radius of a clearing that is fully clear; the edge fades out over the rest. */
const CLEARING_SOLID = 0.6;

/** A Hero's token as the clearing sees it: where its body is and the depth it is sorted at. */
interface ClearingHero {
  id: string;
  x: number;
  y: number;
  depth: number;
}

/** A piece of Wall as the clearing sees it: the sort depth and the rectangle of the sprite in world pixels. */
interface ClearingWall {
  depth: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Whether a Wall is drawn in front of a Hero and reaches into the circle of its clearing.
 * @internal Exported for its test.
 */
export function clearingReaches(hero: Omit<ClearingHero, "id">, wall: ClearingWall, radius: number): boolean {
  if (wall.depth <= hero.depth) return false;
  const nearX = Math.min(Math.max(hero.x, wall.left), wall.right);
  const nearY = Math.min(Math.max(hero.y, wall.top), wall.bottom);
  return Math.hypot(hero.x - nearX, hero.y - nearY) < radius;
}

const spriteRect = (sprite: Sprite) => {
  const left = sprite.x - sprite.anchor.x * sprite.width;
  const top = sprite.y - sprite.anchor.y * sprite.height;
  return { left, top, right: left + sprite.width, bottom: top + sprite.height };
};

/** The soft disc of a clearing: opaque in the middle, fading to nothing at the edge. */
function clearingTexture(): Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(size / 2, size / 2, (size / 2) * CLEARING_SOLID, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return Texture.from(canvas);
}

/** The Notstrom Map as sprites: one baked floor, the standing pieces, the core. `attach` puts them into the board's layers. */
export class PixelScenery {
  private readonly floor: Sprite;
  private readonly texture: Texture;
  private readonly sprites: { sprite: Sprite; tile?: GridPosition; kind?: Standing["kind"] }[] = [];
  /** Every sprite of the scenery that goes into the objects layer, glows included. */
  private readonly all: Sprite[] = [];
  private pulse?: Sprite;
  private readonly tint: number;
  /** The Wall pieces (and their lights) that a Hero standing behind them gets a clearing in. */
  private readonly walls: (ClearingWall & { sprites: Sprite[] })[] = [];
  /** The clearing of each Hero that stands behind a Wall, with its fade level from 0 to 1. */
  private readonly clearings = new Map<string, ClearingHero & { level: number }>();
  /** The discs that cut the clearings out of a Wall piece, as the mask of its sprites. */
  private readonly masks = new Map<(typeof this.walls)[number], { holes: Container; discs: Map<string, Sprite> }>();
  private readonly disc = clearingTexture();
  private objects?: Container;
  private clearedAt?: number;

  constructor(
    private readonly atlas: PixelAtlas,
    grid: Grid,
  ) {
    const layout = pixelLayout(grid, atlas.tileset);
    this.tint = ambientTint(atlas.tileset);
    const bounds = floorBounds(grid);
    this.texture = Texture.from(bakeFloor(atlas, layout, grid));
    this.texture.source.scaleMode = "nearest";
    this.floor = new Sprite(this.texture);
    this.floor.scale.set(PIXEL_SCALE);
    this.floor.position.set(bounds.x * PIXEL_SCALE, bounds.y * PIXEL_SCALE);

    for (const piece of layout.standing) {
      const sprite = this.place(piece, piece.depth, this.tint);
      this.sprites.push({ sprite, tile: { col: piece.col, row: piece.row }, kind: piece.kind });
      const clearable = this.addClearable(piece, sprite);
      const glow =atlas.tileset.sprites[piece.name]?.glow;
      if (glow) {
        const light = this.place({ ...piece, name: glow, closedAtFront: false }, piece.depth + 0.05, 0xffffff, "add");
        // The lights run along the foot of the piece: turning the piece turns them (flipped about their middle dot, which stays on its tile).
        if (piece.closedAtFront) {
          light.scale.y *= -1;
          light.position.y -= 2 * light.anchor.y * light.texture.height * PIXEL_SCALE;
        }
        clearable?.push(light);
        // The lights of Cover go dark with the Cover where the Squad does not see.
        if (piece.kind === "cover") this.sprites.push({ sprite: light, tile: { col: piece.col, row: piece.row }, kind: "cover" });
      }
    }
    if (layout.core) {
      const depth = depthOf(layout.core.col, layout.core.row);
      const core = { col: layout.core.col, row: layout.core.row };
      this.place({ ...core, name: "core_claw_back" }, depth + 0.1, this.tint);
      this.place({ ...core, name: "core_claw_front" }, depth + CORE_FRONT_DEPTH, this.tint);
      const glowName = atlas.tileset.sprites.core_claw_back?.glow;
      if (glowName) this.place({ ...core, name: glowName }, depth + 0.15, 0xffffff, "add");
      this.place({ ...core, name: "core_beam" }, depth + 0.2, 0xffffff, "add");
      this.place({ ...core, name: "core_orb" }, depth + CORE_ORB_DEPTH, 0xffffff, "add");
      this.pulse = this.place({ ...core, name: "core_pulse_2" }, depth + CORE_ORB_DEPTH + 0.05, 0xffffff, "add");
    }
  }

  /** Registers a Wall block or wall text for the clearings; returns its sprites, to which the lights of the piece are added. */
  private addClearable(piece: Standing, sprite: Sprite): Sprite[] | undefined {
    if (piece.kind !== "wall" && piece.kind !== "text") return undefined;
    const sprites = [sprite];
    this.walls.push({ sprites, depth: piece.depth, ...spriteRect(sprite) });
    return sprites;
  }

  private place(piece: Placed & { closedAtFront?: boolean }, depth: number, tint: number, blendMode?: "add"): Sprite {
    const sprite = new Sprite(piece.closedAtFront ? closedAtFrontTexture(this.atlas, piece.name) : this.atlas.textures[FRAME_PREFIX + piece.name]);
    const { x, y } = gridToWorld(piece);
    sprite.scale.set(PIXEL_SCALE);
    sprite.position.set(x + (piece.dx ?? 0) * PIXEL_SCALE, y + (piece.dy ?? 0) * PIXEL_SCALE);
    sprite.zIndex = depth;
    sprite.tint = tint;
    if (blendMode) sprite.blendMode = blendMode;
    this.all.push(sprite);
    return sprite;
  }

  /** Puts the floor at the bottom of `floorLayer` and the standing pieces into `objects`, which sorts them with the Heroes. */
  attach(floorLayer: Container, objects: Container): void {
    floorLayer.addChildAt(this.floor, 0);
    objects.addChild(...this.all);
    this.objects = objects;
  }

  /** Cuts a soft round clearing out of the Walls in front of each Hero token (the `tokens` that carry a clearing label), and fades it in and out. */
  clear(now: number, reducedMotion: boolean, tokens: readonly Container[]): void {
    const step = reducedMotion || this.clearedAt === undefined ? 1 : Math.min(1, (now - this.clearedAt) / CLEARING_FADE_MS);
    this.clearedAt = now;
    const seen = new Set<string>();
    for (const token of tokens) {
      if (!token.label?.startsWith(CLEARING_LABEL)) continue;
      const id = token.label.slice(CLEARING_LABEL.length);
      seen.add(id);
      const hero = { id, x: token.x - token.pivot.x, y: token.y - token.pivot.y - HERO_WORLD_HEIGHT / 2, depth: token.zIndex };
      const covered = this.walls.some((wall) => clearingReaches(hero, wall, CLEARING_RADIUS));
      const level = this.clearings.get(id)?.level ?? 0;
      this.clearings.set(id, { ...hero, level: covered ? Math.min(1, level + step) : Math.max(0, level - step) });
    }
    for (const [id, clearing] of this.clearings) {
      if (seen.has(id)) continue;
      clearing.level = Math.max(0, clearing.level - step);
      if (clearing.level === 0) this.clearings.delete(id);
    }
    for (const wall of this.walls) {
      const reaching = [...this.clearings.values()].filter((clearing) => clearing.level > 0 && clearingReaches(clearing, wall, CLEARING_RADIUS));
      this.setHoles(wall, reaching);
    }
  }

  private setHoles(wall: (typeof this.walls)[number], clearings: readonly (ClearingHero & { level: number })[]): void {
    let mask = this.masks.get(wall);
    if (clearings.length === 0) {
      if (!mask) return;
      for (const sprite of wall.sprites) sprite.mask = null;
      mask.holes.destroy({ children: true });
      this.masks.delete(wall);
      return;
    }
    if (!mask) {
      mask = { holes: new Container(), discs: new Map() };
      this.objects?.addChild(mask.holes);
      for (const sprite of wall.sprites) sprite.setMask({ mask: mask.holes, inverse: true });
      this.masks.set(wall, mask);
    }
    const wanted = new Set(clearings.map((clearing) => clearing.id));
    for (const [id, disc] of mask.discs) {
      if (wanted.has(id)) continue;
      disc.destroy();
      mask.discs.delete(id);
    }
    for (const { id, x, y, level } of clearings) {
      let disc = mask.discs.get(id);
      if (!disc) {
        disc = new Sprite(this.disc);
        disc.anchor.set(0.5);
        disc.width = disc.height = 2 * CLEARING_RADIUS;
        mask.holes.addChild(disc);
        mask.discs.set(id, disc);
      }
      disc.position.set(x, y);
      disc.alpha = level;
    }
  }

  /** The Cover of the map shows only where the Squad sees; the rest of the standing pieces go dark in the fog. */
  setLit(lit: ReadonlySet<string>): void {
    for (const { sprite, tile, kind } of this.sprites) {
      const seen = tile ? lit.has(positionKey(tile)) : true;
      if (kind === "cover") sprite.visible = seen;
      else sprite.tint = seen ? this.tint : dimmed(this.tint, FOG_SHARE);
    }
  }

  /** Steps the halo of the core; with reduced motion it stands on one frame. */
  tick(now: number, reducedMotion: boolean): void {
    if (!this.pulse) return;
    const frame = reducedMotion ? 2 : Math.floor(now / PULSE_FRAME_MS) % PULSE_FRAMES;
    this.pulse.texture = this.atlas.textures[`${FRAME_PREFIX}core_pulse_${frame}`]!;
  }

  destroy(): void {
    this.floor.destroy();
    this.texture.destroy(true);
    this.disc.destroy(true);
    for (const { holes } of this.masks.values()) holes.destroy({ children: true });
    for (const sprite of this.all) sprite.destroy();
  }
}
