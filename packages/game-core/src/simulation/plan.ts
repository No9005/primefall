// Squad Plans and planning-time validation (ADR 0013, ADR 0020). Shared with clients: a plan is plain
// data, and `validatePlan` lets the UI explain why a plan cannot be committed. The host validates again.

import { MAX_QUEUE_LENGTH, MOVE_DISTANCE, PITCH_ENERGY } from "../rules/numbers";
import { type CardDefinition, type CardIndex, CardTarget, HERO_DECKS, type HeroClass, isPlayableCard } from "../rules/cards";
import type { SquadId } from "../rules/squads";
import { type AllyView, type HeroView, type SeatView, type SquadView, Visibility } from "./views";
import { coverAt, CoverKind, type Grid, type GridPosition, samePosition, tileAt, TileKind } from "../rules/notstrom-map";
import { chebyshevDistance, moveDestinations, resolveWalks, slowedDistance } from "../rules/movement";

export enum ActionKind {
  /** Any card used as Move 3: up to three steps towards the destination. */
  Move = "move",
  /** A card's primary effect; it costs the card's Energy. Simple damage Attacks and Shield Utility cards resolve so far. */
  Primary = "primary",
  /** The Hero does nothing for one Tick; it needs no card and no Energy but takes a slot of the Queue. */
  Wait = "wait",
}

/** @internal Exported for its test. */
export interface MoveAction {
  kind: ActionKind.Move;
  /** The Hand card spent on this action. */
  card: CardIndex;
  destination: GridPosition;
}

/** @internal Exported for its test. */
export interface PrimaryAction {
  kind: ActionKind.Primary;
  card: CardIndex;
  /**
   * Id of the Hero the card is aimed at: an enemy Hero for an Attack (Range and Line of Sight are checked
   * when it resolves), this Hero for a Utility card.
   */
  target: string;
  /**
   * For a card aimed at a tile or area (Urban Renewal, Site Survey, Temporary Solution, Heavy Metal): the tile (the centre of
   * an area); `target` is then the casting Hero.
   */
  tile?: GridPosition;
}

interface WaitAction {
  kind: ActionKind.Wait;
}

/** Actions are a union that grows with the card uses. */
export type QueuedAction = MoveAction | PrimaryAction | WaitAction;

export interface HeroPlan {
  heroId: string;
  queue: readonly QueuedAction[];
  /** Hand cards pitched for Energy; Pitch is a planning step, not a queued action (ADR 0020). */
  pitched?: readonly CardIndex[];
}

/** Energy a Hero's pitched cards produce for the Round. */
export function energyPool(pitched: readonly CardIndex[] = []): number {
  return pitched.length * PITCH_ENERGY;
}

/** Energy the Queue spends: only primary effects cost Energy; Move 3 is free. */
export function queueEnergyCost(heroClass: HeroClass, queue: readonly QueuedAction[]): number {
  return queue.reduce(
    (sum, action) => sum + (action.kind === ActionKind.Primary ? HERO_DECKS[heroClass][action.card]!.energyCost : 0),
    0,
  );
}

export interface SquadPlan {
  squad: SquadId;
  /** Heroes without an entry plan nothing. */
  heroes: readonly HeroPlan[];
}

export enum PlanIssueKind {
  WrongSquad = "wrongSquad",
  /** A Seat handed in a plan for a Hero that is not its own. */
  NotOwnHero = "notOwnHero",
  UnknownHero = "unknownHero",
  CardNotInHand = "cardNotInHand",
  CardUsedTwice = "cardUsedTwice",
  QueueTooLong = "queueTooLong",
  BadDestination = "badDestination",
  NotEnoughEnergy = "notEnoughEnergy",
  /** The card's primary effect cannot be played yet. */
  UnplayableCard = "unplayableCard",
  BadTarget = "badTarget",
  HeroExhausted = "heroExhausted",
}

export interface PlanIssue {
  kind: PlanIssueKind;
  heroId?: string;
  /** Human-readable reason, shown to the player. */
  message: string;
  /** The Queue slot (0-based) of the action that causes the issue, when it belongs to one. */
  slot?: number;
}

/** The Queue slot whose cost first takes the running total above the pitched Energy. */
function firstUnaffordableSlot(heroClass: HeroClass, queue: readonly QueuedAction[], pool: number): number | undefined {
  let spent = 0;
  for (const [slot, action] of queue.entries()) {
    spent += queueEnergyCost(heroClass, [action]);
    if (spent > pool) return slot;
  }
  return undefined;
}

/** Returns every rule the plan breaks against the Squad View; an empty list means it can be committed. */
export function validatePlan(view: SquadView, plan: SquadPlan): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (plan.squad !== view.squad) {
    issues.push({ kind: PlanIssueKind.WrongSquad, message: "The plan belongs to another Squad." });
  }
  for (const heroPlan of plan.heroes) issues.push(...validateHeroPlan(view, heroPlan));
  return issues;
}

