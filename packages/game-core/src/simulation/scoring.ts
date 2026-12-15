// Credits from the Zones and the end of the match.

import { CREDITS_TO_WIN, ROUND_LIMIT, TAKEOVER_BONUS_FACTOR, TAKEOVER_COOLDOWN } from "../rules/numbers";
import { EventKind, type MatchEvent } from "./events";
import { SquadId } from "../rules/squads";
import { MatchEndReason } from "./views";
import { type MatchState, zonesOf } from "./match";
import { type GridPosition, samePosition } from "../rules/notstrom-map";

export const SQUADS = [SquadId.Left, SquadId.Right];

const otherSquad = (squad: SquadId) => (squad === SquadId.Left ? SquadId.Right : SquadId.Left);

/**
 * Scores the zones and checks the victory conditions at the end of a Resolution (ADR 0011, ADR 0024).
 * Squad loss is checked first: an Exhausted Squad cannot win on Credits. Sets `match.result` when the match is over.
 */
export function evaluateMatchEnd(match: MatchState, events: MatchEvent[], tick: number): void {
  scoreZones(match, events, tick);

  const deckTotals = {
    [SquadId.Left]: 0,
    [SquadId.Right]: 0,
  };
  for (const hero of match.heroes) deckTotals[hero.squad] += hero.deck.length;
  const classicTotals = {
    scores: { ...match.scores },
    cardTotals: { [SquadId.Left]: cardsNotExiled(match, SquadId.Left), [SquadId.Right]: cardsNotExiled(match, SquadId.Right) },
  };
  const end = (reason: MatchEndReason, winner?: SquadId) => {
    match.result = { ...(winner ? { winner } : {}), reason, round: match.round, deckTotals, ...classicTotals };
  };
  /** The higher score wins; equal scores go to the larger number of cards not in the Exile; still equal is a draw. */
  const winnerOnPoints = (): SquadId | undefined => {
    for (const totals of [match.scores, classicTotals.cardTotals]) {
      if (totals[SquadId.Left] !== totals[SquadId.Right]) return totals[SquadId.Left] > totals[SquadId.Right] ? SquadId.Left : SquadId.Right;
    }
    return undefined;
  };

  const lost = SQUADS.filter((squad) => match.heroes.filter((hero) => hero.squad === squad).every((hero) => hero.exhausted));
  if (lost.length === 2) return end(MatchEndReason.AllHeroesExhausted);
  if (lost.length === 1) return end(MatchEndReason.AllHeroesExhausted, otherSquad(lost[0]!));
  if (SQUADS.some((squad) => match.scores[squad] >= CREDITS_TO_WIN)) return end(MatchEndReason.Credits, winnerOnPoints());
  if (match.round >= ROUND_LIMIT) end(MatchEndReason.RoundLimit, winnerOnPoints());
}

/** The Squad with more Heroes in a zone, or nobody when they are level. */
function zoneController(left: number, right: number): SquadId | undefined {
  if (left > right) return SquadId.Left;
  return right > left ? SquadId.Right : undefined;
}

/** The number of non-Exhausted Heroes of a Squad standing on the given tiles. */
function heroesIn(match: MatchState, squad: SquadId, tiles: readonly GridPosition[]): number {
  return match.heroes.filter(
    (hero) => hero.squad === squad && !hero.exhausted && tiles.some((tile) => samePosition(tile, hero.position)),
  ).length;
}

/**
 * The control of every zone at the end of a Resolution and the Credits it earns. More
 * non-Exhausted Heroes control a zone; equal numbers with at least one each is Contested; an inactive zone
 * has no control and scores nothing.
 */
function scoreZones(match: MatchState, events: MatchEvent[], tick: number): void {
  const factor = match.rules.takeoverBonusFactor ?? TAKEOVER_BONUS_FACTOR;
  const cooldown = match.rules.takeoverCooldown ?? TAKEOVER_COOLDOWN;
  zonesOf(match.grid).forEach((zone, i) => {
    const before = match.zoneControl[i]!.controller;
    const cooling = match.takeoverCooldown[i]! > 0;
    match.takeoverCooldown[i] = Math.max(0, match.takeoverCooldown[i]! - 1);
    if (match.round < zone.unlockRound) {
      match.zoneControl[i] = { contested: false };
      return;
    }
    const left = heroesIn(match, SquadId.Left, zone.tiles);
    const right = heroesIn(match, SquadId.Right, zone.tiles);
    const controller = zoneController(left, right);
    match.zoneControl[i] = controller ? { controller, contested: false } : { contested: left > 0 };
    if (!controller) return;
    match.scores[controller] += zone.value;
    // A takeover is a flip from the enemy's control; Contested or empty before is not one.
    if (before === undefined || before === controller) return;
    const bonus = cooling ? 0 : zone.value * factor;
    if (!cooling) match.takeoverCooldown[i] = cooldown;
    match.scores[controller] += bonus;
    events.push({ kind: EventKind.ZoneTakenOver, tick, heroId: "", squad: controller, zone: i, amount: bonus });
  });
}

/** Cards of the Squad's Heroes that are not in the Exile: Deck, Discard and Hand. */
export const cardsNotExiled =(match: MatchState, squad: SquadId): number =>
  match.heroes.filter((hero) => hero.squad === squad).reduce((sum, hero) => sum + hero.deck.length + hero.discard.length + hero.hand.length, 0);
