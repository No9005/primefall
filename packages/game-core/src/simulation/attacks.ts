// Attacks and the Deck Damage they deal: range, Line of Sight, Cover, bonuses, and the pushes they cause.

import { HALF_COVER_REDUCTION } from "../rules/numbers";
import { type CardDefinition, type CardEffect, effectFor, EffectKind, isAreaAttack } from "../rules/cards";
import { AttackFailReason, EventKind, type MatchEvent } from "./events";
import { canSquadSeeHero } from "./sight";
import { areaTiles, type HeroState, type MatchState, refillDeck } from "./match";
import { chebyshevDistance } from "../rules/movement";
import { coverAgainst, coverAt, CoverKind, destroyCover, type GridPosition, hasLineOfSight, isStepAllowed, samePosition } from "../rules/notstrom-map";
import { tagCardEvents } from "./perceived-events";

/** Slow applied in a Resolution lasts until the end of the next one: that is `duration` Resolutions after this. */
function applySlow(tick: number, source: HeroState, target: HeroState, effect: CardEffect, events: MatchEvent[]): void {
  target.slow = (effect.duration ?? 1) + 1;
  events.push({ kind: EventKind.SlowApplied, tick, heroId: source.id, targetId: target.id });
}

/** Extra damage of every hit on a Marked Hero. */
const MARKED_DAMAGE_BONUS = 1;

/** Per Resolution, per target: the Tick of the last hit by each attacker. Crossfire needs no state between Rounds. */
const hitTicks = new WeakMap<MatchState, Map<string, Map<string, number>>>();

/**
 * Per Resolution, per Hero: Deck Damage that found neither Deck nor Discard to burn, because the last cards were in
 * the Hand. It is paid at the end of the Resolution from the cards the Hero used (see `settleRound`).
 */
export const unpaidDeckDamage = new WeakMap<MatchState, Map<string, number>>();

/**
 * Crossfire: +1 when a different attacker hit this target in the same Tick or the Tick directly before.
 * Records this hit. Hits on allies create no Crossfire; neither does the same attacker twice.
 */
function crossfireBonus(match: MatchState, tick: number, source: HeroState, target: HeroState): number {
  if (source.squad === target.squad) return 0;
  const byTarget = hitTicks.get(match) ?? new Map<string, Map<string, number>>();
  hitTicks.set(match, byTarget);
  const byAttacker = byTarget.get(target.id) ?? new Map<string, number>();
  byTarget.set(target.id, byAttacker);
  const joined = [...byAttacker].some(([attackerId, lastTick]) => attackerId !== source.id && tick - lastTick <= 1);
  byAttacker.set(source.id, tick);
  return joined ? 1 : 0;
}

/** One hit for `dealDamage`: who hits whom for how much, and whether it skips the Shield (`piercing`) or the Crossfire bonus. */
interface DamageHit {
  source: HeroState;
  target: HeroState;
  damage: number;
  piercing?: boolean;
  crossfire?: boolean;
}

/**
 * Crossfire and Marked raise the incoming damage before Shield absorbs. Piercing Damage skips the Shield.
 * Shield absorbs first; the rest is Deck Damage: the top cards, one per point, leave the cycle (Exile) so the
 * damage lasts. When the Deck runs out on the way, the Discard is shuffled into it and the damage goes on.
 * Then the events read: AttackHit (cards burned so far), DeckShuffled, AttackHit (the rest).
 * Damage left when Deck and Discard are both empty is not lost: it is paid from the Hero's used cards at the end of the Resolution.
 */
