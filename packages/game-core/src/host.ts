// The Match Host interface and the Squad View (ADR 0017). Shared by the web app, the local host and a
// later network host. Everything here is plain serializable data; the full Match State never leaves
// the host.

import type { HeroClass } from "./cards";
import type { HeroPlan, SquadPlan } from "./plan";
import type { Grid, GridPosition } from "./notstrom-map";

export enum SquadId {
  Left = "left",
  Right = "right",
}

export enum ZoneKind {
  PrimeZone = "primeZone",
  Outpost = "outpost",
}

/** Who controls a zone after the last Resolution. Nobody when it is empty or inactive. */
export interface ZoneControl {
  controller?: SquadId;
  /** Both Squads have equally many non-Exhausted Heroes in it, at least one each: nobody scores. */
  contested: boolean;
}

/** One zone as a Squad sees it: public information, like the scores. */
export interface ZoneView extends ZoneControl {
  kind: ZoneKind;
  tiles: readonly GridPosition[];
  /** Credits per Resolution for the controlling Squad. */
  value: number;
  /** The Round from which the zone scores. */
  unlockRound: number;
  /** An inactive zone scores nothing yet. */
  active: boolean;
}

/** The tunable numbers of a match; each defaults to the constant above. The balance harness varies them. */
export interface MatchRules {
  takeoverBonusFactor?: number;
  takeoverCooldown?: number;
}

/** Why a match ended (ADR 0011, ADR 0024). */
export enum MatchEndReason {
  /** A Squad reached the Credits needed to win. */
  Credits = "credits",
  /** All three Heroes of a Squad are Exhausted. */
  AllHeroesExhausted = "allHeroesExhausted",
  /** The Round Limit passed; decided by Credits, then by the cards not in the Exile. */
  RoundLimit = "roundLimit",
}

/** The result of a finished match. */
export interface MatchResult {
  /** Absent for a draw. */
  winner?: SquadId;
  reason: MatchEndReason;
  /** The Round in which the match ended. */
  round: number;
  /** Cards in all Decks of each Squad's Heroes at the end. */
  deckTotals: Record<SquadId, number>;
  /** The Credits at the end. */
  scores: Record<SquadId, number>;
  /** Cards not in the Exile (Deck, Discard and Hand of all Heroes), the tiebreak of equal scores. */
  cardTotals: Record<SquadId, number>;
}

export interface HeroView {
  id: string;
  heroClass: HeroClass;
  position: GridPosition;
  deckCount: number;
  discardCount: number;
  exileCount: number;
  /** Cards in the Hand, as indices into the Hero's fixed Deck list (`HERO_DECKS`). */
  hand: readonly number[];
  /** An Exhausted Hero is out of the match: it plans and acts no more, occupies no tile and leaves Half Cover. */
  exhausted: boolean;
  /** Slowed: the next Move covers half the distance, rounded down. */
  slowed: boolean;
  /** Hidden: enemies do not see this Hero, and an Assassin sees 2 tiles further. */
  hidden: boolean;
  /** Marked: the enemy Squad sees this Hero until the end of the next Resolution. */
  marked: boolean;
  /** Scrap: a card of this Hero destroyed Cover this Round (Tilly); her Scrap cards are stronger until the end of the Round. */
  scrap: boolean;
}

/** A square of tiles a Site Survey shows the Squad for a while, regardless of walls and Cover. */
export interface RevealedArea {
  /** The centre tile. */
  center: GridPosition;
  /** Side length in tiles (3 or 5). */
  size: number;
  /** Resolution ends left before the area is hidden again. */
  remaining: number;
}

/** A Scrap Field a Squad knows about: its own, or one with a tile the Squad sees right now. */
export interface ScrapFieldView extends RevealedArea {
  /** Made by this Squad. */
  own: boolean;
  /** The Hero that made it; only given for the Squad's own fields. */
  casterId?: string;
}

/** How much a Squad knows about one enemy Hero (Fog of War, ADR 0005). */
export enum Visibility {
  /** Within sight range and Line of Sight of the Squad right now. */
  Visible = "visible",
  /** Out of sight, but seen before: last known position and counts. */
  Ghost = "ghost",
  /** Never seen: nothing is known beyond which Hero it is. */
  Unknown = "unknown",
}

/**
 * Which enemy Hero this is. Both Squads field one Hero of each class, so the identity reveals nothing
 * about the match; it lets the Squad panel list an Unknown enemy.
 */