/** Like `validatePlan` for a Seat: the plan must be for the Seat's own Hero, and is checked against its Hand. */
export function validateSeatPlan(view: SeatView, plan: HeroPlan): PlanIssue[] {
  if (plan.heroId !== view.ownHero.id) {
    return [{ kind: PlanIssueKind.NotOwnHero, heroId: plan.heroId, message: "A Seat plans its own Hero only." }];
  }
  // Planning reads only the Hero, the grid and the enemies, so the Seat's Squad View is its own Hero alone.
  return validateHeroPlan({ ...view, heroes: [view.ownHero] }, plan);
}

/** The rules one Hero's plan breaks: its Queue, its pitched cards, its Energy and each action in turn. */
function validateHeroPlan(view: SquadView, { heroId, queue, pitched = [] }: HeroPlan): PlanIssue[] {
  const hero = view.heroes.find((candidate) => candidate.id === heroId);
  if (!hero) return [{ kind: PlanIssueKind.UnknownHero, heroId, message: `Unknown Hero ${heroId}.` }];
  if (hero.exhausted && (queue.length > 0 || pitched.length > 0)) {
    return [{ kind: PlanIssueKind.HeroExhausted, heroId, message: "An Exhausted Hero cannot act." }];
  }
  const issues: PlanIssue[] = [];
  if (queue.length > MAX_QUEUE_LENGTH) {
    issues.push({ kind: PlanIssueKind.QueueTooLong, heroId, message: `A Queue holds at most ${MAX_QUEUE_LENGTH} actions.` });
  }
  const used = new Set<CardIndex>();
  // A card fulfils one role per Round: Pitch and Queue actions share the same set.
  const useCard = (card: CardIndex) => {
    if (!hero.hand.includes(card)) {
      issues.push({ kind: PlanIssueKind.CardNotInHand, heroId, message: "A planned card is not in the Hand." });
    } else if (used.has(card)) {
      issues.push({ kind: PlanIssueKind.CardUsedTwice, heroId, message: "A card can be used only once per Round." });
    }
    used.add(card);
  };
  pitched.forEach(useCard);
  const energyIssue = notEnoughEnergyIssue(hero, queue, pitched);
  if (energyIssue) issues.push(energyIssue);
  let position = hero.position;
  for (const [slot, action] of queue.entries()) {
    if (action.kind === ActionKind.Wait) continue;
    useCard(action.card);
    const issue = action.kind === ActionKind.Primary ? primaryActionIssue(view, hero, action) : moveActionIssue(view, heroId, position, action);
    if (issue) issues.push({ ...issue, slot });
    if (action.kind === ActionKind.Move) position = action.destination;
  }
  return issues;
}

function notEnoughEnergyIssue(hero: HeroView, queue: readonly QueuedAction[], pitched: readonly CardIndex[]): PlanIssue | undefined {
  const cost = queueEnergyCost(hero.heroClass, queue);
  if (cost <= energyPool(pitched)) return undefined;
  return {
    kind: PlanIssueKind.NotEnoughEnergy,
    heroId: hero.id,
    slot: firstUnaffordableSlot(hero.heroClass, queue, energyPool(pitched)),
    message: `The Queue needs ${cost} Energy but only ${energyPool(pitched)} is pitched.`,
  };
}

/** Why a Primary action cannot be committed: the card cannot be played yet, or its target does not fit what the card aims at. */
function primaryActionIssue(view: SquadView, hero: HeroView, action: PrimaryAction): PlanIssue | undefined {
  const heroId = hero.id;
  const card = HERO_DECKS[hero.heroClass][action.card];
  if (!card || !isPlayableCard(card)) {
    return { kind: PlanIssueKind.UnplayableCard, heroId, message: "This card's effect cannot be played yet." };
  }
  const badTarget = (message: string): PlanIssue => ({ kind: PlanIssueKind.BadTarget, heroId, message });
  const visibleEnemy = view.enemies.some((enemy) => enemy.id === action.target && enemy.visibility === Visibility.Visible && !enemy.exhausted);
  switch (card.target) {
    case CardTarget.VisibleOrGhostEnemy: {
      const ghost = view.enemies.some((enemy) => enemy.id === action.target && enemy.visibility === Visibility.Ghost);
      return ghost || visibleEnemy ? undefined : badTarget(`${card.name} needs a Visible enemy Hero or a Ghost as its target.`);
    }
    case CardTarget.Tile:
    case CardTarget.EmptyTile:
    case CardTarget.Area:
      return tileTargetUsable(view, heroId, action) ? undefined : badTarget(`${card.name} needs a tile that is not a Wall as its target.`);
    // Self cards are confirmed on this Hero.
    case CardTarget.SelfHero:
      return action.target === heroId ? undefined : badTarget(`${card.name} can only target this Hero.`);
    default:
      return visibleEnemy ? undefined : badTarget(`${card.name} needs a Visible enemy Hero as its target.`);
  }
}

