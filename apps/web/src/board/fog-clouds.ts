// The look of the Fog of War: a slowly drifting cloud layer over the tiles the Squad does not see (issue #275).
// Presentation only. The pure parts (the fog shape per tile, the drift over time, the cloud pattern) are tested without
// a browser; `FogClouds` draws them with one mesh and one small shader, so a frame costs one draw call and no allocation.
// The fog shape is a function of the Squad's own sight only; enemies and hidden state never enter it (ADR 0005).
import { type Grid, type GridPosition, positionKey } from "game-core";
import { BufferImageSource, Container, Mesh, MeshGeometry, Shader } from "pixi.js";
import { gridToWorld, litTiles } from "./terrain";
import { FOG_CLOUDS } from "./terrain-style";
import { clamp01 } from "../stage/progress";

const smooth = (t: number) => t * t * (3 - 2 * t);

/** A tile this far (in tiles, centre to centre) from the nearest seen tile or more is fully fogged. */
const FEATHER_TILES = 2;

/**
 * Fog per tile, row by row (0 = no cloud, 1 = full): 0 for a seen tile, 1 from `FEATHER_TILES` away from the seen area,
 * graded in between, so the edge of the seen area is soft over about one tile. A plain function of the seen tiles.
 * @internal Exported for its test.
 */
export function fogAlphas(width: number, height: number, seen: ReadonlySet<string>): Float32Array {
  const alphas = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      alphas[row * width + col] = seen.has(positionKey({ col, row })) ? 0 : Math.min(1, nearestSeen(seen, col, row) / FEATHER_TILES);
    }
  }
  return alphas;
}

function nearestSeen(seen: ReadonlySet<string>, col: number, row: number): number {
  let nearest = FEATHER_TILES;
  for (let dRow = -FEATHER_TILES; dRow <= FEATHER_TILES; dRow++) {
    for (let dCol = -FEATHER_TILES; dCol <= FEATHER_TILES; dCol++) {
      if (seen.has(`${col + dCol},${row + dRow}`)) nearest = Math.min(nearest, Math.hypot(dCol, dRow));
    }
  }
  return nearest;
}

/**
 * The fog fades out over this many tiles past the edge of the board, instead of ending at it.
 * @internal Exported for its test.
 */
export const FOG_EDGE_TILES = 2;

/**
 * The fog mask with a margin of `margin` tiles round the board, row by row (`width + 2 * margin` wide). Inside it is the fog of the
 * board; outside, the fog of the nearest edge tile, faded to 0 at `margin` tiles from the board (eased, round at the corners), so the
 * clouds melt away at the edge of the map instead of being cut off by it.
 * @internal Exported for its test.
 */
export function paddedFogMask(alphas: Float32Array, width: number, height: number, margin: number): Float32Array {
  const paddedWidth = width + 2 * margin;
  const mask = new Float32Array(paddedWidth * (height + 2 * margin));
  for (let row = 0; row < height + 2 * margin; row++) {
    for (let col = 0; col < paddedWidth; col++) {
      const innerCol = Math.min(width - 1, Math.max(0, col - margin));
      const innerRow = Math.min(height - 1, Math.max(0, row - margin));
      const away = Math.hypot(col - margin - innerCol, row - margin - innerRow);
      const fade = away === 0 ? 1 : 1 - smooth(Math.min(1, away / margin));
      mask[row * paddedWidth + col] = alphas[innerRow * width + innerCol]! * fade;
    }
  }
  return mask;
}

/** The fog of a Squad's view: only its visible tiles and the tiles its own Heroes stand on count, never an enemy. */
export function fogShape(grid: Pick<Grid, "width" | "height">, visibleTiles: readonly GridPosition[], ownHeroPositions: readonly GridPosition[]): Float32Array {
  return fogAlphas(grid.width, grid.height, litTiles(visibleTiles, ownHeroPositions));
}

/** One Hero of the Squad during a Resolution: where it stood at the start of the Round, where it ends, and where it glides now (tiles, fractional). */
export interface FogWalker {
  from: GridPosition;
  to: GridPosition;
  at: { col: number; row: number };
}

const distance = (a: { col: number; row: number }, b: { col: number; row: number }) => Math.hypot(a.col - b.col, a.row - b.row);

/**
 * The fog while the Heroes of the Squad walk during a Resolution, written into `out` (no allocation). Only the sight at the
 * start of the Round (`startFog`) and at its end (`endFog`, both from `fogShape`) are known, so no Line of Sight is computed:
 * a tile that is clear only at the end lifts as the nearest Hero glides closer to it (by the share of the way it will come
 * closer in the whole Round), a tile that is clear only at the start fogs over as the Heroes glide away. A tile that any Hero
 * still sees at the end stays clear because `endFog` is clear there. Without a walk the result is `startFog`; with every
 * Hero at its end tile it is `endFog`. Eased, and the feathered edges of both fogs make the edge soft.
 */