interface EnemyIdentity {
  id: string;
  heroClass: HeroClass;
}

/** A currently seen enemy Hero: never its Hand, Energy, Queue or Deck order. */
export interface VisibleEnemyView extends EnemyIdentity {
  visibility: Visibility.Visible;
  position: GridPosition;
  shield: number;
  deckCount: number;
  discardCount: number;
  exileCount: number;
  exhausted: boolean;
  /** Hidden: a Hidden enemy is Visible only inside a Scout Drone area of the Squad, shown but not unmasked. */
  hidden: boolean;
  /** Slowed: shown only while the enemy is Visible. */
  slowed: boolean;
  /** Marked: shown only while the enemy is Visible, which a Marked Hero always is. */
  marked: boolean;
  /** Scrap: shown only while the enemy is Visible. */
  scrap: boolean;
}

/** The last known position and counts of an enemy Hero that is no longer Visible. */
export interface GhostEnemyView extends EnemyIdentity {
  visibility: Visibility.Ghost;
  position: GridPosition;
  deckCount: number;
  discardCount: number;
  exileCount: number;
  /** The Round in which the Hero was last seen. */
  lastSeenRound: number;
}

export interface UnknownEnemyView extends EnemyIdentity {
  visibility: Visibility.Unknown;
}

export type EnemyView = VisibleEnemyView | GhostEnemyView | UnknownEnemyView;

/**
 * What one Squad may know about the match. Never contains enemy Hands, Energy, Queues, Deck order,
 * seed or PRNG state, and nothing about enemies the Squad has not seen.
 */
export interface SquadView {
  squad: SquadId;
  round: number;
  roundLimit: number;
  /**
   * The map (public information): terrain only. Destroyed, wreck and placed Cover are not in it; they stay in
   * `destroyedCover`, `wreckCover` and `placedCover`.
   */
  grid: Grid;
  /** The Credits of both Squads. */
  scores: Record<SquadId, number>;
  /** The Prime Zone and the Outposts. Control is the result of the last Resolution; enemy Hero positions stay in the Fog. */
  zones: readonly ZoneView[];
  /** Set once the match is over; no further plans are accepted. */
  result?: MatchResult;
  /**
   * Cover tiles of the Notstrom Map that this Squad has seen destroyed. Cover destroyed out of sight is
   * not listed until the Squad sees that tile (Fog of War).
   */
  destroyedCover: readonly GridPosition[];
  /**
   * Half Cover left by Exhausted Heroes that this Squad has seen (its own at once) and not seen destroyed since.
   * Used like other Half Cover; a wreck the Squad has not seen is not listed (Fog of War).
   */
  wreckCover: readonly GridPosition[];
  /** Cover built with a card (Temporary Solution) that this Squad placed or currently sees; it stays until destroyed. */
  placedCover: readonly GridPosition[];
  /** The Placed Cover tiles of this Squad itself, in the order of placing (the oldest goes first when a fourth is placed). The enemy's are the rest of `placedCover`. */
  ownPlacedCover: readonly GridPosition[];
  /** The areas this Squad's Scout Drones still reveal. */
  revealedAreas: readonly RevealedArea[];
  /** The Scrap Fields (Heavy Metal) this Squad made, and the enemy's that it sees a tile of; `remaining` counts the Resolution ends left. */
  scrapFields: readonly ScrapFieldView[];
  /** Areas the enemy Squad's Scout Drones scan right now: where, how big and for how many more Resolutions, never what is in them. */
  scannedAreas: readonly Pick<RevealedArea, "center" | "size" | "remaining">[];
  /**
   * The tiles this Squad sees right now (own Heroes' sight and Scout Drone areas). Tiles seen earlier are
   * not listed; only current sight is lit.
   */
  visibleTiles: readonly GridPosition[];
  heroes: readonly HeroView[];
  enemies: readonly EnemyView[];
}

