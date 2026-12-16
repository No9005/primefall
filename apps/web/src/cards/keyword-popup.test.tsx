import { HERO_DECKS } from "game-core";
import { describe, expect, it } from "vitest";
import { cardTextOf } from "./card-text";
import { HOLD_MS, KEYWORD_EXPLANATIONS, popupPlacement } from "./keyword-popup";

const viewport = { width: 844, height: 390 };
const popup = { width: 260, height: 100 };

describe("the keyword explanations", () => {
  it("cover every keyword that appears in a card text of a Deck", () => {
    for (const deck of Object.values(HERO_DECKS)) {
      for (const card of deck) {
        for (const run of cardTextOf(card).runs) {
          if (typeof run !== "string" && "keyword" in run) expect(KEYWORD_EXPLANATIONS[run.keyword], `${card.name}: ${run.keyword}`).toBeDefined();
        }
      }
    }
  });

  it("have a name, a label and a text each", () => {
    for (const [kind, { name, label, text }] of Object.entries(KEYWORD_EXPLANATIONS)) {
      expect([name, label, text].every((part) => part.length > 0), kind).toBe(true);
    }
  });

  it("holds for 0.35 s before a finger opens one", () => expect(HOLD_MS).toBe(350));
});

describe("popupPlacement", () => {
  it("sits above the keyword, centred on it, with the arrow at the keyword", () => {
    const placement = popupPlacement({ left: 400, top: 250, width: 40, height: 16 }, popup, viewport);
    expect(placement.above).toBe(true);
    expect(placement.top).toBe(250 - 100 - 10);
    expect(placement.left).toBe(420 - 130);
    expect(placement.arrowX).toBe(130);
  });

  it("goes below the keyword when there is no room above", () => {
    const placement = popupPlacement({ left: 400, top: 40, width: 40, height: 16 }, popup, viewport);
    expect(placement.above).toBe(false);
    expect(placement.top).toBe(40 + 16 + 10);
  });

  it("stays inside the screen at both edges and keeps the arrow on the keyword", () => {
    const left = popupPlacement({ left: 2, top: 250, width: 30, height: 16 }, popup, viewport);
    expect(left.left).toBe(8);
    expect(left.arrowX).toBe(16);
    const right = popupPlacement({ left: 820, top: 250, width: 20, height: 16 }, popup, viewport);
    expect(right.left).toBe(844 - 260 - 8);
    expect(right.left + right.arrowX).toBeGreaterThanOrEqual(820);
  });
});