export function fogDuringWalk(out: Float32Array, startFog: Float32Array, endFog: Float32Array, width: number, walkers: readonly FogWalker[]): Float32Array {
  for (let index = 0; index < out.length; index++) {
    const start = startFog[index]!;
    const end = endFog[index]!;
    if (start === end) {
      out[index] = end;
      continue;
    }
    const col = index % width;
    const row = Math.floor(index / width);
    const revealing = end < start;
    // Revealing: the best-placed Hero decides. Fogging: the Hero that stays closest decides.
    let progress = revealing || walkers.length === 0 ? 0 : 1;
    for (const walker of walkers) {
      const fromTile = Math.hypot(walker.from.col - col, walker.from.row - row);
      const nowTile = Math.hypot(walker.at.col - col, walker.at.row - row);
      const toTile = Math.hypot(walker.to.col - col, walker.to.row - row);
      const gain = revealing ? fromTile - toTile : toTile - fromTile;
      const moved = revealing ? fromTile - nowTile : nowTile - fromTile;
      // A Hero that does not come closer to (or leave) this tile gives no hint: it counts by how far along its walk it is.
      const whole = distance(walker.from, walker.to);
      const alongWalk = whole === 0 ? 0 : clamp01(distance(walker.from, walker.at) / whole);
      const share = gain > 0.01 ? clamp01(moved / gain) : alongWalk;
      progress = revealing ? Math.max(progress, share) : Math.min(progress, share);
    }
    out[index] = start + (end - start) * smooth(progress);
  }
  return out;
}

type CloudLayer = "a" | "b";

/**
 * Where a layer has drifted to `ms` after the start, in world pixels (a layer's texture is shifted by this). Zero with reduced motion.
 * @internal Exported for its test.
 */
export function driftOffset(layer: CloudLayer, ms: number, reducedMotion: boolean): { x: number; y: number } {
  if (reducedMotion) return { x: 0, y: 0 };
  const { speed, direction } = FOG_CLOUDS[layer];
  const length = Math.hypot(direction.x, direction.y);
  const travelled = (speed * ms) / 1000;
  return { x: (direction.x / length) * travelled, y: (direction.y / length) * travelled };
}

/**
 * The drift as a fraction of the cloud period, wrapped to 0..1 so the shader keeps its precision however long the game runs.
 * @internal Exported for its test.
 */
export function driftUv(layer: CloudLayer, ms: number, reducedMotion: boolean): { u: number; v: number } {
  const { x, y } = driftOffset(layer, ms, reducedMotion);
  const { period } = FOG_CLOUDS[layer];
  const wrap = (value: number) => ((value / period) % 1 + 1) % 1;
  return { u: wrap(x), v: wrap(y) };
}

/**
 * A tileable cloud pattern, `size` by `size` values in 0..255: periodic value noise of three octaves, the same every time.
 * @internal Exported for its test.
 */
export function cloudPattern(size: number): Uint8Array {
  const octaves = [{ cells: 4, weight: 0.5 }, { cells: 8, weight: 0.3 }, { cells: 16, weight: 0.2 }];
  const hash = (x: number, y: number, octave: number) => {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(octave + 1, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      octaves.forEach(({ cells, weight }, octave) => {
        const gx = (x / size) * cells;
        const gy = (y / size) * cells;
        const [x0, y0] = [Math.floor(gx), Math.floor(gy)];
        const ease = (t: number) => t * t * (3 - 2 * t);
        const [tx, ty] = [ease(gx - x0), ease(gy - y0)];
        const corner = (cx: number, cy: number) => hash(cx % cells, cy % cells, octave);
        const top = corner(x0, y0) * (1 - tx) + corner(x0 + 1, y0) * tx;
        const bottom = corner(x0, y0 + 1) * (1 - tx) + corner(x0 + 1, y0 + 1) * tx;
        sum += weight * (top * (1 - ty) + bottom * ty);
      });
      values[y * size + x] = sum;
    }
  }
  // Stretch to the full range so the clouds always use the whole alpha span.
  const low = Math.min(...values);
  const high = Math.max(...values);
  return Uint8Array.from(values, (value) => Math.round(((value - low) / (high - low)) * 255));
}

const CLOUD_SIZE = 128;

const VERTEX = `
in vec2 aPosition;
in vec2 aUV;
out vec2 vWorld;
out vec2 vMask;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vWorld = aPosition;
  vMask = aUV;
}`;

// Two cloud layers (different scale, speed and direction) mixed into one density; the per-tile fog texture scales it.
// The output is premultiplied: tint * alpha, alpha.
const FRAGMENT = `
precision highp float;
in vec2 vWorld;
in vec2 vMask;
out vec4 finalColor;
uniform sampler2D uCloud;
uniform sampler2D uMask;
uniform vec4 uDrift;
uniform vec4 uPeriods;
uniform vec4 uAlpha;
uniform vec3 uTint;
void main() {
  float fog = texture(uMask, vMask).a;
  float a = texture(uCloud, vWorld * uPeriods.x + uDrift.xy).r;
  float b = texture(uCloud, vWorld * uPeriods.y + uDrift.zw + vec2(0.37, 0.61)).r;
  float density = smoothstep(0.2, 0.8, 0.5 * (a + b));
  float alpha = fog * mix(uAlpha.x, uAlpha.y, density);
  finalColor = vec4(uTint * alpha, alpha);
}`;