export function dealDamage(
  match: MatchState,
  tick: number,
  events: MatchEvent[],
  { source, target, damage: baseDamage, piercing = false, crossfire: joinsCrossfire = true }: DamageHit,
): void {
  let crossfire = joinsCrossfire ? crossfireBonus(match, tick, source, target) : 0;
  // Marked: every hit on the Hero deals 1 more damage (Price Tag).
  let marked = target.marked > 0 ? MARKED_DAMAGE_BONUS : 0;
  const incoming = baseDamage + crossfire + marked;
  // Piercing Damage (Crossfire bonus included) leaves the Shield untouched.
  const absorbed = piercing ? 0 : Math.min(target.shield, incoming);
  target.shield -= absorbed;
  let remaining = incoming - absorbed;
  let burned = 0;
  let alreadyAbsorbed = absorbed;
  const reportHit = () => {
    events.push({ kind: EventKind.AttackHit, tick, heroId: source.id, targetId: target.id, absorbed: alreadyAbsorbed, damage: burned, crossfire, ...(marked > 0 ? { marked } : {}) });
    crossfire = 0;
    marked = 0;
    alreadyAbsorbed = 0;
    burned = 0;
  };
  while (remaining > 0) {
    const removed = target.deck.splice(Math.max(0, target.deck.length - remaining));
    target.exile.push(...removed);
    burned += removed.length;
    remaining -= removed.length;
    if (remaining === 0 || target.discard.length === 0) break;
    reportHit();
    events.push({ kind: EventKind.DeckShuffled, tick, heroId: target.id, amount: refillDeck(match, target) });
  }
  if (remaining > 0) {
    const unpaid = unpaidDeckDamage.get(match) ?? new Map<string, number>();
    unpaidDeckDamage.set(match, unpaid);
    unpaid.set(target.id, (unpaid.get(target.id) ?? 0) + remaining);
  }
  reportHit();
  // Damage ends Hidden at once (Vanish).
  if (incoming > 0) endHidden(tick, target, events);
}

/** Names the extra damage of the hit that starts at `first` (the close-range effect), so the playback can label it. */
function flagCloseBonus(events: MatchEvent[], first: number, close: number): void {
  const hit = events.slice(first).find((event) => event.kind === EventKind.AttackHit);
  if (hit !== undefined && close > 0) hit.closeBonus = close;
}

/** Marks the hits from `first` on as reduced by Half Cover, so the playback can show the projectile hitting the wall. */
function flagHalfCover(events: MatchEvent[], first: number): void {
  for (const event of events.slice(first)) if (event.kind === EventKind.AttackHit) event.halfCover = true;
}

/** A Hero stops being Hidden when it attacks or is revealed (Marked). */
function endHidden(tick: number, hero: HeroState, events: MatchEvent[]): void {
  if (hero.hidden === 0) return;
  hero.hidden = 0;
  events.push({ kind: EventKind.HiddenEnded, tick, heroId: hero.id });
}

/** Marked lasts until the end of the next Resolution, like Slow; it also reveals a Hidden Hero. */
function applyMarked(tick: number, source: HeroState, target: HeroState, effect: CardEffect, events: MatchEvent[]): void {
  target.marked = (effect.duration ?? 1) + 1;
  events.push({ kind: EventKind.MarkedApplied, tick, heroId: source.id, targetId: target.id });
  endHidden(tick, target, events);
}

export interface Attack {
  hero: HeroState;
  card: CardDefinition;
  targetId: string;
  /** For an area Attack (Urban Renewal): the tile at the centre. */
  tile?: GridPosition;
}

/**
 * Resolves one Tick of Attacks against the positions at the end of the Tick's movement. Every Attack is
 * checked before any damage is applied, so simultaneous Attacks all resolve, even between Heroes that
 * lose their last card in this Tick. A failed Attack (Range, Line of Sight, Exhausted target) does nothing.
 */
export function resolveAttacks(match: MatchState, tick: number, attacks: Attack[], events: MatchEvent[]): void {
  // A Hidden Hero that attacks stops being Hidden, but its Hidden state counts for this very Attack (sight, Range, bonus).
  const hiddenAttackers = new Set(attacks.filter(({ hero }) => hero.hidden > 0).map(({ hero }) => hero.id));
  const areaAttacks = attacks.filter(({ card }) => isAreaAttack(card));
  const aimed = attacks.filter(({ card }) => !isAreaAttack(card)).flatMap((attack) =>
    attack.card.effects.some(({ kind }) => kind === EffectKind.AttackTwice) ? [attack, attack] : [attack],
  );
  const reasons = aimed.map(({ hero, card, targetId }) => {
    const target = match.heroes.find((candidate) => candidate.id === targetId);
    return target ? attackMissReason(match, hiddenAttackers, hero, card, target) : AttackFailReason.NotVisible;
  });
  // Attacking gives away a Hidden Hero, whether or not the Attack lands.
  for (const { hero } of attacks) endHidden(tick, hero, events);
  const landed = aimed.filter(({ hero, card, targetId }, index) => {
    const reason = reasons[index];
    if (reason) {
      const first = events.length;
      events.push({ kind: EventKind.AttackFailed, tick, heroId: hero.id, targetId, reason });
      tagCardEvents(match, events, first, { caster: hero, card });
    }
    return reason === undefined;
  });
  for (const attack of landed) resolveLandedAttack(match, tick, events, attack, hiddenAttackers);
  // Area Attacks come after the other damage of the Tick, so Cover they destroy still protected against it.
  for (const attack of areaAttacks) {
    const first = events.length;
    resolveAreaAttack(match, tick, attack, events);
    tagCardEvents(match, events, first, { caster: attack.hero, card: attack.card, tile: attack.tile });
  }
}

