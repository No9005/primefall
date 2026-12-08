import { useEffect, useRef } from "react";
import { boardScene } from "../board/board-scene";
import { drawFog, FOG_COVER_MS, FOG_COVER_P, FOG_WIPE_MS, hangarDeparture, mapArrival } from "./fog-wipe";
import { hangarScene } from "../hangar/hangar-scene";
import "./fog-wipe.css";
import { clamp01 } from "../stage/progress";

/** How long the fog stays shut at most while the map is not ready behind it, and how long it waits after the map says so (its first picture has to reach the screen). */
const READY_WAIT_MS = 4000;
const READY_SETTLE_MS = 200;
/** The fog is soft, so it is painted at this share of the window's size and scaled up by the browser. */
const RESOLUTION = 0.5;

interface FogWipeProps {
  /** Called once when the fog is shut: the screen behind it may change now (the map is built and loads). */
  onCovered: () => void;
  /** Called when the fog has cleared and the overlay can go. */
  onDone: () => void;
  /** Whether the map behind the fog has drawn its first picture; the fog clears when it has (or after a few seconds). */
  mapReady: () => boolean;
}

interface WipeCallbacks {
  onCovered: () => void;
  onDone: () => void;
  mapReady: () => boolean;
}

/** One run of the wipe: the clock of the overlay, which moves the hangar scene's Heroes, closes the fog, holds it until the map is ready and then clears it. */
class WipeRun {
  private time = 0;
  private covered = false;
  private released = false;
  private waited = 0;
  private readyFor = 0;
  private last = performance.now();
  private frame = 0;

  constructor(
    private readonly element: HTMLCanvasElement,
    private readonly context: CanvasRenderingContext2D,
    private readonly callbacks: { current: WipeCallbacks },
  ) {}

  private fit = () => {
    this.element.width = Math.ceil(window.innerWidth * RESOLUTION);
    this.element.height = Math.ceil(window.innerHeight * RESOLUTION);
  };

  private paint(): void {
    const p = Math.min(1, this.time / FOG_WIPE_MS);
    if (p < FOG_COVER_P) hangarScene.setDeparture(hangarDeparture(p));
    else boardScene.setArrival(mapArrival(p));
    drawFog(this.context, this.element.width, this.element.height, p);
  }

  private cover(): void {
    this.covered = true;
    hangarScene.setDeparture(undefined);
    boardScene.setArrival(mapArrival(FOG_COVER_P)); // the map is built already zoomed
    this.callbacks.current.onCovered();
  }

  /** Moves the clock: it runs until the fog is shut, stands while the map is not ready, then runs on. */
  private advance(delta: number): void {
    if (!this.covered) {
      this.time = Math.min(FOG_COVER_MS, this.time + delta);
      if (this.time >= FOG_COVER_MS) this.cover();
    } else if (!this.released) {
      this.waited += delta;
      if (this.callbacks.current.mapReady()) this.readyFor += delta;
      this.released = this.readyFor >= READY_SETTLE_MS || this.waited >= READY_WAIT_MS;
    } else {
      this.time += delta;
    }
  }

  private tick = (now: number): void => {
    const delta = Math.min(now - this.last, 100);
    this.last = now;
    this.advance(delta);
    this.paint();
    if (this.time >= FOG_WIPE_MS) {
      boardScene.setArrival(1);
      this.callbacks.current.onDone();
      return;
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Starts running; returns what stops it. With `freeze` (the screenshot seam `?fog-freeze=<progress>`) it stops at that progress instead. */
  start(freeze: number): () => void {
    this.fit();
    window.addEventListener("resize", this.fit);
    if (Number.isFinite(freeze)) {
      this.time = clamp01(freeze) * FOG_WIPE_MS;
      if (this.time >= FOG_COVER_MS) this.cover();
      this.paint();
    } else {
      this.paint();
      this.frame = requestAnimationFrame(this.tick);
    }
    return () => {
      cancelAnimationFrame(this.frame);
      window.removeEventListener("resize", this.fit);
      hangarScene.setDeparture(undefined);
      boardScene.setArrival(1);
    };
  }
}

/**
 * The fog wipe from the Hero Select to the map (fog-wipe.ts has the timeline). It covers the whole screen, HUD included, so it is an overlay of the UI layer, like the
 * hangar doors; it drives the walk of the Heroes in the hangar scene and the zoom of the map in the board scene. Reduced motion: no fog, the screen changes at once.
 */
export function FogWipe({ onCovered, onDone, mapReady }: FogWipeProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onCovered, onDone, mapReady });
  callbacks.current = { onCovered, onDone, mapReady };

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!canvas.current || !context || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      callbacks.current.onCovered();
      callbacks.current.onDone();
      return;
    }
    // A seam for the screenshot tool: ?fog-freeze=<progress 0 to 1> stops the wipe there, so a frame of the transition can be looked at.
    return new WipeRun(canvas.current, context, callbacks).start(Number(new URLSearchParams(window.location.search).get("fog-freeze") ?? NaN));
  }, []);

  return <canvas ref={canvas} className="fog-wipe" data-testid="fog-wipe" aria-hidden="true" />;
}
