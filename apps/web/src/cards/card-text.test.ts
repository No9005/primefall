import { HERO_DECKS, HeroClass } from "game-core";
import { describe, expect, it } from "vitest";
import { cardTextOf, type TextRun } from "./card-text";

const STANDARD = ["Walk It Off", "Overtime", "Cannibalize", "Trade-In", "Stakeout", "Smoke Break", "Idle Hands"];

const heroCards = Object.values(HeroClass).flatMap((heroClass) => HERO_DECKS[heroClass]);

function strings(runs: readonly TextRun[]): string[] {
  return runs.map((run) => (typeof run === "string" ? run : "text" in run ? run.text : ""));
}

describe("the text of a card face", () => {
  it("breaks the line of Long Shot where the designed text has a <br>", () => {
    const { runs } = cardTextOf(heroCards.find((card) => card.name === "Long Shot")!);
    const at = runs.findIndex((run) => typeof run === "object" && "lineBreak" in run);
    expect(at).toBeGreaterThan(0);
    expect(runs[at + 1]).toEqual({ keyword: "hid", text: "Hidden" });
  });

  it("shows no markup characters on any card face", () => {
    const cards = [...heroCards, ...STANDARD.map((name) => ({ name, effects: [] }))];
    for (const card of cards) {
      for (const text of strings(cardTextOf(card).runs)) expect(text, card.name).not.toMatch(/[<>]/);
    }
  });
});
