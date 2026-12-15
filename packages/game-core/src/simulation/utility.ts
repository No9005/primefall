// Utility cards: what each effect does, which targets are valid, and the effects that end with the Round.

import { MAX_PLACED_COVER_PER_SQUAD } from "../rules/numbers";
import { type CardDefinition, type CardEffect, CardTarget, effectFor, EffectKind, isPlayableUtility, type PLAYABLE_UTILITY_EFFECTS } from "../rules/cards";
import { EventKind, type MatchEvent } from "./events";
import { canSquadSeeHero } from "./sight";
import { type HeroState, type MatchState } from "./match";
import { chebyshevDistance } from "../rules/movement";
import { coverAt, CoverKind, destroyCover, gridOf, type GridPosition, isStepAllowed, samePosition, stepTowards, tileAt, TileKind, withTile } from "../rules/notstrom-map";
import { slideHero } from "./attacks";

/** Charge: the caster walks up to `distance` tiles toward `target` and stops next to it, or earlier at an obstacle (Step events, like a Move). */
function chargeAt(match: MatchState, tick: number, events: MatchEvent[], { caster, target, distance }: { caster: HeroState; target: HeroState; distance: number }): void {
  for (let step = 0; step < distance && chebyshevDistance(caster.position, target.position) > 1; step++) {
    const to = stepTowards(caster.position, target.position);
    const blocked =
      !isStepAllowed(caster.position, to, match.grid) ||
      coverAt(match.grid, to) === CoverKind.Full ||
      match.heroes.some((other) => other !== caster && !other.exhausted && samePosition(other.position, to));
    if (blocked) break;
    events.push({ kind: EventKind.Step, tick, heroId: caster.id, from: { ...caster.position }, to });
    caster.position = to;
  }
  events.push({ kind: EventKind.Charged, tick, heroId: caster.id, targetId: target.id });
}

interface UtilityUse {
  match: MatchState;
  tick: number;
  card: CardDefinition;
  effect: CardEffect;
  /** The Hero that plays the card. */
  caster: HeroState;
  /** The Hero the card is aimed at: the caster itself or a visible enemy. */
  target: HeroState;
  /** For Site Survey, Temporary Solution and Heavy Metal: the tile aimed at. */
  tile?: GridPosition;
  events: MatchEvent[];
}

/**
 * Puts Cover on a tile without Cover. It stays until destroyed; when the Squad already has the maximum of
 * Placed Cover tiles, its oldest one is removed first (shown as a destroyed Cover).
 */
function placeCover(use: UtilityUse, position: GridPosition, requireEmpty: boolean): void {
  const { match, tick, effect, caster, events } = use;
  const occupied = match.heroes.some((other) => !other.exhausted && samePosition(other.position, position));
  if (tileAt(gridOf(match.grid.map), position) === TileKind.Wall || tileAt(match.grid, position) === undefined || coverAt(match.grid, position) !== CoverKind.None || (requireEmpty && occupied)) {
    events.push({ kind: EventKind.ActionFailed, tick, heroId: caster.id });
    return;
  }
  const own = match.placedCover.filter((placed) => placed.squad === caster.squad);
  if (own.length >= MAX_PLACED_COVER_PER_SQUAD) {
    const oldest = own[0]!;
    match.placedCover = match.placedCover.filter((placed) => placed !== oldest);
    match.grid = destroyCover(match.grid, oldest.position);
    events.push({ kind: EventKind.CoverDestroyed, tick, heroId: caster.id, to: { ...oldest.position } });
  }
  match.placedCover.push({ squad: caster.squad, position: { ...position } });
  match.grid = withTile(match.grid, position, effect.cover === CoverKind.Full ? TileKind.FullCover : TileKind.HalfCover);
  events.push({ kind: EventKind.CoverPlaced, tick, heroId: caster.id, to: { ...position }, ...(effect.cover === CoverKind.Full ? { full: true } : {}) });
}

