import { type HeroClass, Visibility } from "game-core";

import { HERO_PROFILES } from "../hangar/hero-select";
import type { MatchView } from "../match/match-view";

/** What the card count panel shows for a Hero the player tapped on the board. */
export interface HeroInspection {
  heroId: string;
  heroClass: HeroClass;
  name: string;
  own: boolean;
  deck: number;
  discard: number;
  exile: number;
  exhausted: boolean;
}

/**
 * The counts of a tapped Hero, or nothing. Own Heroes are always known; an enemy only while it is Visible right now
 * (ADR 0005): a Ghost or an Unknown enemy tells nothing beyond what the board already shows.
 */
export function inspectHero(view: Pick<MatchView, "heroes" | "enemies">, heroId: string): HeroInspection | undefined {
  const own = view.heroes.find((hero) => hero.id === heroId);
  if (own) return { heroId, heroClass: own.heroClass, name: HERO_PROFILES[own.heroClass].name, own: true, deck: own.deckCount, discard: own.discardCount, exile: own.exileCount, exhausted: own.exhausted };
  const enemy = view.enemies.find((hero) => hero.id === heroId);
  if (!enemy || enemy.visibility !== Visibility.Visible) return undefined;
  return { heroId, heroClass: enemy.heroClass, name: HERO_PROFILES[enemy.heroClass].name, own: false, deck: enemy.deckCount, discard: enemy.discardCount, exile: enemy.exileCount, exhausted: enemy.exhausted };
}
