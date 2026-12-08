// The greedy plan: each Hero in turn scores the tiles it could move to and the enemies it could attack, and takes the best.

import { MAX_QUEUE_LENGTH, MOVE_DISTANCE } from "../rules/numbers";
import { type CardDefinition, type CardIndex, HERO_DECKS, HeroClass, isSimpleAttack, normalRange } from "../rules/cards";
import { SquadId } from "../rules/squads";
import { type GhostEnemyView, type HeroView, type SquadView, Visibility, type VisibleEnemyView } from "../simulation/views";
import { chebyshevDistance, moveEnd, movePath } from "../rules/movement";
import { ActionKind, type HeroPlan, type QueuedAction, type SquadPlan, validatePlan } from "../simulation/plan";
import { coverAt, CoverKind, type Grid, type GridPosition, hasLineOfSight } from "../rules/notstrom-map";
import { AiStyle, type AiWeights, assignRoles, SquadRole, weightsFor } from "./style";
import { buildNavigation, destinationsInOrder, type Navigation } from "./navigation";

/** Actions the AI queues per Hero and Round; fewer than the Queue limit keeps Decks from draining fast. */
const AI_QUEUE_LENGTH = 3;

/**
 * Tiles that Heroes planned earlier stand on after each step of a queue slot (key: `claimKey`). Only the tile
 * where a Move ends is checked: two Heroes ending on one tile both stop one step early (ADR 0013).
 */
type ClaimedTiles = Map<number, Set<number>>;

/** The enemy ids Squad mates planned an Attack on, by queue slot. */
type PlannedAttacks = Map<number, Set<string>>;

const claimKey = (slot: number, step: number) => slot * MOVE_DISTANCE + step - 1;

/** The tile a Hero stands on after step 1 and step 2 of a Move from `from` to `destination`. */
const tilesAfterSteps = (from: GridPosition, destination: GridPosition, grid: Grid): GridPosition[] => {
  const path = movePath(from, destination, grid);
  return Array.from({ length: MOVE_DISTANCE }, (_, step) => path[step] ?? path.at(-1) ?? from);
};

/**
 * A Ghost counts as a threat for this many Rounds after it was last seen; it counts less the older it is.
 * @internal Exported for its test.
 */
export const GHOST_MEMORY_ROUNDS = 4;

/** A remembered enemy and how much of its threat is left (1 when just seen, 0 after `GHOST_MEMORY_ROUNDS`). */
interface GhostThreat {
  position: GridPosition;
  heroClass: HeroClass;
  freshness: number;
}

/** The Ghosts of the Squad View as threats. The view carries the Round a Ghost was last seen, which gives its age. */
const ghostThreats = (view: SquadView): GhostThreat[] =>
  view.enemies
    .filter((enemy): enemy is GhostEnemyView => enemy.visibility === Visibility.Ghost)
    .map((ghost) => ({
      position: ghost.position,
      heroClass: ghost.heroClass,
      freshness: Math.max(0, 1 - (view.round - ghost.lastSeenRound) / GHOST_MEMORY_ROUNDS),
    }))
    .filter((ghost) => ghost.freshness > 0);

/** Longest weapon Range of an enemy Hero class. */
export const WEAPON_RANGE = Object.fromEntries(
  Object.entries(HERO_DECKS).map(([heroClass, deck]) => [
    heroClass,
    Math.max(...deck.filter(isSimpleAttack).map(normalRange)),
  ]),
);

export const canShoot = (grid: Grid, from: GridPosition, to: GridPosition, range: number) =>
  chebyshevDistance(from, to) <= range && hasLineOfSight(grid, from, to);

/** How much the tile's Cover is worth against the enemies that can hit it (0 to 1). */
export const coverShare = (grid: Grid, tile: GridPosition, threats: readonly { position: GridPosition }[]) => {
  if (threats.length === 0 || threats.every((enemy) => chebyshevDistance(tile, enemy.position) <= 1)) return 0;
  const cover = coverAt(grid, tile);
  if (cover === CoverKind.Full) return 1;
  return cover === CoverKind.Half ? 0.5 : 0;
};

