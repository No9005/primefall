// The sounds of the Contract Terminal (ContractTerminal.tsx). An old heavy teletype and big mechanical keys: the banner rings, the monitor rises and powers on, the tube
// hums under the screens, a bar of light rolls over the glass, and every key press is one typebar. Which file is which is in the `ui` part of the map manifest.

import { type RefObject, useEffect } from "react";
import { gameAudio } from "../audio/audio";
import type { MonitorState } from "./use-terminal";

/**
 * The title of the banner blinks three times; each blink rings once, as the title comes back on (the blink is 500 ms long, from the moment the banner opens).
 * @internal Exported for its test.
 */
export const PING_AT_MS = [500, 1000, 1500] as const;
/**
 * The tube lights this long after the monitor began to rise: when it stands.
 * @internal Exported for its test.
 */
export const POWER_ON_AFTER_RISE_MS = 600;
/**
 * The rolling bar of the glass starts its trip every 7 s (`ct-roll`); its sound comes this long after the start.
 * @internal Exported for its test.
 */
export const ROLL_EVERY_MS = 7000;
/** @internal Exported for its test. */
export const ROLL_AFTER_START_MS = 500;
/** The ready signal: the click, then the bell. */
const BELL_AFTER_CLICK_MS = 170;

/**
 * How long until the rolling bar's next sound, when its animation is `barMs` into the cycle (0 to 7000 ms; further is the same cycle again).
 * @internal Exported for its test.
 */
export function rollDelayMs(barMs: number): number {
  const wait = (ROLL_AFTER_START_MS - barMs) % ROLL_EVERY_MS;
  return wait < 0 ? wait + ROLL_EVERY_MS : wait;
}

/** The ready signal of a Seat that signs and of the host who takes the contract: a heavy click, then the bell. */
export function playReadySignal(): void {
  gameAudio.playUi("terminalClick");
  gameAudio.playUi("terminalBell", BELL_AFTER_CLICK_MS);
}

/**
 * The sound of the life of the monitor. The banner rings while it blinks; the monitor rises, the tube lights and hums; the bar of light rolls (`bar` is its element, so the
 * sound follows the picture); the tube collapses and the monitor sinks. A terminal that is not animated (reduced motion, automated browsers) has no picture to sound
 * for: only the hum and the keys stay.
 */
export function useTerminalSound(state: MonitorState, animated: boolean, bar: RefObject<HTMLElement | null>): void {
  const { phase } = state;
  const tubeLit = phase === "rising" || phase === "on";

  // The banner is up: it opens with its sound and rings with each blink of the title. Leaving it (also by a click) takes the rest of the rings back.
  useEffect(() => {
    if (!animated || phase !== "banner") return;
    gameAudio.playUi("terminalIncoming");
    const timers = PING_AT_MS.map((atMs) => window.setTimeout(() => gameAudio.playUi("terminalPing"), atMs));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [animated, phase]);

  // The monitor rises with its slide, and the tube lights where it stands.
  useEffect(() => {
    if (!animated || phase !== "rising") return;
    gameAudio.playUi("terminalRise");
    gameAudio.playUi("terminalPowerOn", POWER_ON_AFTER_RISE_MS);
  }, [animated, phase]);

  // The tube hums while it is lit, from the power-on; the bar of light rolls over the glass and sounds 500 ms into every trip (the first one after the hum has begun).
  useEffect(() => {
    if (!tubeLit) return;
    if (!animated) {
      gameAudio.setTerminalHum(true);
      return () => gameAudio.setTerminalHum(false);
    }
    const barMs = bar.current?.getAnimations?.()[0]?.currentTime;
    const humAt = window.setTimeout(() => gameAudio.setTerminalHum(true), POWER_ON_AFTER_RISE_MS);
    let every: number | undefined;
    const firstRoll = window.setTimeout(
      () => {
        gameAudio.playUi("terminalRoll");
        every = window.setInterval(() => gameAudio.playUi("terminalRoll"), ROLL_EVERY_MS);
      },
      POWER_ON_AFTER_RISE_MS + rollDelayMs((typeof barMs === "number" ? barMs : 0) + POWER_ON_AFTER_RISE_MS),
    );
    return () => {
      window.clearTimeout(humAt);
      window.clearTimeout(firstRoll);
      window.clearInterval(every);
      gameAudio.setTerminalHum(false);
    };
  }, [animated, tubeLit, bar]);

  // The tube collapses to a line and a dot, and the monitor sinks (a close, or away after the contract).
  useEffect(() => {
    if (!animated) return;
    if (phase === "off") gameAudio.playUi("terminalPowerOff");
    else if (phase === "sinking") gameAudio.playUi("terminalSink");
  }, [animated, phase]);
}

/** The boot bar and the assign bar each take 1.5 s, and a heavy teletype prints while they fill (`delayMs`: the boot bar fills while the tube lights, so its sound waits for the tube). */
export function useLoadSound(animated: boolean, delayMs = 0): void {
  useEffect(() => {
    if (!animated) return;
    const id = window.setTimeout(() => gameAudio.playUi("terminalLoad"), delayMs);
    return () => window.clearTimeout(id);
  }, [animated, delayMs]);
}
