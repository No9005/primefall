// Server entry point: the full simulation (Match State, resolution, Squad Views, AI).
// Only a Match Host may import this; apps/web is forbidden to (ADR 0017).
// The list is explicit on purpose: this is the interface of the simulation, not every helper in it.

export { aiStyleFor, type AiStyle } from "./ai/style";
export { planSquad } from "./ai/planner";
export { buildSquadView } from "./simulation/build-views";
export { canSquadSeeHero, recordSightings } from "./simulation/sight";
export { createMatch, DEFAULT_SQUADS, startRound, type HeroState, type MatchState, type SquadComposition } from "./simulation/match";
export { allAiSeats, createSeatHost, squadComposition, type SeatHost, type SeatSetups, type SquadPlanner } from "./host/seat-host";
export { getSquadEvents } from "./simulation/perceived-events";
export { resolveRound } from "./simulation/resolution";
