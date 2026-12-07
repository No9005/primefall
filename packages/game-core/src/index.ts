// Shared entry point: everything a client may import (types, planning-time validation,
// card display data). It must never expose the full Match State (ADR 0017).
// The list is explicit on purpose: what crosses this boundary is decided here, not by every `export` in the modules
// behind it. A name a client does not use stays out (a lint rule forbids `export *` in the entry points).

export const GAME_NAME = "Primefall";

// What a Seat sees of the match, and the events of the Resolution.
export {
  ALL_SEATS,
  AttackFailReason,
  EventKind,
  MatchEndReason,
  seatId,
  squadOfSeat,
  SquadId,
  Visibility,
  ZoneKind,
  type AllyView,
  type CommitState,
  type EnemyView,
  type HeroView,
  type MatchEvent,
  type MatchResult,
  type RevealedArea,
  type ScrapFieldView,
  type SeatId,
  type SeatMatchHost,
  type SeatView,
  type SquadView,
  type VisibleEnemyView,
  type ZoneView,
} from "./host";

// The plan of a Squad and its validation at planning time.
export {
  ActionKind,
  cardRangeArea,
  chebyshevDistance,
  energyPool,
  findMoveCollisions,
  isInCardRange,
  moveDestinations,
  PlanIssueKind,
  queueEnergyCost,
  reachableMoveDestinations,
  validatePlan,
  validateSeatPlan,
  type HeroPlan,
  type MoveCollision,
  type PlanIssue,
  type QueuedAction,
  type RangeTile,
  type SquadPlan,
} from "./plan";

// The cards: what they do, for the hand and the card faces.
export {
  CardTarget,
  CardType,
  cardIndex,
  EffectKind,
  HERO_DECKS,
  HeroClass,
  ignoresCover,
  isPlayableCard,
  withReach,
  type CardDefinition,
  type CardEffect,
  type CardIndex,
} from "./cards";

// The map: its tiles, Cover and lines.
export {
  CoverKind,
  coverAt,
  destroyCover,
  findTiles,
  isStepAllowed,
  isWreck,
  NOTSTROM_MAP,
  parseGrid,
  positionKey,
  samePosition,
  shotLine,
  stepTowards,
  tileAt,
  TileKind,
  withTile,
  withWreck,
  withZoneClosed,
  type Grid,
  type GridPosition,
} from "./notstrom-map";

// The rules the interface shows.
export { CREDITS_TO_WIN, MAX_PLACED_COVER_PER_SQUAD, MAX_QUEUE_LENGTH, PLANNING_TIMER_SECONDS } from "./rules";
