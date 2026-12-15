// AI planning (ADR 0017, ADR 0018). A pure, deterministic function from a Squad View to a Squad Plan.
// It only ever sees the Squad View, so it cannot read enemy Hands or unseen Heroes: no cheating.
// The planner looks one Round ahead: greedy candidate plans (greedy.ts) are played through the real Resolution
// against likely enemy replies, in worlds imagined for the enemies it cannot see.

import { matchFromSquadView } from "./world";
import { buildSquadView } from "../simulation/build-views";
import { type HeroState, type MatchState, seededHash, zonesOf } from "../simulation/match";
import { cardsNotExiled } from "../simulation/scoring";
import { resolveRound } from "../simulation/resolution";
import { SquadId } from "../rules/squads";
import { type SquadView, Visibility } from "../simulation/views";
import { chebyshevDistance } from "../rules/movement";
import type { SquadPlan } from "../simulation/plan";
import { coverAt, CoverKind, findTiles, type GridPosition, positionKey, tileAt, TileKind } from "../rules/notstrom-map";
import { AI_STYLES, AI_WEIGHTS, AiStyle, type AiWeights } from "./style";
import { canShoot, coverShare, planSquadGreedy, type PlanVariant, WEAPON_RANGE } from "./greedy";

/**
 * Simulations of the Resolution the AI may run to plan one Round: candidates times enemy replies. A count, not a time, so every device plans the same.
 * @internal Exported for its test.
 */
export const SIMULATIONS_PER_ROUND = 40;

/** The enemy replies: the same AI from the enemy's side with each Style, and once with the other tie-break. */
const REPLY_VARIANTS: readonly PlanVariant[] = [
  ...AI_STYLES.map((style) => ({ style, reverseTies: false })),
  { style: AiStyle.Balanced, reverseTies: true },
];

const MIN_CANDIDATES = 8;

const MAX_CANDIDATES = 24;

/** Candidates within this much of the best value count as equally good; the match seed picks among them. */
const EQUAL_VALUE_MARGIN = 1;

/**
 * Worlds the AI imagines for the enemies it cannot see (Fog of War): world 0 is the view as it is (a Ghost where it was
 * seen, an Unknown enemy left out), the others put each hidden enemy on a tile it could have reached. A candidate meets
 * every reply in one world each (replies and worlds are paired, not crossed), so the number of simulations stays
 * `SIMULATIONS_PER_ROUND` however many enemies are hidden.
 * @internal Exported for its test.
 */
export const WORLDS = 3;

/** Tiles a Hero can cover in a Round (game-goals: about 6 to 8); the reach of a hidden enemy grows by this per Round. */
const REACH_PER_ROUND = 6;

/** Mixed into the seed so each Round and each Squad pick differently. */
const planningSalt = (view: SquadView) => view.round * 2 + (view.squad === SquadId.Left ? 0 : 1);

const textHash = (text: string) => [...text].reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) | 0, 7);

/**
 * The imagined worlds for one planning call: the position of each hidden enemy (Ghost or Unknown) by Hero id, one map per
 * world, world 0 empty. Only the Squad View and the seed are read, so the hidden state of the match cannot leak. A hidden
 * enemy stands on a tile the Squad does not see, is no Wall and no Hero of the Squad, and is within reach of where it
 * was last seen (a Ghost) or of a Drop Point (never seen: the further the match, the more of the map it could have reached).
 * @internal Exported for its test.
 */
