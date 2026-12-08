// The fog wipe from the Hero Select to the Notstrom Map (issue #481; design: docs/design/fog-wipe/). The three Heroes walk towards us while the camera
// sinks a little, a front of fog from the left closes over the picture, the stage switches to the map behind it, and the map comes out of the fog with a
// zoom back to its size. Everything here is a plain function of the progress `p` (0 to 1), so a test can step it; `FogWipe.tsx` runs it, the hangar scene
// shows the walk (`hangarDeparture`), the board scene the zoom (`mapArrival`), and `drawFog` paints the front.

import { clamp01 } from "../stage/progress";

/** How long the wipe takes when nothing has to wait for the map. */
export const FOG_WIPE_MS = 1600;
/** The progress at which the fog is closed: the scene switches here, and the wipe holds until the map has drawn its first picture. */
export const FOG_COVER_P = 0.52;
/** The time at which the fog is closed. */
export const FOG_COVER_MS = FOG_WIPE_MS * FOG_COVER_P;

const ease = {
  in: (t: number) => t * t * t,
  out: (t: number) => 1 - (1 - t) ** 3,
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};
const between = (p: number, from: number, to: number) => clamp01((p - from) / (to - from));
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** What the hangar shows while the Heroes leave: how far they have walked towards us (0 to 1) and how far the camera has come in. */
export interface HangarDeparture {
  walk: number;
  /** Scale of the whole picture about `DEPARTURE_ORIGIN`. */
  zoom: number;
}

/** The point the camera pushes in on, in the design frame of the hangar (960 x 444): the middle, above the door's foot. */
export const DEPARTURE_ORIGIN = { x: 480, y: 169 };
/** A walking Hero: how far down the frame it comes and how far it spreads sideways (shares of the frame's height and width), how much larger it grows, and the step bounce (design pixels). */
export const WALK = { down: 0.3, spread: 0.35, grow: 0.9, bob: 7 };

export function hangarDeparture(p: number): HangarDeparture {
  return { walk: ease.inOut(between(p, 0, 0.5)), zoom: 1 + 0.1 * ease.in(Math.min(p, FOG_COVER_P)) };
}

/** The zoom of the map: it comes out of the fog 12 % too large and settles to its size (exactly 1 at the end, so no pixel is left uneven). */
export function mapArrival(p: number): number {
  return lerp(1.12, 1, ease.out(between(p, FOG_COVER_P, 1)));
}

// --- The fog ----------------------------------------------------------------------------------------------------------------------------

/** The design is drawn for a window of 844 x 390; sizes below are in units of that window, scaled by its height (or by its width, when that is the larger). */
const DESIGN_VIEW = { width: 844, height: 390 };

interface Cloud {
  /** Share of the height the centre is at. */
  y: number;
  radius: number;
  /** How late it starts (share of the wipe) and how dense it is. */
  delay: number;
  density: number;
}

const CLOUDS: readonly Cloud[] = Array.from({ length: 9 }, (_, i) => ({
  y: ((i % 5) / 4) * 1.1,
  radius: 170 + ((i * 37) % 90),
  delay: (i * 0.043) % 0.22,
  density: 0.8 + (i % 3) * 0.15,
}));
/** The clouds sit this many units above their row, so that the rows do not line up with the edge of the picture. */
const CLOUD_LIFT = 20;

/** A cloud of the front at progress `p`: how far it has travelled across the picture (0 to 1), where it is, its size and how dense it is. */
interface FogCloud {
  travel: number;
  y: number;
  radius: number;
  alpha: number;
}

/** @internal Exported for its test. */
export function fogClouds(p: number): FogCloud[] {
  const bump = p > 0.5 && p < 0.6 ? 0.1 : 0; // a little more fog at the moment of the switch
  return CLOUDS.map((cloud) => {
    const travel = ease.inOut(between(p, cloud.delay * 0.5, 0.82 + cloud.delay * 0.5));
    return { travel, y: cloud.y, radius: cloud.radius, alpha: Math.sin(Math.PI * travel) * 0.95 * cloud.density + bump };
  });
}

/**
 * The thin veil over everything that closes the gaps between the clouds at the middle of the wipe.
 * @internal Exported for its test.
 */
export function fogVeil(p: number): number {
  const t = between(p, 0.22, 0.78);
  return t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t) ** 2 * 0.75;
}

/** Paints the fog of progress `p` into a canvas of `width` x `height`. */
export function drawFog(context: CanvasRenderingContext2D, width: number, height: number, p: number): void {
  context.clearRect(0, 0, width, height);
  const unit = Math.max(height / DESIGN_VIEW.height, width / DESIGN_VIEW.width);
  for (const cloud of fogClouds(p)) {
    if (cloud.alpha <= 0.002) continue;
    const reach = cloud.radius * 1.2 * unit; // a cloud starts and ends this far outside the picture
    const x = reach * -1 + (width + reach * 2) * cloud.travel;
    const y = cloud.y * height - CLOUD_LIFT * unit;
    const radius = cloud.radius * 1.7 * unit;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, `rgba(172,190,214,${cloud.alpha})`);
    gradient.addColorStop(0.55, `rgba(150,170,200,${cloud.alpha * 0.85})`);
    gradient.addColorStop(1, "rgba(120,140,175,0)");
    context.fillStyle = gradient;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const veil = fogVeil(p);
  if (veil > 0) {
    context.globalAlpha = veil;
    context.fillStyle = "#95a8c6";
    context.fillRect(0, 0, width, height);
    context.globalAlpha = 1;
  }
}