/** What a Hero weighs when it scores a tile: `mates` are the tiles Squad mates planned to end this slot on, `weapon` the Range of its attacks, `ghosts` the remembered enemies. */
interface TileScoring {
  nav: Navigation;
  targets: readonly VisibleEnemyView[];
  mates: readonly GridPosition[];
  weapon: number;
  ghosts: readonly GhostThreat[];
  weights: AiWeights;
}

/** Scores a tile a Hero could end a Move on. */
function scoreTile(tile: GridPosition, distance: number, { nav, targets, mates, weapon, ghosts, weights: W }: TileScoring): number {
  const { grid } = nav;
  const hitters = targets.filter((enemy) => canShoot(grid, enemy.position, tile, WEAPON_RANGE[enemy.heroClass] ?? 0));
  const cover = coverShare(grid, tile, hitters);
  // Holding the objective is the goal: its tiles are never scored down for danger or crowding (the Heroes there fight anyway).
  const goal = nav.isObjective(tile);
  const danger = goal ? 0 : hitters.length * (1 - cover);
  const ghostRisk = goal
    ? 0
    : ghosts
        .filter((ghost) => canShoot(grid, ghost.position, tile, WEAPON_RANGE[ghost.heroClass] ?? 0))
        .reduce((sum, ghost) => sum + ghost.freshness * (1 - coverShare(grid, tile, [ghost])), 0);
  const shootable = targets.filter((enemy) => canShoot(grid, tile, enemy.position, weapon));
  const flanks = shootable.some((enemy) => Math.abs(enemy.position.row - tile.row) >= 2) && hitters.length <= 1;
  const close = goal ? 0 : mates.filter((mate) => chebyshevDistance(mate, tile) <= 1).length;
  const inLine = goal ? 0 : mates.filter((mate) => mate.row === tile.row).length;
  return (
    -W.progress * distance +
    W.cover * cover -
    W.danger * danger -
    W.ghostDanger * ghostRisk +
    (flanks ? W.flank : 0) +
    (shootable.length > 0 ? W.keepShot : 0) -
    W.spreadClose * close -
    W.spreadLine * inLine
  );
}

/**
 * The Move 3 destination with the best score, or undefined when staying put scores best. Legal destinations are the same
 * as for a Move in the plan: no blocked tile, no tile another Hero already claimed for this step.
 */
function chooseDestination(
  from: GridPosition,
  { squad, slot, claimed, blocked }: { squad: SquadId; slot: number; claimed: ClaimedTiles; blocked: ReadonlySet<number> },
  scoring: TileScoring,
): GridPosition | undefined {
  const { nav } = scoring;
  const { key } = nav;
  const distanceTo = (tile: GridPosition) => (nav.isObjective(tile) ? 0 : nav.distances.get(key(tile)) ?? Infinity);
  let best: GridPosition | undefined;
  let bestScore = scoreTile(from, distanceTo(from), scoring);
  for (const destination of destinationsInOrder(from, squad, nav)) {
    const end = moveEnd(from, destination, nav.grid);
    const steps = tilesAfterSteps(from, destination, nav.grid);
    if (blocked.has(key(end)) || steps.some((tile) => blocked.has(key(tile)))) continue;
    if (claimed.get(claimKey(slot, MOVE_DISTANCE))?.has(key(steps.at(-1)!))) continue;
    const distance = distanceTo(end);
    if (!Number.isFinite(distance)) continue;
    const score = scoreTile(end, distance, scoring);
    if (score > bestScore) {
      best = destination;
      bestScore = score;
    }
  }
  return best;
}

/** The tiles Heroes planned earlier end the given queue slot on. */
const matesEndingSlot = (claimed: ClaimedTiles, slot: number, width: number): GridPosition[] =>
  [...(claimed.get(claimKey(slot, MOVE_DISTANCE)) ?? [])].map((tile) => ({ col: tile % width, row: Math.floor(tile / width) }));

function claimSteps(claimed: ClaimedTiles, slot: number, tiles: readonly GridPosition[], nav: Navigation): void {
  tiles.forEach((tile, step) => {
    const claim = claimKey(slot, step + 1);
    claimed.set(claim, (claimed.get(claim) ?? new Set<number>()).add(nav.key(tile)));
  });
}

