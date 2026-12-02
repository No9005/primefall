import type { EndOutcome } from "./end-scene";

// The transition from the map to an end screen (docs/design/end-screen/tools/transitions.py is the reference): two hangar doors shut over the map,
// sparks fly where they meet and the picture shakes for a beat, then the doors open on the end screen with a light leaking through the gap.
// This module is the timeline and the drawing of the sparks and the light; `EndDoors.tsx` puts it on the screen. The doors are an overlay of the UI layer,
// not a scene, because they have to cover the map's HUD (cards, timer), which is DOM above the stage.

/** The transition runs at 12 pictures a second. */
export const PICTURE_MS = 1000 / 12;
const SHUT_PICTURES = 6;
const SHAKE_PICTURES = 3;
const HOLD_PICTURES = 2;
const OPEN_PICTURES = 9;
/** The sparks live for up to 11 pictures from the moment the doors meet. */
const SPARK_PICTURES = 11;
/** The time at which the doors are shut and held, and the end screen may take the place of the map behind them. */
export const SHUT_MS = (SHUT_PICTURES + SHAKE_PICTURES + HOLD_PICTURES) * PICTURE_MS;
export const DOORS_MS = (SHUT_PICTURES + SHAKE_PICTURES + HOLD_PICTURES + OPEN_PICTURES) * PICTURE_MS;

/**
 * The slam of the closing sound (`ui.doors-close`) is in its first 50 ms, so it starts this long into the transition and lands on the fifth picture,
 * where the doors meet (5 pictures = 417 ms). The sound of the opening starts when the doors begin to open.
 */
export const DOORS_CLOSE_SOUND_DELAY_MS = 375;

/** The picture grid of the reference: sparks and light are drawn on a canvas of 640 x 296 that is as high as the screen. */
export const DOORS_GRID = { width: 640, height: 296 } as const;

const easeInCubic = (t: number): number => t * t * t;
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

export interface DoorLook {
  /** How far each door covers its half: 1 shut, 0 open. */
  closed: number;
  /** Shake of the whole picture in picture pixels of the 296 grid (downwards when positive). */
  shake: number;
  /** Pictures since the doors met while the sparks fly; undefined before and after. */
  sinceImpact: number | undefined;
  /** 0 to 1: how far the doors have opened. */
  opened: number;
}

/** What the doors look like `timeMs` into the transition (a pure function of the clock). */
export function doorLook(timeMs: number): DoorLook {
  const picture = Math.floor(Math.max(0, timeMs) / PICTURE_MS);
  const impact = picture - (SHUT_PICTURES - 1);
  const sinceImpact = impact >= 0 && impact < SPARK_PICTURES ? impact : undefined;
  if (picture < SHUT_PICTURES) return { closed: easeInCubic((picture + 1) / SHUT_PICTURES), shake: 0, sinceImpact, opened: 0 };
  const sinceShut = picture - SHUT_PICTURES;
  if (sinceShut < SHAKE_PICTURES) return { closed: 1, shake: [3, -2, 0][sinceShut] ?? 0, sinceImpact, opened: 0 };
  if (sinceShut < SHAKE_PICTURES + HOLD_PICTURES) return { closed: 1, shake: 0, sinceImpact, opened: 0 };
  const opening = sinceShut - SHAKE_PICTURES - HOLD_PICTURES;
  if (opening < OPEN_PICTURES) return { closed: 1 - easeOutCubic((opening + 1) / OPEN_PICTURES), shake: 0, sinceImpact, opened: (opening + 1) / OPEN_PICTURES };
  return { closed: 0, shake: 0, sinceImpact, opened: 1 };
}

/** The light that leaks through the gap while the doors open, as "r, g, b". */
export const LEAK_COLOUR: Record<EndOutcome, string> = { victory: "255, 226, 150", defeat: "255, 70, 48", draw: "220, 232, 255" };

/** A small deterministic sequence: the same run looks the same. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Spark {
  y: number;
  vx: number;
  vy: number;
  life: number;
}

const SPARK_COUNT = 70;

/** The sparks thrown out of the seam: where they start along it, how fast they leave, and how many pictures they live. */
const SPARKS: readonly Spark[] = (() => {
  const random = sequence(521);
  return Array.from({ length: SPARK_COUNT }, () => ({
    y: DOORS_GRID.height * (0.2 + 0.78 * random() ** 0.7),
    vx: (random() < 0.5 ? -1 : 1) * (3 + random() * 10),
    vy: -6 + random() * 6.5,
    life: 6 + Math.floor(random() * 6),
  }));
})();

/** What `drawDoorEffects` needs of a 2D canvas context. */
export interface DoorCanvas {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, width: number, height: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
}

const SPARK_COLOURS = ["#fffff0", "#ffec96", "#ff9628", "#d23c18"] as const;

/** Sparks, the bright seam of the first picture and the light in the gap, on the 640 x 296 grid; the canvas is cleared first. */
export function drawDoorEffects(ctx: DoorCanvas, look: DoorLook, outcome: EndOutcome): void {
  const { width, height } = DOORS_GRID;
  const half = width / 2;
  ctx.clearRect(0, 0, width, height);
  if (look.opened > 0 && look.closed > 0) {
    // Stepped columns on the open side of each door's edge.
    for (let column = 0; column < 4; column++) {
      const columnWidth = (6 - column) * 2;
      ctx.fillStyle = `rgba(${LEAK_COLOUR[outcome]}, ${0.45 - column * 0.1})`;
      ctx.fillRect(half * look.closed, 0, columnWidth, height);
      ctx.fillRect(width - half * look.closed - columnWidth, 0, columnWidth, height);
    }
  }
  const age = look.sinceImpact;
  if (age === undefined) return;
  if (age === 0) {
    ctx.fillStyle = "#fff0be";
    ctx.fillRect(half - 3, 0, 6, height);
  }
  for (const spark of SPARKS) {
    if (age >= spark.life) continue;
    const x = half + spark.vx * age;
    const y = spark.y + spark.vy * age + 0.8 * age * age;
    const size = age < spark.life * 0.35 ? 3 : 2;
    const colour = SPARK_COLOURS[Math.min(3, Math.floor((4 * age) / spark.life))]!;
    for (let step = 3; step >= 0; step--) {
      // A trail of three steps behind the head, edged dark so that it reads on the yellow bands; step 0 is the head.
      const x1 = x - spark.vx * 0.35 * step;
      const y1 = y - (spark.vy + 1.6 * age) * 0.35 * step;
      ctx.fillStyle = "#1c0e0c";
      ctx.fillRect(Math.round(x1) - 1, Math.round(y1) - 1, size + 2, size + 2);
    }
    for (let step = 3; step >= 0; step--) {
      const x1 = x - spark.vx * 0.35 * step;
      const y1 = y - (spark.vy + 1.6 * age) * 0.35 * step;
      ctx.fillStyle = [colour, "#ffd26e", "#ffaa3c", "#ffaa3c"][step]!;
      ctx.fillRect(Math.round(x1), Math.round(y1), size, size);
    }
  }
}
