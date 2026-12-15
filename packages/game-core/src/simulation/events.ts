// The events of a Resolution, as a Squad perceives them (getSquadEvents): what the client plays back. Plain serializable data.
import type { GridPosition } from "../rules/notstrom-map";
import { SquadId } from "../rules/squads";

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
  /** `squad` took the zone `zone` (index in `zonesOf`) from the enemy and earned `amount` Credits (0 when the bonus is off). Public; `heroId` is empty. */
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
  /** The index of the zone in `zonesOf`, for `ZoneTakenOver`. */
  zone?: number;
}
