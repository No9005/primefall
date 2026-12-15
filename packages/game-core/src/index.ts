// Shared entry point: everything a client may import (types, planning-time validation,
// card display data). It must never expose the full Match State (ADR 0017).
// The list is explicit on purpose: what crosses this boundary is decided here, not by every `export` in the modules
// behind it. A name a client does not use stays out (a lint rule forbids `export *` in the entry points).

// The Squads and their Seats.
export { ALL_SEATS, seatId, squadOfSeat, SquadId, type SeatId } from "./rules/squads";

// What a Seat sees of the match.
export {
  MatchEndReason,
  Visibility,
  ZoneKind,
  type AllyView,
  type EnemyView,
  type HeroView,
  type MatchResult,
  type RevealedArea,
  type ScrapFieldView,
  type SeatView,
  type SquadView,
  type VisibleEnemyView,
  type ZoneView,
} from "./simulation/views";

// The events of the Resolution.
export { AttackFailReason, EventKind, type MatchEvent } from "./simulation/events";

// What a client asks a Match Host (the host itself is server side).
export type { CommitState, SeatMatchHost } from "./host/seat-host";

// The plan of a Squad and its validation at planning time.
export {
  ActionKind,
  cardRangeArea,
  energyPool,
  findMoveCollisions,
  isInCardRange,
  PlanIssueKind,
  queueEnergyCost,
  validatePlan,
  validateSeatPlan,
  type HeroPlan,
  type MoveCollision,
  type PlanIssue,
  type QueuedAction,
  type RangeTile,
  type SquadPlan,
} from "./simulation/plan";

// Movement on the Grid, to show where a Move may go.
export { chebyshevDistance, moveDestinations, reachableMoveDestinations } from "./rules/movement";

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
} from "./rules/cards";

// The map: its tiles, Cover and lines.
export {
  CoverKind,
  coverAt,
  destroyCover,
  findTiles,
  isStepAllowed,
  gridOf,
  isWreck,
  MapId,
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
} from "./rules/notstrom-map";

// The rules the interface shows.
export { CREDITS_TO_WIN, MAX_PLACED_COVER_PER_SQUAD, MAX_QUEUE_LENGTH, PLANNING_TIMER_SECONDS } from "./rules/numbers";