/** Out of Range, beyond a far shot that is not usable (Hidden Hero or Marked target), or inside the minimum Range. */
function rangeFailureOf(card: CardDefinition, distance: number, farShotUsable: boolean): AttackFailReason | undefined {
  if (distance > (card.range ?? 0)) return AttackFailReason.OutOfRange;
  const far = card.effects.find(({ kind }) => kind === EffectKind.FarShot);
  if (far && distance > (far.amount ?? 0) && !farShotUsable) return AttackFailReason.OutOfRange;
  return distance < (card.minRange ?? 0) ? AttackFailReason.TooClose : undefined;
}

/** The first check an Attack on `target` fails, in the order of ADR 0013; visibility is only asked of a Declared Target. */
function attackMissReason(match: MatchState, hiddenAttackers: ReadonlySet<string>, hero: HeroState, card: CardDefinition, target: HeroState): AttackFailReason | undefined {
  if (target.squad === hero.squad) return AttackFailReason.NotVisible;
  if (!canSquadSeeHero(match, hero.squad, target)) return AttackFailReason.NotVisible;
  if (target.exhausted) return AttackFailReason.TargetExhausted;
  const distance = chebyshevDistance(hero.position, target.position);
  const farShotUsable = hiddenAttackers.has(hero.id) || target.marked > 0;
  const rangeFailure = rangeFailureOf(card, distance, farShotUsable);
  if (rangeFailure) return rangeFailure;
  const ignoresCover = card.effects.some(({ kind }) => kind === EffectKind.IgnoreCover);
  if (!hasLineOfSight(match.grid, hero.position, target.position, ignoresCover)) return AttackFailReason.NoLineOfSight;
  if (!ignoresCover && coverAgainst(match.grid, hero.position, target.position) === CoverKind.Full) return AttackFailReason.FullCover;
  return undefined;
}

/** An aimed Attack that passed every check: the damage (Half Cover, close range and far shot change it), then Slow, Marked and Knockback. */
function resolveLandedAttack(match: MatchState, tick: number, events: MatchEvent[], { hero, card, targetId }: Attack, hiddenAttackers: ReadonlySet<string>): void {
  const first = events.length;
  const target = match.heroes.find((candidate) => candidate.id === targetId)!;
  const distance = chebyshevDistance(hero.position, target.position);
  const ignoresCover = card.effects.some(({ kind }) => kind === EffectKind.IgnoreCover);
  const halfCover =
    coverAgainst(match.grid, hero.position, target.position) === CoverKind.Half && !ignoresCover;
  const { damage, closeBonus } = attackDamage(hero, card, distance, hiddenAttackers.has(hero.id));
  const incoming = Math.max(0, damage - (halfCover ? HALF_COVER_REDUCTION : 0));
  const piercing = card.effects.some(({ kind }) => kind === EffectKind.PiercingDamage);
  dealDamage(match, tick, events, { source: hero, target, damage: incoming, piercing });
  if (halfCover && damage > 0) flagHalfCover(events, first);
  flagCloseBonus(events, first, closeBonus);
  for (const effect of card.effects.filter(({ kind }) => kind === EffectKind.ApplySlow)) {
    applySlow(tick, hero, target, effect, events);
  }
  for (const effect of card.effects.filter(({ kind }) => kind === EffectKind.ApplyMarked)) {
    applyMarked(tick, hero, target, effect, events);
  }
  for (const effect of card.effects.filter(({ kind }) => kind === EffectKind.Knockback)) {
    pushAway(match, tick, events, { caster: hero, target, distance: effect.amount ?? 0 });
  }
  tagCardEvents(match, events, first, { caster: hero, card });
}

