import { HeroClass, MatchEndReason, type MatchResult, SquadId } from "game-core";
import { describe, expect, it } from "vitest";
import { lineupOf, outcomeOf } from "./EndScreen";
import { DOORS_MS, doorLook, drawDoorEffects, PICTURE_MS, SHUT_MS, type DoorCanvas } from "./end-doors";
import { END_SLOTS } from "./end-menu";
import { streakTop } from "../title/title-menu";

const result = (winner: SquadId | undefined): MatchResult => ({
  ...(winner && { winner }),
  reason: MatchEndReason.Credits,
  round: 5,
  deckTotals: { [SquadId.Left]: 0, [SquadId.Right]: 0 },
  scores: { [SquadId.Left]: 0, [SquadId.Right]: 0 },
  cardTotals: { [SquadId.Left]: 0, [SquadId.Right]: 0 },
});

describe("the end screen", () => {
  it("picks Victory, Defeat or Draw from the winner", () => {
    expect(outcomeOf(result(SquadId.Left), SquadId.Left)).toBe("victory");
    expect(outcomeOf(result(SquadId.Right), SquadId.Left)).toBe("defeat");
    expect(outcomeOf(result(undefined), SquadId.Left)).toBe("draw");
  });

  it("puts the Own Hero in the middle", () => {
    const [left, middle, right] = lineupOf([HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin], HeroClass.Assassin);
    expect(middle).toBe(HeroClass.Assassin);
    expect(new Set([left, middle, right]).size).toBe(3);
  });
});

describe("the doors of the transition", () => {
  it("shut in six pictures, meet with sparks and a shake, hold, and open", () => {
    expect(doorLook(0).closed).toBeGreaterThan(0);
    expect(doorLook(0).closed).toBeLessThan(1);
    // The sixth picture is the one in which they meet: the bright seam and the first sparks.
    expect(doorLook(5 * PICTURE_MS + 1)).toMatchObject({ closed: 1, shake: 0, sinceImpact: 0 });
    expect(doorLook(6 * PICTURE_MS + 1)).toMatchObject({ closed: 1, shake: 3, sinceImpact: 1 });
    expect(doorLook(7 * PICTURE_MS + 1).shake).toBe(-2);
    expect(doorLook(SHUT_MS - 1)).toMatchObject({ closed: 1, opened: 0 });
    expect(doorLook(DOORS_MS + 1)).toMatchObject({ closed: 0, opened: 1 });
  });

  it("opens ever further, and the sparks are gone after eleven pictures", () => {
    let last = 0;
    for (let time = 0; time < DOORS_MS; time += 83) {
      const { opened } = doorLook(time);
      expect(opened).toBeGreaterThanOrEqual(last);
      last = opened;
    }
    expect(doorLook(5 * PICTURE_MS + 1).sinceImpact).toBe(0);
    expect(doorLook((5 + 11) * PICTURE_MS + 1).sinceImpact).toBeUndefined();
  });

  it("draw the same sparks every time", () => {
    const paint = (): string[] => {
      const calls: string[] = [];
      const ctx: DoorCanvas = { fillStyle: "", fillRect: (x, y, w, h) => calls.push(`${String(ctx.fillStyle)} ${x} ${y} ${w} ${h}`), clearRect: () => undefined };
      drawDoorEffects(ctx, doorLook(5 * PICTURE_MS + 1), "victory");
      drawDoorEffects(ctx, doorLook(8 * PICTURE_MS + 1), "victory");
      return calls;
    };
    expect(paint().length).toBeGreaterThan(70);
    expect(paint()).toEqual(paint());
  });

  it("let the light leak into the gap only while they open", () => {
    const rects = (time: number): number => {
      let count = 0;
      const ctx: DoorCanvas = { fillStyle: "", fillRect: () => (count += 1), clearRect: () => undefined };
      drawDoorEffects(ctx, { ...doorLook(time), sinceImpact: undefined }, "defeat");
      return count;
    };
    expect(rects(2 * PICTURE_MS)).toBe(0);
    expect(rects(SHUT_MS + 3 * PICTURE_MS)).toBeGreaterThan(0);
    expect(rects(DOORS_MS + PICTURE_MS)).toBe(0);
  });
});

describe("the menu rows", () => {
  it("are at least 50 design pixels high to press, with the pictures inside, and Play Again stands above Menu", () => {
    for (const slot of END_SLOTS) {
      expect(slot.height).toBeGreaterThanOrEqual(50);
      expect(slot.art).toBeLessThanOrEqual(slot.height);
    }
    expect(END_SLOTS[1].top).toBeGreaterThan(END_SLOTS[0].top);
    expect(streakTop(END_SLOTS[0])).toBeCloseTo(162, 5);
  });
});
