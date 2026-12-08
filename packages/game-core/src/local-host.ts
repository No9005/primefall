// Local host entry point: runs the simulation inside the browser for the offline prototype, behind the same
// interface a network host will use (ADR 0017).

export { createLocalSeatHost, createLocalSeatMatch, restoreLocalSeatMatch, type LocalSeatMatch, type SeatRoundResult } from "./host/offline-match";
export type { SquadPlanner } from "./host/seat-host";
export { SNAPSHOT_VERSION } from "./host/snapshot";
