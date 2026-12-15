// A saved match: the Match State at the start of a Round as text, tagged with a schema version, and the upgrades that let an
// older save resume in the current shape.

import type { HeroClass } from "../rules/cards";
import { recordSightings } from "../simulation/sight";
import { type MatchState, zonesOf } from "../simulation/match";
import { TileKind, withWreck } from "../rules/notstrom-map";
import { type SeatId, seatId, SquadId } from "../rules/squads";

/** Schema version of a saved match; bump it whenever the Match State changes shape. */
export const SNAPSHOT_VERSION = 2;

/** The text of a saved match. */
export function snapshotOf(match: MatchState): string {
  return JSON.stringify({ version: SNAPSHOT_VERSION, match });
}

/** The Match State of a saved match, upgraded to the current shape; undefined if the text is unreadable or has another schema version. */
export function parseSnapshot(snapshot: string): MatchState | undefined {
  try {
    const saved: unknown = JSON.parse(snapshot);
    if (typeof saved !== "object" || saved === null) return undefined;
    const { version, match } = saved as { version?: unknown; match?: Partial<MatchState> };
    // Version 1 is the same shape without rules. A match saved in the removed Attack and Defend mode cannot be resumed.
    if ((match as { mode?: { kind?: string } } | undefined)?.mode?.kind === "attackAndDefend") return undefined;
    if ((version !== SNAPSHOT_VERSION && version !== 1) || typeof match !== "object" || match === null) return undefined;
    if (!Array.isArray(match.heroes) || typeof match.round !== "number" || typeof match.rngState !== "number") return undefined;
    return upgradeSavedMatch(match as MatchState);
  } catch {
    return undefined;
  }
}

/** A match saved when the Drop Point was still called "spawn" stores that name in its grid. */
function withDropPoints(match: MatchState): MatchState {
  const stale = match.grid.tiles.some((line) => line.some((tile) => (tile as string) === "spawn"));
  if (!stale) return match;
  const tiles = match.grid.tiles.map((line) => line.map((tile) => ((tile as string) === "spawn" ? TileKind.DropPoint : tile)));
  return { ...match, grid: { ...match.grid, tiles } };
}

/**
 * A match saved before Exhausted Heroes left Half Cover has no wrecks: every Exhausted Hero in it leaves Half
 * Cover on its tile now, and each Squad knows the wrecks it could have seen.
 */
function upgradeSavedMatch(match: MatchState): MatchState {
  match = withDropPoints(match);
  if (match.rules === undefined) match = { ...match, rules: {} };
  // Matches saved before the Credits start with none.
  if (match.scores === undefined) match = { ...match, scores: { [SquadId.Left]: 0, [SquadId.Right]: 0 }, zoneControl: zonesOf(match.grid).map(() => ({ contested: false })) };
  if (match.takeoverCooldown === undefined) match = { ...match, takeoverCooldown: zonesOf(match.grid).map(() => 0) };
  // Matches saved before Tilly's Scrap have no Scrap Fields and no Scrap.
  if (match.scrapFields === undefined) match = { ...match, scrapFields: [], heroes: match.heroes.map((hero) => ({ ...hero, scrap: false })) };
  if (match.knownWrecks !== undefined) return match;
  const grid = match.heroes.filter((hero) => hero.exhausted).reduce((current, hero) => withWreck(current, hero.position), match.grid);
  const upgraded: MatchState = { ...match, grid, knownWrecks: { [SquadId.Left]: [], [SquadId.Right]: [] } };
  recordSightings(upgraded);
  return upgraded;
}

/** The Left Squad's Seat of the first Hero of `heroClass` (saves made when the Own Hero was told by its class). */
export function legacySeat(match: MatchState, heroClass: HeroClass): SeatId | undefined {
  const index = match.heroes.filter((hero) => hero.squad === SquadId.Left).findIndex((hero) => hero.heroClass === heroClass);
  return index < 0 ? undefined : seatId(SquadId.Left, index as 0 | 1 | 2);
}
