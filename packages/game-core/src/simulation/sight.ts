// What a Squad sees (ADR 0005): sight range, Line of Sight, revealed areas, and the Ghosts it remembers.

import { HIDDEN_SIGHT_BONUS, SIGHT_RANGE } from "../rules/numbers";
import { HeroClass } from "../rules/cards";
import { SquadId } from "../rules/squads";
import { chebyshevDistance } from "../rules/movement";
import { destroyedCoverTiles, type GridPosition, hasLineOfSight, isWreck, samePosition } from "../rules/notstrom-map";
import type { HeroState, MatchState } from "./match";

/** How many tiles a Hero sees: the Hidden Assassin sees further. */
function sightRange(hero: HeroState): number {
  return SIGHT_RANGE + (hero.hidden > 0 && hero.heroClass === HeroClass.Assassin ? HIDDEN_SIGHT_BONUS : 0);
}

/** Whether a revealed area of the Squad covers the tile; walls and Cover do not matter inside it. */
function isRevealed(match: MatchState, squad: SquadId, tile: GridPosition): boolean {
  return match.revealedAreas.some(
    (area) => area.squad === squad && chebyshevDistance(area.center, tile) <= Math.floor(area.size / 2),
  );
}

/**
 * Whether the Squad sees a tile right now: vision is shared, so one non-Exhausted Hero of the Squad
 * with the tile in sight range and Line of Sight is enough, or a Scout Drone area of the Squad covers it.
 */
export function canSquadSee(match: MatchState, squad: SquadId, tile: GridPosition): boolean {
  return (
    isRevealed(match, squad, tile) ||
    match.heroes.some(
      (hero) =>
        hero.squad === squad &&
        !hero.exhausted &&
        chebyshevDistance(hero.position, tile) <= sightRange(hero) &&
        hasLineOfSight(match.grid, hero.position, tile),
    )
  );
}

/**
 * Whether the Squad sees a Hero right now. A Marked enemy is always seen; a Hidden enemy is not seen even
 * on a tile in sight, except inside a Scout Drone area of the Squad (it stays Hidden, it is only shown);
 * otherwise the Hero is seen when its tile is.
 */
export function canSquadSeeHero(match: MatchState, squad: SquadId, target: HeroState): boolean {
  if (target.squad === squad) return true;
  if (target.marked > 0) return true;
  if (target.hidden > 0) return isRevealed(match, squad, target.position);
  return canSquadSee(match, squad, target.position);
}

/**
 * Updates every Squad's Ghost memory with the enemies it sees right now. Called after every Tick, so an
 * enemy that leaves sight mid-Resolution is remembered where it was last seen.
 */
export function recordSightings(match: MatchState): void {
  const destroyed = destroyedCoverTiles(match.grid);
  for (const squad of [SquadId.Left, SquadId.Right]) {
    const known = match.knownDestroyedCover[squad];
    for (const tile of destroyed) {
      if (!known.some((other) => samePosition(other, tile)) && canSquadSee(match, squad, tile)) {
        known.push(tile);
      }
    }
    // A Squad's own wrecks are known at once, others when seen; a seen wreck that is gone is forgotten.
    const own = (tile: GridPosition) =>
      match.heroes.some((hero) => hero.squad === squad && hero.exhausted && samePosition(hero.position, tile));
    const wrecks = (match.grid.wrecks ?? []).filter((tile) => own(tile) || canSquadSee(match, squad, tile));
    match.knownWrecks[squad] = [
      ...match.knownWrecks[squad].filter((tile) => !canSquadSee(match, squad, tile) || isWreck(match.grid, tile)),
      ...wrecks,
    ].filter((tile, i, all) => all.findIndex((other) => samePosition(other, tile)) === i);
    for (const enemy of match.heroes.filter((hero) => hero.squad !== squad)) {
      if (!canSquadSeeHero(match, squad, enemy)) continue;
      match.ghosts[squad][enemy.id] = {
        position: { ...enemy.position },
        deckCount: enemy.deck.length,
        discardCount: enemy.discard.length,
        exileCount: enemy.exile.length,
        lastSeenRound: match.round,
      };
    }
  }
}

// `roundsLeft` counts the Round being planned: 12 in Round 1, 1 in the last Round, 0 once the match is over.
