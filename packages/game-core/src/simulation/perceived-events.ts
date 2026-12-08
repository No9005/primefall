// Which Squad perceives which event of the Resolution, and what of it a Squad may not see.

import type { CardDefinition } from "../rules/cards";
import { AttackFailReason, EventKind, type MatchEvent } from "./events";
import { SquadId } from "../rules/squads";
import { canSquadSee, canSquadSeeHero } from "./sight";
import { type HeroState, type MatchState } from "./match";
import { chebyshevDistance } from "../rules/movement";
import type { GridPosition } from "../rules/notstrom-map";
import type { ResolutionResult } from "./resolution";
import { SQUADS } from "./scoring";

export type WithheldField = "from" | "to" | "casterId";

/** The events a card causes carry its name (not Steps, shuffles or the end of Hidden). */
const CARD_EVENT_KINDS: ReadonlySet<EventKind> = new Set([
  EventKind.AttackHit, EventKind.AttackFailed, EventKind.SlowApplied, EventKind.MarkedApplied, EventKind.HiddenGained,
  EventKind.CoverPlaced, EventKind.CoverDestroyed, EventKind.AreaRevealed,
  EventKind.FieldPlaced, EventKind.AreaBlasted, EventKind.ShieldGained, EventKind.Pull, EventKind.Charged,
]);

/**
 * Marks the events from index `first` on as caused by `card`. Attack events also get the Range between the
 * attacker and the target Hero (or the targeted tile), which tells a Long Shot from a normal shot.
 */
export function tagCardEvents(
  match: MatchState,
  events: MatchEvent[],
  first: number,
  { caster, card, tile }: { caster: HeroState; card: CardDefinition; tile?: GridPosition },
): void {
  for (const event of events.slice(first)) {
    if (!CARD_EVENT_KINDS.has(event.kind)) continue;
    event.card = card.name;
    if (event.kind !== EventKind.AttackHit && event.kind !== EventKind.AttackFailed) continue;
    // A miss on a target the Squad cannot see must not reveal how far away it stands.
    if (event.reason === AttackFailReason.NotVisible) continue;
    const target = match.heroes.find((hero) => hero.id === event.targetId);
    const aimedAt = target?.position ?? tile;
    if (aimedAt) event.distance = chebyshevDistance(caster.position, aimedAt);
    if (tile) event.tile = { ...tile };
  }
}

/**
 * What a Squad that perceives a Pull must not learn from it (judged at the end of the Tick, like `perceivers`): a tile it
 * does not see (not for its own pulled Hero) and the Hero that pulled when it does not see that Hero. So a Squad that
 * sees only where an enemy ended up learns that, and not where it stood or from which side it came, and a Squad whose
 * Hero is pulled by an enemy it cannot see learns that it was pulled, not by whom.
 */
export function withheldFields(match: MatchState, events: readonly MatchEvent[], perceivedBy: readonly (readonly SquadId[])[], first: number): Record<number, Partial<Record<SquadId, readonly WithheldField[]>>> {
  const result: Record<number, Partial<Record<SquadId, readonly WithheldField[]>>> = {};
  events.forEach((event, index) => {
    if (index < first || event.kind !== EventKind.Pull) return;
    const pulled = match.heroes.find((hero) => hero.id === event.heroId);
    const caster = match.heroes.find((hero) => hero.id === event.casterId);
    for (const squad of perceivedBy[index]!) {
      const fields: WithheldField[] = [];
      // A Squad always sees where its own Hero is pulled; it may still not see who pulls it.
      if (pulled?.squad !== squad) {
        if (event.from && !canSquadSee(match, squad, event.from)) fields.push("from");
        if (event.to && !canSquadSee(match, squad, event.to)) fields.push("to");
      }
      if (caster && caster.squad !== squad && !canSquadSeeHero(match, squad, caster)) fields.push("casterId");
      if (fields.length > 0) (result[index] ??= {})[squad] = fields;
    }
  });
  return result;
}

/** Which Squads perceive the events from `first` on, judged by the current positions (see `getSquadEvents`). */
export function perceivers(match: MatchState, events: readonly MatchEvent[], first: number): SquadId[][] {
  return events.slice(first).map((event) => {
    if (event.kind === EventKind.ZoneTakenOver) return [...SQUADS];
    // Only the attacker's Squad learns that a shot at an unseen target missed.
    if (event.reason === AttackFailReason.NotVisible) {
      return SQUADS.filter((squad) => match.heroes.some((hero) => hero.id === event.heroId && hero.squad === squad));
    }
    const involved = [event.heroId, event.targetId].flatMap((id) => match.heroes.filter((hero) => hero.id === id));
    const tiles = [event.from, event.to, ...involved.map((hero) => hero.position)].filter((tile) => tile !== undefined);
    // Seeing a tile does not reveal what a Hidden enemy does on it.
    return SQUADS.filter(
      (squad) =>
        involved.some((hero) => hero.squad === squad) ||
        (involved.every((hero) => canSquadSeeHero(match, squad, hero) || hero.hidden === 0) &&
          tiles.some((tile) => canSquadSee(match, squad, tile))),
    );
  });
}

/**
 * The events a Squad may perceive; the only source of events for a client, so hidden information never
 * has to be removed in the UI. A Squad perceives an event when one of its own Heroes is involved (it acts
 * or is the target), or when it sees, at the end of the event's Tick, a tile the event touched: the tiles
 * a Hero stepped from or to, and where the acting and the targeted Hero stand. Being attacked by an
 * enemy out of sight therefore reveals which Hero attacked, but not where it stands.
 */
export function getSquadEvents(squad: SquadId, resolution: ResolutionResult): MatchEvent[] {
  return structuredClone(
    resolution.events.flatMap((event, i) => {
      if (!resolution.perceivedBy[i]!.includes(squad)) return [];
      const withheld = resolution.withheld[i]?.[squad] ?? [];
      if (withheld.length === 0) return [event];
      const shown = { ...event };
      for (const field of withheld) delete shown[field];
      return [shown];
    }),
  );
}
