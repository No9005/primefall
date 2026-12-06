import { describe, expect, it } from "vitest";
import { drawFog, FOG_COVER_MS, FOG_COVER_P, FOG_WIPE_MS, fogClouds, fogVeil, hangarDeparture, mapArrival } from "./fog-wipe";

describe("the fog wipe timeline", () => {
  it("shuts the fog at 52 % of the wipe", () => {
    expect(FOG_COVER_MS).toBe(FOG_WIPE_MS * FOG_COVER_P);
    expect(FOG_COVER_P).toBe(0.52);
  });

  it("lets the Heroes walk during the first half and then stand at the end of their walk", () => {
    expect(hangarDeparture(0).walk).toBe(0);
    expect(hangarDeparture(0.25).walk).toBeCloseTo(0.5);
    expect(hangarDeparture(0.5).walk).toBe(1);
    expect(hangarDeparture(0.52).walk).toBe(1);
  });

  it("pushes the camera in by 10 %, slowly at first, and stops when the fog is shut", () => {
    expect(hangarDeparture(0).zoom).toBe(1);
    expect(hangarDeparture(0.26).zoom).toBeLessThan(1.02);
    expect(hangarDeparture(FOG_COVER_P).zoom).toBeCloseTo(1 + 0.1 * FOG_COVER_P ** 3);
    expect(hangarDeparture(0.9).zoom).toBe(hangarDeparture(FOG_COVER_P).zoom);
  });

  it("brings the map in 12 % too large and ends at exactly its size", () => {
    expect(mapArrival(FOG_COVER_P)).toBeCloseTo(1.12);
    expect(mapArrival(0.76)).toBeGreaterThan(1);
    expect(mapArrival(0.76)).toBeLessThan(1.12);
    expect(mapArrival(1)).toBe(1);
  });

  it("has no fog before and after, and the most when the scene switches", () => {
    expect(fogVeil(0)).toBe(0);
    expect(fogVeil(1)).toBe(0);
    expect(fogVeil(0.5)).toBeGreaterThan(0.7);
    for (const cloud of fogClouds(0)) expect(cloud.alpha).toBeCloseTo(0, 5);
    for (const cloud of fogClouds(1)) expect(cloud.alpha).toBeCloseTo(0, 5);
    expect(Math.max(...fogClouds(0.5).map((cloud) => cloud.alpha))).toBeGreaterThan(0.6);
  });

  it("sweeps the clouds from the left edge to the right edge", () => {
    const early = fogClouds(0.1).map((cloud) => cloud.travel);
    const late = fogClouds(0.7).map((cloud) => cloud.travel);
    early.forEach((travel, index) => expect(late[index]).toBeGreaterThan(travel));
  });
});

describe("drawing the fog", () => {
  function recorder() {
    const calls: string[] = [];
    const gradient = { addColorStop: () => undefined };
    const context = {
      clearRect: () => calls.push("clear"),
      createRadialGradient: () => (calls.push("cloud"), gradient),
      fillRect: () => calls.push("fill"),
      set fillStyle(_value: unknown) {},
      set globalAlpha(_value: number) {},
    } as unknown as CanvasRenderingContext2D;
    return { context, calls };
  }

  it("draws nothing but a clear before the front arrives and after it has gone", () => {
    for (const p of [0, 1]) {
      const { context, calls } = recorder();
      drawFog(context, 844, 390, p);
      expect(calls).toEqual(["clear"]);
    }
  });

  it("draws clouds and the veil at the middle", () => {
    const { context, calls } = recorder();
    drawFog(context, 844, 390, 0.5);
    expect(calls.filter((call) => call === "cloud").length).toBeGreaterThan(5);
    expect(calls[calls.length - 1]).toBe("fill");
  });
});
