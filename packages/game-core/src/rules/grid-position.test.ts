import { describe, expect, it } from "vitest";
import { positionKey, samePosition } from "./notstrom-map";

describe("grid position helpers", () => {
  it("treats two positions as the same tile only when column and row both match", () => {
    expect(samePosition({ col: 3, row: 7 }, { col: 3, row: 7 })).toBe(true);
    expect(samePosition({ col: 3, row: 7 }, { col: 7, row: 3 })).toBe(false);
    expect(samePosition({ col: 3, row: 7 }, { col: 3, row: 8 })).toBe(false);
  });

  it("keys a position as column and row, so equal tiles share one key in a set", () => {
    expect(positionKey({ col: 12, row: 4 })).toBe("12,4");
    const tiles = new Set([{ col: 1, row: 21 }, { col: 12, row: 1 }, { col: 1, row: 21 }].map(positionKey));
    expect([...tiles]).toEqual(["1,21", "12,1"]);
  });
});