function rgb(color: number): [number, number, number] {
  return [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
}

/** The cloud layer of one board: a mesh over the grid footprint, with its own drift loop. */
export class FogClouds {
  readonly container = new Container();
  private readonly geometry: MeshGeometry;
  private readonly maskPixels: Uint8Array;
  private readonly maskSource: BufferImageSource;
  private readonly cloudSource: BufferImageSource;
  private readonly drift = new Float32Array(4);
  private stopDrift: (() => void) | undefined;

  /** `clock` is the scene's: the clouds drift with its time (the stage ticker), and stand still with reduced motion. */
  constructor(
    private readonly grid: Pick<Grid, "width" | "height">,
    private readonly reducedMotion: boolean,
    private readonly clock: { now(): number; subscribe(step: (now: number) => void): () => void },
  ) {
    const { width, height } = grid;
    // One texel per tile, linearly filtered: texel centres sit on tile centres, so the mask is feathered between tiles. A margin of
    // FOG_EDGE_TILES tiles round the board lets the fog fade out past its edge.
    const [maskWidth, maskHeight] = [width + 2 * FOG_EDGE_TILES, height + 2 * FOG_EDGE_TILES];
    this.maskPixels = new Uint8Array(maskWidth * maskHeight * 4).fill(255);
    this.maskSource = new BufferImageSource({ resource: this.maskPixels, width: maskWidth, height: maskHeight, scaleMode: "linear", addressMode: "clamp-to-edge" });
    const pattern = cloudPattern(CLOUD_SIZE);
    const cloudPixels = new Uint8Array(CLOUD_SIZE * CLOUD_SIZE * 4).fill(255);
    pattern.forEach((value, index) => (cloudPixels[index * 4] = value));
    this.cloudSource = new BufferImageSource({ resource: cloudPixels, width: CLOUD_SIZE, height: CLOUD_SIZE, scaleMode: "linear", addressMode: "repeat" });

    // The quad covers the footprint of the grid and its margin; its uv is the position in the mask, from the first texel's edge to the last one's.
    this.geometry = new MeshGeometry({
      positions: new Float32Array(8),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    this.placeQuad();
    const { a, b } = FOG_CLOUDS;
    const shader = Shader.from({
      gl: { vertex: VERTEX, fragment: FRAGMENT },
      resources: {
        uCloud: this.cloudSource,
        uMask: this.maskSource,
        fogUniforms: {
          uDrift: { value: this.drift, type: "vec4<f32>" },
          uPeriods: { value: new Float32Array([1 / a.period, 1 / b.period, 0, 0]), type: "vec4<f32>" },
          uAlpha: { value: new Float32Array([FOG_CLOUDS.thinAlpha, FOG_CLOUDS.denseAlpha, 0, 0]), type: "vec4<f32>" },
          uTint: { value: new Float32Array(rgb(FOG_CLOUDS.tint)), type: "vec3<f32>" },
        },
      },
    });
    this.shader = shader;
    this.container.addChild(new Mesh({ geometry: this.geometry, shader }));
    this.tick(clock.now());
    if (!reducedMotion) this.stopDrift = clock.subscribe(this.tick);
  }

  private readonly shader: Shader;

  /** Puts the quad on the footprint of the grid and its margin (the clouds themselves stay in world space). */
  private placeQuad(): void {
    const positions = this.geometry.positions;
    const { width, height } = this.grid;
    const [near, farCol, farRow] = [-0.5 - FOG_EDGE_TILES, width - 0.5 + FOG_EDGE_TILES, height - 0.5 + FOG_EDGE_TILES];
    [{ col: near, row: near }, { col: farCol, row: near }, { col: farCol, row: farRow }, { col: near, row: farRow }].map(gridToWorld).forEach(({ x, y }, index) => {
      positions[index * 2] = x;
      positions[index * 2 + 1] = y;
    });
    this.geometry.getBuffer("aPosition").update();
  }

  /** Sets the fog per tile (`fogAlphas` order); the texture is uploaded now, not every frame. */
  setFog(alphas: Float32Array): void {
    paddedFogMask(alphas, this.grid.width, this.grid.height, FOG_EDGE_TILES).forEach((alpha, index) => (this.maskPixels[index * 4 + 3] = Math.round(alpha * 255)));
    this.maskSource.update();
  }

  private tick = (now: number): void => {
    const a = driftUv("a", now, this.reducedMotion);
    const b = driftUv("b", now, this.reducedMotion);
    this.drift[0] = a.u;
    this.drift[1] = a.v;
    this.drift[2] = b.u;
    this.drift[3] = b.v;
    this.shader.resources.fogUniforms.update();
  };

  destroy(): void {
    this.stopDrift?.();
    this.container.destroy({ children: true });
    this.maskSource.destroy();
    this.cloudSource.destroy();
  }
}