/** The damage of an Attack before Cover and Shield: the card's damage plus the close range bonus and, for a Hidden Hero shooting beyond the normal Range, +1. */
function attackDamage(hero: HeroState, card: CardDefinition, distance: number, hidden: boolean): { damage: number; closeBonus: number } {
  const damageEffect = effectFor(card.effects.find(({ kind }) => kind === EffectKind.Damage)!, hero.scrap);
  const closeRange = card.effects.find(({ kind }) => kind === EffectKind.CloseRangeBonus);
  const closeBonus = distance === 1 ? (closeRange?.amount ?? 0) : 0;
  const far = card.effects.find(({ kind }) => kind === EffectKind.FarShot);
  const farBonus = far && distance > (far.amount ?? 0) && hidden ? 1 : 0;
  return { damage: (damageEffect.amount ?? 0) + closeBonus + farBonus, closeBonus };
}

/**
 * Urban Renewal on a tile: needs Range, no Line of Sight (it is thrown). Every Hero in the area takes the damage, allies
 * and the caster included, whatever Cover it stands behind; then all Cover in the area is destroyed. A card that
 * destroyed Cover gives its Hero Scrap for the rest of the Round.
 */
function resolveAreaAttack(match: MatchState, tick: number, { hero, card, tile }: Attack, events: MatchEvent[]): void {
  if (!tile || chebyshevDistance(hero.position, tile) > (card.range ?? 0)) {
    events.push({ kind: EventKind.AttackFailed, tick, heroId: hero.id, reason: AttackFailReason.OutOfRange });
    return;
  }
  const blast = card.effects.find(({ kind }) => kind === EffectKind.AreaDamage)!;
  const tiles = areaTiles(match.grid, tile, blast.size ?? 1);
  events.push({ kind: EventKind.AreaBlasted, tick, heroId: hero.id, to: { ...tile }, amount: blast.size ?? 1 });
  for (const target of match.heroes) {
    if (target.exhausted || !tiles.some((covered) => samePosition(covered, target.position))) continue;
    dealDamage(match, tick, events, { source: hero, target, damage: blast.amount ?? 0 });
  }
  let destroyed = 0;
  for (const covered of tiles) {
    if (coverAt(match.grid, covered) === CoverKind.None) continue;
    destroyCoverAt(match, tick, hero, covered, events);
    destroyed++;
  }
  if (destroyed > 0 && !hero.scrap) {
    hero.scrap = true;
    events.push({ kind: EventKind.ScrapGained, tick, heroId: hero.id, to: { ...tile } });
  }
}

/** Destroys the Cover (Half or Full, Placed or original) on a tile; does nothing on a tile without Cover. */
function destroyCoverAt(match: MatchState, tick: number, hero: HeroState, tile: GridPosition, events: MatchEvent[]): void {
  if (coverAt(match.grid, tile) === CoverKind.None) return;
  match.grid = destroyCover(match.grid, tile);
  match.placedCover = match.placedCover.filter((placed) => !samePosition(placed.position, tile));
  events.push({ kind: EventKind.CoverDestroyed, tick, heroId: hero.id, to: { ...tile } });
}

/** Moves `target` up to `distance` tiles in `direction`, one event per tile, and stops early at a Wall (or Wall corner), a Full Cover tile, another Hero or the edge of the Grid. */
export function slideHero(
  match: MatchState,
  tick: number,
  events: MatchEvent[],
  { target, direction, distance, casterId }: { target: HeroState; direction: { col: number; row: number }; distance: number; casterId: string },
): void {
  for (let step = 0; step < distance; step++) {
    const to = { col: target.position.col + direction.col, row: target.position.row + direction.row };
    const blocked =
      !isStepAllowed(target.position, to, match.grid) ||
      coverAt(match.grid, to) === CoverKind.Full ||
      match.heroes.some((other) => !other.exhausted && samePosition(other.position, to));
    if (blocked) return;
    events.push({ kind: EventKind.Pull, tick, heroId: target.id, from: { ...target.position }, to, casterId });
    target.position = to;
  }
}

/** Knockback: `target` is pushed up to `distance` tiles directly away from `caster`, and stops like a pulled Hero does. */
function pushAway(match: MatchState, tick: number, events: MatchEvent[], { caster, target, distance }: { caster: HeroState; target: HeroState; distance: number }): void {
  if (target.exhausted) return;
  const direction = { col: Math.sign(target.position.col - caster.position.col), row: Math.sign(target.position.row - caster.position.row) };
  slideHero(match, tick, events, { target, direction, distance, casterId: caster.id });
}
