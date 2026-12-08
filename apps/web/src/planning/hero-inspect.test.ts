import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SquadId, type SquadView, Visibility } from "game-core";
import { createLocalHost } from "game-core/local-host";
import { describe, expect, it } from "vitest";

import { inspectHero } from "./hero-inspect";
import { HeroInspectPanel } from "./PlanningScreen";

async function view(): Promise<SquadView> {
  return createLocalHost(3).getSquadView(SquadId.Left);
}

/** The view with every enemy shown in the given way (a Ghost keeps the counts it had). */
function withEnemies(base: SquadView, visibility: Visibility): SquadView {
  const enemies = base.enemies.map((enemy) => {
    const seen = { id: enemy.id, heroClass: enemy.heroClass, position: { col: 0, row: 0 }, deckCount: 7, discardCount: 2, exileCount: 1 };
    if (visibility === Visibility.Visible) return { ...seen, visibility, shield: 0, exhausted: false, hidden: false, slowed: false, marked: false, scrap: false };
    if (visibility === Visibility.Ghost) return { ...seen, visibility, lastSeenRound: 1 };
    return { id: enemy.id, heroClass: enemy.heroClass, visibility };
  });
  return { ...base, enemies };
}

describe("inspectHero", () => {
  it("shows the Deck, Discard and Exile counts of an own Hero", async () => {
    const base = await view();
    const own = base.heroes[0]!;
    expect(inspectHero(base, own.id)).toMatchObject({ own: true, deck: own.deckCount, discard: own.discardCount, exile: own.exileCount });
  });

  it("shows the counts of an enemy Hero that is Visible", async () => {
    const base = withEnemies(await view(), Visibility.Visible);
    expect(inspectHero(base, base.enemies[0]!.id)).toMatchObject({ own: false, deck: 7, discard: 2, exile: 1 });
  });

  it("shows nothing for an enemy that is only a Ghost or Unknown: no information the player cannot see now", async () => {
    for (const visibility of [Visibility.Ghost, Visibility.Unknown]) {
      const base = withEnemies(await view(), visibility);
      expect(inspectHero(base, base.enemies[0]!.id)).toBeUndefined();
    }
  });

  it("shows nothing for an id that is no Hero", async () => {
    expect(inspectHero(await view(), "nobody")).toBeUndefined();
  });

  it("the panel names the Hero and shows the three counts, marking an enemy and an Exhausted Hero", () => {
    const html = renderToStaticMarkup(
      createElement(HeroInspectPanel, { inspection: { heroId: "e1", heroClass: "bruiser" as never, name: "Max Overload", own: false, deck: 7, discard: 2, exile: 1, exhausted: true } }),
    );
    expect(html).toContain("hero-inspect enemy");
    expect(html).toContain("Max Overload · EXHAUSTED");
    expect(html).toMatch(/DECK <b>7<\/b>.*DISCARD <b>2<\/b>.*EXILE <b>1<\/b>/);
  });
});