/** A card aimed at a tile is confirmed on its caster and names a tile that is not a Wall; Range, Line of Sight and whether the tile is empty are checked when the card resolves. */
function tileTargetUsable(view: SquadView, heroId: string, action: PrimaryAction): boolean {
  const kind = action.tile && tileAt(view.grid, action.tile);
  return action.target === heroId && kind !== undefined && kind !== TileKind.Wall;
}

function moveActionIssue(view: SquadView, heroId: string, from: GridPosition, action: MoveAction): PlanIssue | undefined {
  const reachable = moveDestinations(from, view.grid).some((tile) => samePosition(tile, action.destination));
  return reachable ? undefined : { kind: PlanIssueKind.BadDestination, heroId, message: "Move 3 needs a free destination 1 to 3 tiles away." };
}

export interface RangeTile {
  position: GridPosition;
  /** A Wall or Full Cover: shown, but nothing can be aimed at it. */
  blocked: boolean;
}

/**
 * The tiles a card reaches from `origin` (not including it): every tile of the Grid within the card's Range, Chebyshev
 * distance (ADR 0020), so the area is a square. Empty for a card without a Range. The shape lives here so a card with
 * another shape can be added without the clients changing.
 */
export function cardRangeArea(grid: Grid, origin: GridPosition, card: Pick<CardDefinition, "range" | "minRange">): RangeTile[] {
  const { range, minRange = 0 } = card;
  if (range === undefined) return [];
  const tiles: RangeTile[] = [];
  for (let row = Math.max(0, origin.row - range); row <= Math.min(grid.height - 1, origin.row + range); row++) {
    for (let col = Math.max(0, origin.col - range); col <= Math.min(grid.width - 1, origin.col + range); col++) {
      if (samePosition({ col, row }, origin)) continue;
      const position = { col, row };
      if (chebyshevDistance(origin, position) < minRange) continue;
      tiles.push({ position, blocked: tileAt(grid, position) === TileKind.Wall || coverAt(grid, position) === CoverKind.Full });
    }
  }
  return tiles;
}

/**
 * Whether `position` is inside the Range of the card around `origin`. The Minimum Range is not checked: a target that
 * is too close can still be named, the planner only hints that the shot may miss (`TooClose`).
 * A card without a Range reaches every position.
 */
export function isInCardRange(origin: GridPosition, card: Pick<CardDefinition, "range">, position: GridPosition): boolean {
  return card.range === undefined || chebyshevDistance(origin, position) <= card.range;
}

/** A planned Move that stops short because of another Hero of the same Squad (ADR 0013). */
export interface MoveCollision {
  heroId: string;
  /** 1-based Tick of the Move action. */
  tick: number;
  /** The destination of the Move, where the warning is drawn. */
  destination: GridPosition;
  /** A Squad Hero on the tile the Move would reach: standing there, or ending its own Move there. */
  blockedBy: string;
}

/**
 * The planned Moves that stop short of their destination because another Hero of the Squad is on the tile they
 * would end on, judged by `resolveWalks` like the Resolution does. Enemies are not considered, and a Move stopped
 * by a Wall is not a collision. Heroes that stop short start their next Move from where they stopped.
 */
export function findMoveCollisions(heroes: readonly AllyView[], plans: readonly SquadPlan[], grid: Grid): MoveCollision[] {
  const positions = new Map(heroes.filter((hero) => !hero.exhausted).map((hero) => [hero.id, { ...hero.position }]));
  const slowed = new Set(heroes.filter((hero) => hero.slowed).map((hero) => hero.id));
  const queues = plans.flatMap((plan) => plan.heroes).filter(({ heroId }) => positions.has(heroId));
  const collisions: MoveCollision[] = [];
  const ticks = Math.max(0, ...queues.map(({ queue }) => queue.length));

  for (let tick = 1; tick <= ticks; tick++) {
    const movers = queues.flatMap(({ heroId, queue }) => {
      const hero = heroes.find((candidate) => candidate.id === heroId)!;
      const action = queue[tick - 1];
      if (!action || hero.exhausted) return [];
      if (action.kind !== ActionKind.Move) return [];
      let distance = MOVE_DISTANCE;
      if (slowed.delete(heroId)) distance = slowedDistance(distance);
      return [{ heroId, destination: action.destination, distance }];
    });
    // A Slowed Hero's walk is shorter, so the Resolution's Slow rule is already in `distance`.
    const outcomes = resolveWalks(positions, movers, grid);
    for (const { heroId, destination } of movers) {
      const { path, occupiedBy } = outcomes.get(heroId)!;
      if (occupiedBy !== undefined) collisions.push({ heroId, tick, destination, blockedBy: occupiedBy });
      positions.set(heroId, path.at(-1)!);
    }
  }
  return collisions;
}