/** What the Squad has settled so far and how a Hero plans: the tiles and attacks claimed by earlier Heroes, the blocked tiles, the map data and the Hero's weights. */
interface HeroPlanning {
  claimed: ClaimedTiles;
  blocked: ReadonlySet<number>;
  nav: Navigation;
  weights: AiWeights;
  plannedAttacks: PlannedAttacks;
}

/** A Hero's plan while it is being built, one slot at a time: the Queue so far, where the Hero would stand, and the cards still free. */
interface HeroDraft {
  view: SquadView;
  hero: HeroView;
  planning: HeroPlanning;
  deck: readonly CardDefinition[];
  targets: readonly VisibleEnemyView[];
  /** The tiles a Move may not end on: the blocked ones and, in a Round the Squad yields, those an enemy can reach too. */
  unavailable: ReadonlySet<number>;
  weapon: number;
  ghosts: readonly GhostThreat[];
  queue: QueuedAction[];
  position: GridPosition;
  energyNeeded: number;
  attackCards: CardIndex[];
  otherCards: CardIndex[];
}

/** Attacks are kept for attacking; other cards pay for Moves, Blocks and Pitch first. */
const spareCards = ({ otherCards, attackCards }: HeroDraft): CardIndex[] => [...otherCards, ...attackCards];

/** Every queued card and every pitched card must come from the Hand. */
const cardsLeftOf = ({ hero, queue, energyNeeded }: HeroDraft): number => hero.hand.length - queue.length - energyNeeded;

const targetsInRange = ({ deck, targets }: HeroDraft, position: GridPosition, card: CardIndex): VisibleEnemyView[] =>
  targets.filter((enemy) => chebyshevDistance(position, enemy.position) <= normalRange(deck[card]!));

/**
 * Two Heroes that would end a Move on the same tile both stop short. Mirrored Squads plan mirrored Moves, so
 * without a tie-break they would block each other for ever: the Squads take turns, one per Round, at keeping
 * away from the tiles an enemy can reach too.
 */
function unavailableTiles(view: SquadView, { blocked, nav }: HeroPlanning, targets: readonly VisibleEnemyView[]): Set<number> {
  const unavailable = new Set(blocked);
  const yieldsThisRound = (view.round + (view.squad === SquadId.Left ? 0 : 1)) % 2 === 0;
  if (!yieldsThisRound) return unavailable;
  for (const row of nav.grid.tiles.keys()) {
    for (let col = 0; col < nav.grid.width; col++) {
      if (targets.some((enemy) => chebyshevDistance(enemy.position, { col, row }) <= MOVE_DISTANCE)) unavailable.add(nav.key({ col, row }));
    }
  }
  return unavailable;
}

function planHero(view: SquadView, hero: HeroView, planning: HeroPlanning): HeroPlan {
  const deck = HERO_DECKS[hero.heroClass];
  const isAttackCard = (card: CardIndex) => isSimpleAttack(deck[card]!);
  const targets = view.enemies.filter(
    (enemy): enemy is VisibleEnemyView => enemy.visibility === Visibility.Visible && !enemy.exhausted,
  );
  const draft: HeroDraft = {
    view,
    hero,
    planning,
    deck,
    targets,
    unavailable: unavailableTiles(view, planning, targets),
    weapon: Math.max(0, ...deck.filter(isSimpleAttack).map(normalRange)),
    ghosts: ghostThreats(view),
    queue: [],
    position: hero.position,
    energyNeeded: 0,
    attackCards: hero.hand.filter(isAttackCard),
    otherCards: hero.hand.filter((card) => !isAttackCard(card)),
  };
  while (draft.queue.length < Math.min(AI_QUEUE_LENGTH, MAX_QUEUE_LENGTH)) {
    if (planAttack(draft)) continue;
    if (!planMove(draft)) break;
  }
  return { heroId: hero.id, queue: draft.queue, pitched: spareCards(draft).slice(0, draft.energyNeeded) };
}

