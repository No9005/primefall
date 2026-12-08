// Persists the running match in localStorage. Storage can be missing or full (private mode, quotas):
// every failure is swallowed so the game itself never breaks.

import { HeroClass, type SeatId } from "game-core";
import { type LocalSeatMatch, restoreLocalSeatMatch } from "game-core/local-host";
import { aiPlanner } from "./ai-planner";

const STORAGE_KEY = "primefall.match";
/**
 * The Seat of the human in the saved match, stored next to the snapshot.
 * @internal Exported for its test.
 */
export const SEAT_STORAGE_KEY = "primefall.seat";
/**
 * The class of the Own Hero in a match saved before Seats existed. Only read, to find that save's Seat; a save without it is a Bruiser save.
 * @internal Exported for its test.
 */
export const LEGACY_OWN_HERO_STORAGE_KEY = "primefall.ownHero";

const DEFAULT_OWN_HERO = HeroClass.Bruiser;

/** The Own Hero a start parameter names (`?hero=controller`); anything else is the Bruiser. */
export function parseOwnHero(value: string | null | undefined): HeroClass {
  return Object.values(HeroClass).find((heroClass) => heroClass === value) ?? DEFAULT_OWN_HERO;
}

/** Minimal storage surface, so tests can pass a fake. */
type MatchStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): MatchStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function saveMatch(match: LocalSeatMatch, storage: MatchStorage | undefined = defaultStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, match.snapshot());
    storage?.setItem(SEAT_STORAGE_KEY, match.seat);
    storage?.removeItem(LEGACY_OWN_HERO_STORAGE_KEY);
  } catch {
    // Ignored: the match just cannot be resumed.
  }
}

export function clearSavedMatch(storage: MatchStorage | undefined = defaultStorage()): void {
  try {
    storage?.removeItem(STORAGE_KEY);
    storage?.removeItem(SEAT_STORAGE_KEY);
    storage?.removeItem(LEGACY_OWN_HERO_STORAGE_KEY);
  } catch {
    // Ignored.
  }
}

/** The saved match, or undefined if there is none or its schema version differs (a stale one is discarded). */
export function loadSavedMatch(storage: MatchStorage | undefined = defaultStorage()): LocalSeatMatch | undefined {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    if (!text) return undefined;
    const seat = storage?.getItem(SEAT_STORAGE_KEY);
    const own = seat ? { seat: seat as SeatId } : { legacyHeroClass: parseOwnHero(storage?.getItem(LEGACY_OWN_HERO_STORAGE_KEY)) };
    const match = restoreLocalSeatMatch(text, own, aiPlanner);
    if (!match) clearSavedMatch(storage);
    return match;
  } catch {
    return undefined;
  }
}