/** One interpreter per Utility effect kind (ADR 0018); new Utility effects add an entry here. */
const UTILITY_EFFECTS: Record<(typeof PLAYABLE_UTILITY_EFFECTS)[number], (use: UtilityUse) => void> = {
  [EffectKind.GainShield]: ({ tick, effect, caster, target, events }) => {
    const amount = effect.amount ?? 0;
    target.shield += amount;
    events.push({ kind: EventKind.ShieldGained, tick, heroId: target.id, amount, casterId: caster.id });
  },
  // Site Survey: the Squad sees the area for `duration` Resolutions, this one included; range was checked with the target.
  [EffectKind.RevealArea]: ({ match, tick, effect, caster, tile, events }) => {
    const size = effect.size ?? 1;
    if (!tile || tileAt(match.grid, tile) === undefined) {
      events.push({ kind: EventKind.ActionFailed, tick, heroId: caster.id });
      return;
    }
    match.revealedAreas.push({ squad: caster.squad, center: { ...tile }, size, remaining: effect.duration ?? 1 });
    events.push({ kind: EventKind.AreaRevealed, tick, heroId: caster.id, to: { ...tile }, amount: size });
  },
  // Temporary Solution needs an empty tile.
  [EffectKind.PlaceCover]: (use) => {
    if (use.tile) placeCover(use, use.tile, true);
    else use.events.push({ kind: EventKind.ActionFailed, tick: use.tick, heroId: use.caster.id });
  },
  // Heavy Metal: the Scrap Field lasts `duration` Resolutions, this one included; range was checked with the target.
  [EffectKind.ScrapField]: ({ match, tick, card, effect, caster, tile, events }) => {
    const size = effect.size ?? 1;
    if (!tile || tileAt(match.grid, tile) === undefined) {
      events.push({ kind: EventKind.ActionFailed, tick, heroId: caster.id });
      return;
    }
    match.scrapFields.push({ squad: caster.squad, casterId: caster.id, card: card.name, center: { ...tile }, size, remaining: effect.duration ?? 1, damage: effect.amount ?? 0 });
    events.push({ kind: EventKind.FieldPlaced, tick, heroId: caster.id, to: { ...tile }, amount: size });
  },
  // Pull: the enemy slides toward the caster. Charge: the caster gains its Shield first, then closes in.
  [EffectKind.Pull]: ({ match, tick, effect, caster, target, events }) => {
    const direction = {
      col: Math.sign(caster.position.col - target.position.col),
      row: Math.sign(caster.position.row - target.position.row),
    };
    slideHero(match, tick, events, { target, direction, distance: effect.amount ?? 0, casterId: caster.id });
  },
  [EffectKind.Charge]: ({ match, tick, effect, caster, target, events }) => {
    const shield = effect.shield ?? 0;
    if (shield > 0) {
      caster.shield += shield;
      events.push({ kind: EventKind.ShieldGained, tick, heroId: caster.id, amount: shield, casterId: caster.id });
    }
    chargeAt(match, tick, events, { caster, target, distance: effect.amount ?? 0 });
  },
  // Vanish: Hidden wherever the Hero stands.
  [EffectKind.BecomeHidden]: ({ tick, effect, caster, events }) => {
    caster.hidden = effect.duration ?? 1;
    events.push({ kind: EventKind.HiddenGained, tick, heroId: caster.id });
  },
};

/** Whether a Utility card may be played on `target` (or on `tile`), by what the card aims at. */
function isValidUtilityTarget(
  match: MatchState,
  { caster, card, target, tile, ghostTile }: { caster: HeroState; card: CardDefinition; target: HeroState | undefined; tile: GridPosition | undefined; ghostTile: GridPosition | undefined },
): boolean {
  // Site Survey, Temporary Solution and Heavy Metal reach as far as the card's Range (no Line of Sight needed).
  const inCardRange = (position: GridPosition | undefined) =>
    position !== undefined && chebyshevDistance(caster.position, position) <= (card.range ?? Infinity);
  const livingEnemy = target !== undefined && !target.exhausted && target.squad !== caster.squad;
  switch (card.target) {
    case CardTarget.VisibleEnemy:
      return livingEnemy && canSquadSeeHero(match, caster.squad, target) && (card.range === undefined || inCardRange(target.position));
    // A Ghost counts while the enemy still stands on the tile where the Squad last saw it (the memory of the Resolution's start).
    case CardTarget.VisibleOrGhostEnemy:
      return (
        livingEnemy &&
        (canSquadSeeHero(match, caster.squad, target) || (ghostTile !== undefined && samePosition(target.position, ghostTile))) &&
        inCardRange(target.position)
      );
    case CardTarget.SelfHero:
      return target === caster;
    // A card aimed at a tile or an area is confirmed on the caster itself.
    default:
      return target === caster && inCardRange(tile);
  }
}

/**
 * Plays a Utility card in its Tick. The target must be the caster (self cards) or another, not yet
 * Exhausted Hero of the same Squad (ally cards); otherwise the action fails without effect.
 */
export function resolveUtility(
  match: MatchState,
  tick: number,
  events: MatchEvent[],
  { caster, card, targetId, tile, ghostTile }: { caster: HeroState; card: CardDefinition; targetId: string; tile: GridPosition | undefined; ghostTile: GridPosition | undefined },
): void {
  const target = match.heroes.find((candidate) => candidate.id === targetId);
  if (!isValidUtilityTarget(match, { caster, card, target, tile, ghostTile }) || !isPlayableUtility(card)) {
    events.push({ kind: EventKind.ActionFailed, tick, heroId: caster.id });
    return;
  }
  for (const effect of card.effects) {
    UTILITY_EFFECTS[effect.kind as (typeof PLAYABLE_UTILITY_EFFECTS)[number]]({
      match, tick, card, effect: effectFor(effect, caster.scrap), caster, target: target!, tile, events,
    });
  }
}

/** Ends one Resolution for revealed areas and Scrap Fields (Placed Cover does not expire). */
export function expireTemporaryEffects(match: MatchState): void {
  for (const area of match.revealedAreas) area.remaining -= 1;
  match.revealedAreas = match.revealedAreas.filter((area) => area.remaining > 0);
  for (const field of match.scrapFields) field.remaining -= 1;
  match.scrapFields = match.scrapFields.filter((field) => field.remaining > 0);
}