export enum EventKind {
  /** A Hero moved one tile. */
  Step = "step",
  /** A Hero's step failed (Wall, Wall corner, another Hero or a conflict) and it stopped. */
  MoveBlocked = "moveBlocked",
  /** A Hero created Shield by Blocking; `amount` is the Shield gained. */
  ShieldGained = "shieldGained",
  /** An Attack hit: `heroId` attacked `targetId`; Shield absorbed `absorbed`, `damage` cards left the Deck. */
  AttackHit = "attackHit",
  /** An Attack missed: it was checked in the Tick it fired and was not allowed; `reason` says why. */
  AttackFailed = "attackFailed",
  /** A queued action was illegal when it resolved (card not in the Hand, used twice, beyond the Queue limit). */
  ActionFailed = "actionFailed",
  /** `heroId` made `targetId` Slowed (Attack or Utility card). */
  SlowApplied = "slowApplied",
  /** A Slowed Hero's Move was cut to half the distance (rounded down); the Slow is used up. */
  SlowUsed = "slowUsed",
  /** `heroId` became Hidden. */
  HiddenGained = "hiddenGained",
  /** `heroId` is no longer Hidden: it attacked or was Marked. */
  HiddenEnded = "hiddenEnded",
  /** `heroId` made `targetId` Marked. */
  MarkedApplied = "markedApplied",
  /** Pull moved `heroId` one tile toward the caster, from `from` to `to`; a pull of two tiles gives two events. */
  Pull = "pull",
  /** `heroId` charged at `targetId`: its steps are `Step` events, this one follows them (also when it could not move). */
  Charged = "charged",
  /** `heroId` destroyed the Cover on the tile `to` (Urban Renewal, or the oldest Placed Cover going). */
  CoverDestroyed = "coverDestroyed",
  /** `heroId` placed Cover on the tile `to` (Full when `full` is set). */
  CoverPlaced = "coverPlaced",
  /** `heroId` sent a Site Survey drone to reveal the area of `amount` by `amount` tiles centred on `to`. */
  AreaRevealed = "areaRevealed",
  /** `heroId` made a Scrap Field of `amount` by `amount` tiles centred on `to` (Heavy Metal). */
  FieldPlaced = "fieldPlaced",
  /** `heroId` blasted the area of `amount` by `amount` tiles centred on `to` (Urban Renewal); its hits and destroyed Cover follow. */
  AreaBlasted = "areaBlasted",
  /** `heroId` has Scrap: one of its cards destroyed Cover this Round (on the area centred on `to`). */
  ScrapGained = "scrapGained",
  /** The Discard of `heroId` was shuffled into its empty Deck; `amount` is the number of cards shuffled. */
  DeckShuffled = "deckShuffled",
  /** A Hero waited: it did nothing in this Tick (`ActionKind.Wait`). */
  Wait = "wait",
  /** A Hero has no card left in its Deck and Discard after the Resolution; it is removed from the match. */
  Exhausted = "exhausted",
  /** `squad` took the zone `zone` (index in `ZONES`) from the enemy and earned `amount` Credits (0 when the bonus is off). Public; `heroId` is empty. */
  ZoneTakenOver = "zoneTakenOver",
}

/** Why an Attack missed when it fired (a Declared Target is checked in that Tick, ADR 0013). */
export enum AttackFailReason {
  /** The Declared Target was not visible to the attacker's Squad any more. Reveals nothing about the real target. */
  NotVisible = "notVisible",
  TargetExhausted = "targetExhausted",
  OutOfRange = "outOfRange",
  TooClose = "tooClose",
  NoLineOfSight = "noLineOfSight",
  FullCover = "fullCover",
}

/** Something that happened during a Resolution, for playback. Events of the same Tick play together. */
export interface MatchEvent {
  kind: EventKind;
  /** 1-based Tick of the Resolution. */
  tick: number;
  heroId: string;
  /** Where the Hero stands before the step, or stays when blocked; absent for non-movement events. */
  from?: GridPosition;
  /** The tile entered; absent when blocked. */
  to?: GridPosition;
  /** Shield gained, for `ShieldGained`; cards shuffled, for `DeckShuffled`. */
  amount?: number;
  /** The Hero attacked, for `AttackHit` and `AttackFailed`. */
  targetId?: string;
  /** Damage absorbed by Shield, for `AttackHit`. */
  absorbed?: number;
  /** Crossfire damage added to this hit (0 or 1), for `AttackHit`. Set on the first event of a hit that splits at a shuffle. */
  crossfire?: number;
  /**
   * Cards removed from the target's Deck (Deck Damage), for `AttackHit`. An Attack that empties the Deck
   * gives AttackHit, DeckShuffled, AttackHit: the damage is the sum, the order is the order of the piles.
   */
  damage?: number;
  /** Damage the Marked state of the target added to this hit (1), for `AttackHit`; absent when none. */
  marked?: number;
  /** True when the Cover that was placed is Full Cover, for `CoverPlaced`. */
  full?: boolean;
  /** True when Half Cover on the target's tile reduced the damage, for `AttackHit`. */
  halfCover?: boolean;
  /** Damage a close-range effect added to this hit (the "CLOSE +1" of Handle With Care at Range 1), for `AttackHit`; absent when none. */
  closeBonus?: number;
  /**
   * The Hero that played the card, for a `ShieldGained` from a card and for a `Pull` (`heroId` is the receiver of the
   * Shield, or the pulled Hero). A Squad that does not see the caster of a `Pull` does not get this field.
   */
  casterId?: string;
  /** The card that caused the event (for example "Slam Shot"); absent for events no card causes, such as Block. */
  card?: string;
  /** Why the Attack missed, for `AttackFailed`. */
  reason?: AttackFailReason;
  /** Range in tiles (Chebyshev) between attacker and target, for `AttackHit` and `AttackFailed` (not for `NotVisible`). */
  distance?: number;
  /** The tile an area Attack (Urban Renewal) was aimed at, for its `AttackHit` and `AttackFailed`. */
  tile?: GridPosition;
  /** The Squad that took the zone, for `ZoneTakenOver`. */
  squad?: SquadId;
  /** The index of the zone in `ZONES`, for `ZoneTakenOver`. */
  zone?: number;
}

