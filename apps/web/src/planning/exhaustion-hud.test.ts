import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { exhaustionHud, shouldAutoCommit } from "./exhaustion-hud";
import { PilePanel } from "./PlanningPiles";

describe("exhaustionHud", () => {
  it("a Hero that is not Exhausted shows no skull and nothing is greyed", () => {
    expect(exhaustionHud({ exhausted: false, exhaustedInPlayback: false, animationsQueued: false })).toEqual({ skull: false, greyed: false });
  });

  it("an Exhausted Hero (also from a loaded saved match) shows the skull and greys the HUD at once", () => {
    expect(exhaustionHud({ exhausted: true, exhaustedInPlayback: false, animationsQueued: false })).toEqual({ skull: true, greyed: true });
  });

  it("Exhaustion during the playback waits for the Deck Damage animation to end", () => {
    expect(exhaustionHud({ exhausted: false, exhaustedInPlayback: true, animationsQueued: true })).toEqual({ skull: false, greyed: false });
    expect(exhaustionHud({ exhausted: false, exhaustedInPlayback: true, animationsQueued: false })).toEqual({ skull: true, greyed: true });
  });
});

describe("shouldAutoCommit", () => {
  it("commits for an Exhausted Hero once the skull shows and no Resolution is playing", () => {
    expect(shouldAutoCommit({ exhausted: true, skull: true, playing: false })).toBe(true);
  });

  it("waits for the Deck Damage animations (no skull yet) and for a running Resolution", () => {
    expect(shouldAutoCommit({ exhausted: true, skull: false, playing: false })).toBe(false);
    expect(shouldAutoCommit({ exhausted: true, skull: true, playing: true })).toBe(false);
  });

  it("never commits for a Hero that is not Exhausted", () => {
    expect(shouldAutoCommit({ exhausted: false, skull: false, playing: false })).toBe(false);
  });
});

describe("PilePanel skull", () => {
  it("renders the skull outside the greyed Deck pile, so it stays red and fully visible", () => {
    const html = renderToStaticMarkup(createElement(PilePanel, { deck: 0, discard: 3, exile: 1, opacity: 1, skull: true, greyed: true }));
    const greyedPile = html.match(/<div class="deck-pile exhausted-hud"[^>]*>.*?<\/div>/s)?.[0] ?? "";
    expect(greyedPile).not.toBe("");
    expect(greyedPile).not.toContain("deck-skull");
    expect(html).toContain('data-testid="deck-skull"');
    expect(html.slice(0, html.indexOf("deck-skull"))).not.toContain("piles exhausted-hud");
  });
});
