// Server entry point: the full simulation (Match State, resolution, Squad Views, AI).
// Only a Match Host may import this; apps/web is forbidden to (ADR 0017).
// The list is explicit on purpose: this is the interface of the simulation, not every helper in it.

export { aiStyleFor, planSquad, type AiStyle } from "./ai/planner";
export { buildSquadView, canSquadSeeHero, createMatch, DEFAULT_SQUADS, recordSightings, startRound, type HeroState, type MatchState, type SquadComposition } from "./simulation/match";
export { allAiSeats, createSeatHost, squadComposition, type SeatHost, type SeatSetups, type SquadPlanner } from "./host/seat-host";
export { getSquadEvents, resolveRound } from "./simulation/resolution";
