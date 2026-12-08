// AI Styles and Squad roles (GLOSSARY): the weights a Hero scores tiles and Rounds with.

import { HeroClass } from "../rules/cards";
import { SquadId } from "../rules/squads";
import type { SquadView } from "../simulation/views";

/**
 * The weights of the scoring: the single default AI Style. Each consideration is a count or a share (0 to 1)
 * times its weight. Progress dominates on purpose: one step closer to the Zone beats everything else except a real
 * flank or a Full Cover, so Squads cannot stand off for ever.
 */
export const AI_WEIGHTS = {
  /** Per step closer to the objective (the zone that scores most). */
  progress: 10,
  /** Ending in Cover while a Visible enemy is near: Full Cover 1, Half Cover 0.5. */
  cover: 8,
  /** Per Visible enemy that could hit the tile this Round, before Cover. */
  danger: 6,
  /** A tile beside a Visible enemy (not straight in front) that few enemies can hit. */
  flank: 7,
  /** Per Squad mate ending within one tile, and per Squad mate ending in the same row. */
  spreadClose: 5,
  spreadLine: 2,
  /** Keeping a Visible enemy in Range from the end tile (the Hero can shoot it). */
  keepShot: 3,
  /** Per remembered (Ghost) enemy that could hit the tile from where it was last seen, before Cover and age. */
  ghostDanger: 4,
  /** Aiming at an enemy a Squad mate attacks in the same Tick or the Tick before or after (Crossfire needs consecutive Ticks). */
  focus: 5,
  /**
   * The lookahead's value of a simulated Round (`evaluateRound`), own minus enemy: per Credit (or Prime Zone
   * progress), per point of zone value controlled, per card not in the Exile, per Hero in Cover; minus per enemy that
   * can hit a Hero; plus for winning the match.
   */
  evalPoints: 10,
  evalZones: 4,
  evalCards: 1.5,
  evalCover: 1,
  evalDanger: 2,
  evalWin: 1000,
};

export type AiWeights = typeof AI_WEIGHTS;

/** AI Styles (GLOSSARY): a named set of multipliers on `AI_WEIGHTS`. Progress is never scaled, so every style heads for the Zone. */
export enum AiStyle {
  Balanced = "balanced",
  Aggressive = "aggressive",
  Defensive = "defensive",
  Flanker = "flanker",
}

type WeightScale = Partial<Record<keyof AiWeights, number>>;

const STYLE_SCALES: Record<AiStyle, WeightScale> = {
  [AiStyle.Balanced]: {},
  [AiStyle.Aggressive]: { danger: 0.2, ghostDanger: 0.2, cover: 0.3, keepShot: 2.5 },
  [AiStyle.Defensive]: { danger: 1.5, ghostDanger: 1.5, cover: 1.6, flank: 0.5 },
  [AiStyle.Flanker]: { flank: 1.4, spreadLine: 4, spreadClose: 3, keepShot: 0.5 },
};

export const AI_STYLES = Object.values(AiStyle);

/** The AI Style of a Squad: a pure function of the match seed and the Squad, so the same seed always gives the same Styles. */
export function aiStyleFor(seed: number, squad: SquadId): AiStyle {
  let h = Math.imul((seed >>> 0) ^ (squad === SquadId.Left ? 0x9e3779b9 : 0x85ebca6b), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return AI_STYLES[(h >>> 0) % AI_STYLES.length]!;
}

/**
 * What a Hero does for its Squad. A role only shifts weights; it never fixes a path, the goal stays the objective.
 */
export enum SquadRole {
  /** Goes at the Zone head-on: danger counts less. */
  Breaker = "breaker",
  /** Takes the flank. */
  Flanker = "flanker",
  /** Takes Cover beside the Zone. */
  Anchor = "anchor",
  /** No role (a lone Hero). */
  None = "none",
}

const ROLE_SCALES: Record<SquadRole, WeightScale> = {
  [SquadRole.Breaker]: { danger: 0.3, ghostDanger: 0.3, cover: 0.3, flank: 0.5, spreadClose: 0.5 },
  [SquadRole.Flanker]: { spreadLine: 2, cover: 0.5 },
  [SquadRole.Anchor]: { cover: 2, danger: 1.5, flank: 0.3 },
  [SquadRole.None]: {},
};

const CLASS_ROLE: Record<HeroClass, SquadRole> = {
  [HeroClass.Bruiser]: SquadRole.Breaker,
  [HeroClass.Assassin]: SquadRole.Flanker,
  [HeroClass.Controller]: SquadRole.Anchor,
};

/**
 * The Squad coordinator: a role for each Hero to plan from its class and the situation (a Hero alone has no one to coordinate with).
 */
export function assignRoles(view: SquadView, heroIds: readonly string[]): Map<string, SquadRole> {
  const living = view.heroes.filter((hero) => !hero.exhausted);
  return new Map(
    living
      .filter((hero) => heroIds.includes(hero.id))
      .map((hero) => [hero.id, living.length < 2 ? SquadRole.None : (CLASS_ROLE[hero.heroClass] ?? SquadRole.None)]),
  );
}

/**
 * The weights a Hero scores with: the base weights scaled by the Squad's Style, then by the Hero's role.
 */
export function weightsFor(style: AiStyle, role: SquadRole): AiWeights {
  const scaled = { ...AI_WEIGHTS };
  for (const scale of [STYLE_SCALES[style], ROLE_SCALES[role]]) {
    for (const key of Object.keys(scale) as (keyof AiWeights)[]) scaled[key] *= scale[key]!;
  }
  return scaled;
}
