// The Move actions of a Tick: walks, Slow on movers and the Scrap Fields they cross.

import { EventKind, type MatchEvent } from "./events";
import { type ActiveField, areaTiles, type MatchState } from "./match";
import { resolveWalks, slowedDistance } from "../rules/movement";
import { type GridPosition, samePosition } from "../rules/notstrom-map";
import { dealDamage } from "./attacks";

interface Mover {
  heroId: string;
  destination: GridPosition;
  /** Tiles the Move covers at most: the Move distance. */
  distance: number;
}

/**
 * Resolves one Tick of Move actions. Heroes walk through each other, but a Move must end on a free tile; where
 * it stops is decided by `resolveWalks` (ADR 0013). Positions change only after the whole Tick is decided.
 */
export function resolveMoves(match: MatchState, tick: number, movers: Mover[], events: MatchEvent[]): void {
  const slowedIds = useSlowForMoves(match, tick, movers, events);
  const outcomes = resolveWalks(
    new Map(match.heroes.filter((hero) => !hero.exhausted).map((hero) => [hero.id, hero.position])),
    movers.map((mover) => ({ ...mover, distance: slowedIds.has(mover.heroId) ? slowedDistance(mover.distance) : mover.distance })),
    match.grid,
  );
  reportWalkSteps(tick, movers, outcomes, events);
  hurtByScrapFields(match, tick, movers, outcomes, events);
  for (const { heroId } of movers) {
    match.heroes.find((hero) => hero.id === heroId)!.position = { ...outcomes.get(heroId)!.path.at(-1)! };
  }
}

/**
 * A Slowed Hero's Move covers half the distance, rounded down, and that uses the Slow up. A Hero that starts the
 * Move in a Scrap Field is Slowed for it too, without using up a Slow of its own. Returns the ids of the slowed Movers.
 */
function useSlowForMoves(match: MatchState, tick: number, movers: readonly Mover[], events: MatchEvent[]): Set<string> {
  const slowedIds = new Set<string>();
  for (const { heroId } of movers) {
    const hero = match.heroes.find((candidate) => candidate.id === heroId)!;
    const inField = scrapFieldsAt(match, hero.position).length > 0;
    if (hero.slow === 0 && !inField) continue;
    if (hero.slow > 0) hero.slow = 0;
    slowedIds.add(heroId);
    events.push({ kind: EventKind.SlowUsed, tick, heroId });
  }
  return slowedIds;
}

/** The Step and MoveBlocked events of a Tick, one step after the other for all Movers, so their steps interleave. */
function reportWalkSteps(tick: number, movers: readonly Mover[], outcomes: ReturnType<typeof resolveWalks>, events: MatchEvent[]): void {
  const furthest = Math.max(0, ...[...outcomes.values()].map(({ path, blocked }) => path.length - 1 + (blocked ? 1 : 0)));
  for (let step = 1; step <= furthest; step++) {
    for (const { heroId } of movers) {
      const { path, blocked } = outcomes.get(heroId)!;
      if (step < path.length) {
        events.push({ kind: EventKind.Step, tick, heroId, from: { ...path[step - 1]! }, to: { ...path[step]! } });
      } else if (step === path.length && blocked) {
        events.push({ kind: EventKind.MoveBlocked, tick, heroId, from: { ...path[step - 1]! } });
      }
    }
  }
}

/** A Move that starts in, passes or ends in a Scrap Field hurts the Hero once. */
function hurtByScrapFields(match: MatchState, tick: number, movers: readonly Mover[], outcomes: ReturnType<typeof resolveWalks>, events: MatchEvent[]): void {
  for (const { heroId } of movers) {
    const { path } = outcomes.get(heroId)!;
    if (path.length < 2) continue;
    const field = path.flatMap((tile) => scrapFieldsAt(match, tile))[0];
    const caster = field && match.heroes.find((hero) => hero.id === field.casterId);
    if (!field || !caster) continue;
    const first = events.length;
    dealDamage(match, tick, events, { source: caster, target: match.heroes.find((hero) => hero.id === heroId)!, damage: field.damage, crossfire: false });
    for (const event of events.slice(first)) if (event.kind === EventKind.AttackHit) event.card = field.card;
  }
}

/** The Scrap Fields that cover a tile. */
function scrapFieldsAt(match: MatchState, tile: GridPosition): ActiveField[] {
  return match.scrapFields.filter((field) => areaTiles(match.grid, field.center, field.size).some((covered) => samePosition(covered, tile)));
}
