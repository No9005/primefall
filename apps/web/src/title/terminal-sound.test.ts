import { describe, expect, it } from "vitest";
import { PING_AT_MS, POWER_ON_AFTER_RISE_MS, ROLL_AFTER_START_MS, ROLL_EVERY_MS, rollDelayMs } from "./terminal-sound";
import { TERMINAL_TIMING } from "./contract-terminal";

describe("the timing of the sounds of the Contract Terminal", () => {
  it("rings once for each of the three blinks of the banner's title, as the title comes back on", () => {
    // `ct-blink` is 500 ms, three times: the title dims in the second half of each blink and is on again at 500, 1000 and 1500 ms.
    expect(PING_AT_MS).toEqual([500, 1000, 1500]);
  });

  it("lights the tube while the monitor still rises, no later than it stands", () => {
    expect(POWER_ON_AFTER_RISE_MS).toBeLessThanOrEqual(TERMINAL_TIMING.powerOnMs);
  });

  it("sounds the rolling bar 500 ms into each trip, and waits for the next one when that is past", () => {
    expect(rollDelayMs(0)).toBe(ROLL_AFTER_START_MS);
    expect(rollDelayMs(200)).toBe(300);
    expect(rollDelayMs(ROLL_AFTER_START_MS)).toBe(0);
    expect(rollDelayMs(ROLL_AFTER_START_MS + 1)).toBe(ROLL_EVERY_MS - 1);
    // The animation counts on past one trip.
    expect(rollDelayMs(ROLL_EVERY_MS + 200)).toBe(300);
  });
});
