// What a Squad and a Seat may know of the match (ADR 0017): the Squad View and the Seat View. Plain serializable data; the full
// Match State never leaves the host. Fog of War is per Squad.
import type { HeroClass } from "../rules/cards";
import type { Grid, GridPosition } from "../rules/notstrom-map";
import { type SeatId, SquadId } from "../rules/squads";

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

interface UnknownEnemyView extends EnemyIdentity {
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
