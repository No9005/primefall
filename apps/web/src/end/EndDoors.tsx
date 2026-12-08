import { useEffect, useRef } from "react";
import { gameAudio } from "../audio/audio";
import { DOORS_CLOSE_SOUND_DELAY_MS, DOORS_GRID, DOORS_MS, doorLook, drawDoorEffects, PICTURE_MS, SHUT_MS } from "./end-doors";
import type { EndOutcome } from "./end-scene";
import "./end-doors.css";

/** How long the doors stay shut at most while the end screen is not ready behind them, and how long they wait after it says so (its first picture has to reach the screen). */
const READY_WAIT_MS = 4000;
const READY_SETTLE_MS = 200;

interface EndDoorsProps {
  outcome: EndOutcome;
  /** Called once when the doors are shut and held: the screen behind them may change now. */
  onShut: () => void;
  /** Called when the doors have opened and the overlay can go. */
  onDone: () => void;
  /** Whether the end screen behind the doors has drawn its first picture; the doors open when it has (or after a few seconds). */
  endReady: () => boolean;
}

/**
 * The hangar doors of the transition from the map to an end screen (end-doors.ts has the timeline). They cover the whole screen, HUD included, so they are an overlay of
 * the UI layer and not a scene of the stage. Reduced motion: no doors, the screen changes at once.
 */
export function EndDoors({ outcome, onShut, onDone, endReady }: EndDoorsProps) {
  const root = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const effects = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onShut, onDone, endReady });
  callbacks.current = { onShut, onDone, endReady };

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      callbacks.current.onShut();
      callbacks.current.onDone();
      return;
    }
    const context = effects.current?.getContext("2d");
    // A seam for the screenshot tool: ?doors-freeze=<picture> stops the doors at that picture (12 a second), so a frame of the transition can be looked at.
    const frozen = Number(new URLSearchParams(window.location.search).get("doors-freeze") ?? NaN);
    let time = 0;
    let waited = 0;
    let shut = false;
    let released = false;
    let readySince: number | undefined;
    let last = performance.now();
    let frame = 0;
    const paint = () => {
      const look = doorLook(time);
      if (left.current) left.current.style.transform = `translateX(${(look.closed - 1) * 100}%)`;
      if (right.current) right.current.style.transform = `translateX(${(1 - look.closed) * 100}%)`;
      if (root.current) root.current.style.transform = look.shake === 0 ? "" : `translateY(${(look.shake / DOORS_GRID.height) * 100}dvh)`;
      if (context) drawDoorEffects(context, look, outcome);
    };
    const tick = (now: number) => {
      const delta = Math.min(now - last, 100);
      last = now;
      if (!shut) {
        time += delta;
        if (time >= SHUT_MS) {
          time = SHUT_MS;
          shut = true;
          callbacks.current.onShut();
        }
      } else if (!released) {
        waited += delta;
        if (callbacks.current.endReady()) readySince = (readySince ?? 0) + delta;
        if ((readySince ?? 0) >= READY_SETTLE_MS || waited >= READY_WAIT_MS) {
          released = true;
          gameAudio.playUi("doorsOpen");
        }
      } else {
        time += delta;
      }
      paint();
      if (time >= DOORS_MS) {
        callbacks.current.onDone();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    if (Number.isFinite(frozen)) {
      time = frozen * PICTURE_MS + 1;
      if (time >= SHUT_MS) callbacks.current.onShut();
      paint();
      return;
    }
    paint();
    gameAudio.playUi("doorsClose", DOORS_CLOSE_SOUND_DELAY_MS);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [outcome]);

  return (
    <div ref={root} className="end-doors" data-testid="end-doors" aria-hidden="true">
      <div ref={left} className="end-door end-door-left" style={{ transform: "translateX(-100%)" }}>
        <i />
      </div>
      <div ref={right} className="end-door end-door-right" style={{ transform: "translateX(100%)" }}>
        <i />
      </div>
      <canvas ref={effects} className="end-door-effects" width={DOORS_GRID.width} height={DOORS_GRID.height} />
    </div>
  );
}