export function sampleWorlds(view: SquadView, seed: number, worldCount = WORLDS): ReadonlyMap<string, GridPosition>[] {
  const hidden = view.enemies.filter((enemy) => enemy.visibility !== Visibility.Visible);
  const worlds: Map<string, GridPosition>[] = [new Map()];
  if (hidden.length === 0) return worlds;
  const seen = new Set(view.visibleTiles.map(positionKey));
  const ownTiles = new Set(view.heroes.map((hero) => positionKey(hero.position)));
  const open: GridPosition[] = [];
  view.grid.tiles.forEach((line, row) =>
    line.forEach((_, col) => {
      const tile = { col, row };
      if (tileAt(view.grid, tile) !== TileKind.Wall && !seen.has(positionKey(tile)) && !ownTiles.has(positionKey(tile))) open.push(tile);
    }),
  );
  const dropPoints = findTiles(view.grid, TileKind.DropPoint).filter((tile) => !seen.has(positionKey(tile)) && !ownTiles.has(positionKey(tile)));
  const salt = planningSalt(view);
  for (let world = 1; world < worldCount; world++) {
    const placed = new Map<string, GridPosition>();
    const taken = new Set<string>();
    for (const enemy of hidden) {
      const ghost = enemy.visibility === Visibility.Ghost ? enemy : undefined;
      const origins = ghost ? [ghost.position] : dropPoints;
      const radius = ghost ? Math.max(1, view.round - ghost.lastSeenRound) * REACH_PER_ROUND : (view.round - 1) * REACH_PER_ROUND;
      const reachable = open.filter((tile) => !taken.has(positionKey(tile)) && origins.some((origin) => chebyshevDistance(origin, tile) <= radius));
      if (reachable.length === 0) continue;
      const pick = reachable[seededHash(seed, salt * 104729 + world * 8387 + textHash(enemy.id)) % reachable.length]!;
      placed.set(enemy.id, pick);
      taken.add(positionKey(pick));
    }
    worlds.push(placed);
  }
  return worlds;
}

/** Weight of the worst reply in a candidate's value; the rest goes to the mean. */
const WORST_CASE_SHARE = 0.5;

/** What the plan does, ignoring which cards pay for it: two candidates must differ in this. */
const planSignature = (plan: SquadPlan): string =>
  JSON.stringify(
    plan.heroes.map(({ heroId, queue }) => [
      heroId,
      queue.map((action) => [action.kind, "destination" in action ? action.destination : null, "target" in action ? action.target : null]),
    ]),
  );

/**
 * Candidate variants in a seeded order: the plain Style of the Squad first, then every other combination of Style,
 * tie-break and (when the view lists several zones) which zone each Hero heads for. All Heroes in one zone is a 3-0,
 * two and one a 2-1, each in its own a 1-1-1.
 */
function candidateVariants(view: SquadView, planned: number, preferred: AiStyle, seed: number): PlanVariant[] {
  const zoneCount = view.zones.length;
  const allocations: (readonly number[] | undefined)[] = [undefined];
  if (zoneCount > 1) {
    let tuples: number[][] = [[]];
    for (let hero = 0; hero < planned; hero++) tuples = tuples.flatMap((tuple) => Array.from({ length: zoneCount }, (_, zone) => [...tuple, zone]));
    allocations.push(...tuples);
  }
  const first: PlanVariant = { style: preferred, reverseTies: false };
  const others = AI_STYLES.flatMap((style) => [false, true].flatMap((reverseTies) => allocations.map((zones) => ({ style, reverseTies, zones }))))
    .filter((variant) => variant.zones !== undefined || variant.reverseTies || variant.style !== preferred);
  const salt = planningSalt(view);
  return [first, ...others.map((variant, i) => ({ variant, order: seededHash(seed, salt * 4093 + i) })).sort((a, b) => a.order - b.order).map(({ variant }) => variant)];
}

/** Whether a Hero of `heroes` ends in Cover, for the evaluation. */
const inCover = (match: MatchState, hero: HeroState) => coverAt(match.grid, hero.position) !== CoverKind.None;

/**
 * How good the Match State after a simulated Round is for a Squad, own minus enemy: Credits, zone control, cards not in the Exile (Deck-as-Life), Heroes in Cover, and danger (enemies that can
 * still hit a Hero, less what Cover takes). It names no tile or zone; the weights are in `AI_WEIGHTS`.
 */