export interface SubmitResult {
  /** The view after the Resolution, already at the start of the next Round. */
  view: SquadView;
  events: readonly MatchEvent[];
}

/** A Seat: one of the three places of a Squad, each controlling one Hero (ADR 0028). The index is the Hero's Drop Point order. */
export type SeatId = `${SquadId}-${0 | 1 | 2}`;

export const SEAT_INDICES = [0, 1, 2] as const;

export const seatId = (squad: SquadId, index: 0 | 1 | 2): SeatId => `${squad}-${index}`;

/** The six Seats of a match, Left Squad first. */
export const ALL_SEATS: readonly SeatId[] = [SquadId.Left, SquadId.Right].flatMap((squad) => SEAT_INDICES.map((index) => seatId(squad, index)));

export const squadOfSeat = (seat: SeatId): SquadId => (seat.startsWith(SquadId.Left) ? SquadId.Left : SquadId.Right);

/** Who plays a Seat: a human who chose a Hero class, or the AI, which takes a class no human of the Squad chose. */
export type SeatSetup = { kind: "human"; heroClass: HeroClass } | { kind: "ai" };

/** A Hero of the viewing Squad other than the Seat's own: its Hand is not shown (ADR 0017). */
export type AllyView = Omit<HeroView, "hand">;

/**
 * What one Seat may know: the Squad View with only its own Hero's Hand. Allied Heroes show what a Visible enemy
 * shows plus their state, never Hand, Energy or Queue. Fog of War is per Squad.
 */
export interface SeatView extends Omit<SquadView, "heroes"> {
  seat: SeatId;
  ownHero: HeroView;
  allies: readonly AllyView[];
}

/** Who has committed in the current Round: counts of commitment only, never the content of a plan. */
export interface CommitState {
  round: number;
  /** Absolute time (milliseconds, same clock as the `now` passed to the host) when the planning timer ends; absent once the match is over. */
  deadline?: number;
  seats: readonly { seat: SeatId; kind: SeatSetup["kind"]; committed: boolean }[];
}

/** Seat-level Match Host (ADR 0028): one plan per Seat. Asynchronous so a network host can implement it. Time is always passed in. */
export interface SeatMatchHost {
  getSeatView(seat: SeatId): Promise<SeatView>;
  /** The events of the last Resolution that the Seat's Squad perceived; empty before the first. */
  getSeatEvents(seat: SeatId): Promise<readonly MatchEvent[]>;
  /** Hands in (or replaces) the plan of the Seat's own Hero. Resolves the Round when every human Seat has committed. */
  submitPlan(seat: SeatId, plan: HeroPlan, now: number): Promise<CommitState>;
  /** Resolves the Round if the planning timer has ended or every human Seat has committed. */
  advance(now: number): Promise<CommitState>;
  commitState(): Promise<CommitState>;
}

/** Asynchronous so a network host can replace the local one without changing callers. */
export interface MatchHost {
  getSquadView(squad: SquadId): Promise<SquadView>;
  submitPlan(plan: SquadPlan): Promise<SubmitResult>;
  /**
   * What the AI will plan for these allied Heroes of the Squad if the player leaves them out of the
   * submitted plan. It depends on the Squad View only, so it does not change with the player's plan.
   */
  getAllyPlan(squad: SquadId, heroIds: readonly string[]): Promise<SquadPlan>;
}