/** Queues an Attack on an enemy in Range if a card and the Energy for it are left; the target is the one Squad mates aim at, else the weakest Deck. Returns whether it did. */
function planAttack(draft: HeroDraft): boolean {
  const { deck, queue, position, attackCards, planning } = draft;
  const cardsLeft = cardsLeftOf(draft);
  const attackCard = attackCards.find((card) => targetsInRange(draft, position, card).length > 0 && cardsLeft - 1 - deck[card]!.energyCost >= 0);
  if (attackCard === undefined) return false;
  const slot = queue.length;
  const matesAim = (id: string, at: number) => planning.plannedAttacks.get(at)?.has(id) ?? false;
  const focusScore = (enemy: VisibleEnemyView) => ([slot - 1, slot, slot + 1].some((at) => matesAim(enemy.id, at)) ? planning.weights.focus : 0);
  const target = targetsInRange(draft, position, attackCard).sort((a, b) => focusScore(b) - focusScore(a) || a.deckCount - b.deckCount)[0]!;
  planning.plannedAttacks.set(slot, (planning.plannedAttacks.get(slot) ?? new Set<string>()).add(target.id));
  attackCards.splice(attackCards.indexOf(attackCard), 1);
  claimSteps(planning.claimed, slot, [position, position], planning.nav);
  queue.push({ kind: ActionKind.Primary, card: attackCard, target: target.id });
  draft.energyNeeded += deck[attackCard]!.energyCost;
  return true;
}

/** Queues a Move to the best destination with a spare card. Returns false when no card or no destination is left, which ends the plan. */
function planMove(draft: HeroDraft): boolean {
  const { view, queue, position, planning, targets, unavailable, weapon, ghosts } = draft;
  const card = spareCards(draft)[0];
  if (card === undefined || cardsLeftOf(draft) - 1 < 0) return false;
  const { claimed, nav, weights } = planning;
  const slot = queue.length;
  const destination = chooseDestination(position, { squad: view.squad, slot, claimed, blocked: unavailable }, { nav, targets, mates: matesEndingSlot(claimed, slot, nav.grid.width), weapon, ghosts, weights });
  if (!destination) return false;
  queue.push({ kind: ActionKind.Move, card, destination });
  claimSteps(claimed, slot, tilesAfterSteps(position, destination, nav.grid), nav);
  draft.position = moveEnd(position, destination, nav.grid);
  const pool = draft.otherCards.includes(card) ? draft.otherCards : draft.attackCards;
  pool.splice(pool.indexOf(card), 1);
  return true;
}

/** One way to make a greedy plan: the candidates and the enemy replies differ in these. */
export interface PlanVariant {
  style: AiStyle;
  reverseTies: boolean;
  /** The zone (index into `view.zones`) each planned Hero heads for; absent: all Heroes head for the best zones. */
  zones?: readonly number[];
}

/**
 * The greedy plan of the given Heroes of the viewing Squad: move toward the objective the view names, attack Visible
 * enemies in Range, Block while holding it or facing enemies. Any Hero whose plan fails `validatePlan` plans nothing,
 * so the result is always committable.
 */
export function planSquadGreedy(
  view: SquadView,
  heroIds: readonly string[] = view.heroes.map((hero) => hero.id),
  style: AiStyle = AiStyle.Balanced,
  variant: Partial<Omit<PlanVariant, "style">> = {},
): SquadPlan {
  const claimed: ClaimedTiles = new Map();
  const reverseTies = variant.reverseTies ?? false;
  const base = buildNavigation(view, undefined, reverseTies);
  const roles = assignRoles(view, heroIds);
  const plannedAttacks: PlannedAttacks = new Map();
  const heroes = view.heroes
    .filter((hero) => heroIds.includes(hero.id) && !hero.exhausted)
    .map((hero, i) => {
      const zone = variant.zones === undefined ? undefined : view.zones[variant.zones[i]!];
      const { nav, blocked } = zone ? buildNavigation(view, zone.tiles, reverseTies) : base;
      const weights = weightsFor(style, roles.get(hero.id) ?? SquadRole.None);
      return planHero(view, hero, { claimed, blocked, nav, weights, plannedAttacks });
    });
  const plan: SquadPlan = { squad: view.squad, heroes };
  const broken = new Set(validatePlan(view, plan).flatMap((issue) => (issue.heroId ? [issue.heroId] : [])));
  return broken.size === 0 ? plan : { squad: view.squad, heroes: heroes.filter((hero) => !broken.has(hero.heroId)) };
}