function evaluateRound(match: MatchState, squad: SquadId, W: AiWeights = AI_WEIGHTS): number {
  const enemySquad = squad === SquadId.Left ? SquadId.Right : SquadId.Left;
  const sign = (who: SquadId | undefined) => {
    if (who === squad) return 1;
    return who === enemySquad ? -1 : 0;
  };
  const points = match.scores[squad] - match.scores[enemySquad];
  const zones = zonesOf(match.grid).reduce((sum, zone, i) => sum + sign(match.zoneControl[i]?.controller) * zone.value, 0);
  const cards = cardsNotExiled(match, squad) - cardsNotExiled(match, enemySquad);
  const own = match.heroes.filter((hero) => hero.squad === squad && !hero.exhausted);
  const enemies = match.heroes.filter((hero) => hero.squad === enemySquad && !hero.exhausted);
  const covered = own.filter((hero) => inCover(match, hero)).length - enemies.filter((hero) => inCover(match, hero)).length;
  const danger = own.reduce((sum, hero) => {
    const hitters = enemies.filter((enemy) => canShoot(match.grid, enemy.position, hero.position, WEAPON_RANGE[enemy.heroClass] ?? 0));
    return sum + hitters.length * (1 - coverShare(match.grid, hero.position, hitters));
  }, 0);
  const outcome = match.result ? sign(match.result.winner) : 0;
  return W.evalWin * outcome + W.evalPoints * points + W.evalZones * zones + W.evalCards * cards + W.evalCover * covered - W.evalDanger * danger;
}

/**
 * Plans the given Heroes of the viewing Squad by looking one Round ahead: several greedy candidate plans are played
 * through the real Resolution against several likely enemy plans, and the plan with the best worst-case-weighted value
 * wins. `seed` (the match seed) picks among plans that are about equally good. Allies of the player use it unchanged.
 */
export function planSquad(
  view: SquadView,
  heroIds: readonly string[] = view.heroes.map((hero) => hero.id),
  style: AiStyle = AiStyle.Balanced,
  seed = 0,
): SquadPlan {
  const planned = view.heroes.filter((hero) => heroIds.includes(hero.id) && !hero.exhausted).length;
  const greedy = planSquadGreedy(view, heroIds, style);
  if (planned === 0 || view.result) return greedy;

  const worlds = sampleWorlds(view, seed).map((imagined) => matchFromSquadView(view, seed, imagined));
  const enemySquad = view.squad === SquadId.Left ? SquadId.Right : SquadId.Left;
  // Each enemy reply is the AI from the enemy's side in one of the worlds, in turn; a candidate meets each reply there.
  const replies = [
    ...new Map(
      REPLY_VARIANTS.map((variant, i) => {
        const world = worlds[i % worlds.length]!;
        const plan = planSquadGreedy(buildSquadView(world, enemySquad), undefined, variant.style, variant);
        return [planSignature(plan), { plan, world }] as const;
      }),
    ).values(),
  ];
  // Own Heroes the caller does not plan (the player's) are assumed to play the plain greedy plan.
  const unplanned = planSquadGreedy(view, view.heroes.filter((hero) => !heroIds.includes(hero.id)).map((hero) => hero.id), style);

  const candidateLimit = Math.min(MAX_CANDIDATES, Math.max(MIN_CANDIDATES, Math.floor(SIMULATIONS_PER_ROUND / replies.length)));
  const candidates = new Map<string, SquadPlan>();
  const variants = candidateVariants(view, planned, style, seed);
  for (const variant of variants.slice(0, candidateLimit * 2)) {
    if (candidates.size >= candidateLimit) break;
    const plan = variant === variants[0] ? greedy : planSquadGreedy(view, heroIds, variant.style, variant);
    candidates.set(planSignature(plan), plan);
  }

  const budgetCandidates = Math.max(1, Math.floor(SIMULATIONS_PER_ROUND / replies.length));
  const valued = [...candidates.values()].slice(0, budgetCandidates).map((plan) => {
    const full: SquadPlan = { squad: view.squad, heroes: [...plan.heroes, ...unplanned.heroes] };
    const values = replies.map(({ plan: reply, world }) => evaluateRound(resolveRound(world, [full, reply]).match, view.squad));
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return { plan, value: WORST_CASE_SHARE * Math.min(...values) + (1 - WORST_CASE_SHARE) * mean };
  });
  const best = Math.max(...valued.map(({ value }) => value));
  const close = valued.filter(({ value }) => value >= best - EQUAL_VALUE_MARGIN);
  const salt = planningSalt(view);
  return close[seededHash(seed, salt * 8191 + 1) % close.length]!.plan;
}
