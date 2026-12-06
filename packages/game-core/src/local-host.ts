// Local host entry point: runs the server-side simulation inside the browser for the offline
// prototype behind the same interface a network host will use later (ADR 0017).

import { aiStyleFor } from "./ai";
import type { HeroClass } from "./cards";
import { ALL_SEATS, type MatchEvent, type MatchHost, type MatchRules, type SeatId, seatId, type SeatView, SquadId, squadOfSeat, type SquadView, type SubmitResult } from "./host";
import { allAiSeats, createSeatHost, planOnThisThread, type SeatHost, type SeatSetups, type SquadPlanner } from "./seat-host";
import { buildSquadView, createMatch, type MatchState, recordSightings, seatHero, startRound, ZONES } from "./match";
import { type HeroPlan, type SquadPlan, validatePlan } from "./plan";
import { TileKind, withWreck } from "./notstrom-map";
import { getSquadEvents, resolveRound } from "./resolution";
import { SERVER_ENTRY } from "./server";

export const LOCAL_HOST_ENTRY = "game-core/local-host" as const;
export const LOCAL_HOST_BACKEND = SERVER_ENTRY;

/** Schema version of a saved match; bump it whenever the Match State changes shape. */
export const SNAPSHOT_VERSION = 2;

export type { SeatHost, SquadPlanner };

/**
 * The offline game as a Seat host: one human Seat (the first of the Left Squad, playing `heroClass`) and five AI
 * Seats, without the `LocalSeatMatch` wrapper the web app uses. `createLocalHost` (Squad level) stays for the tests.
 */
export function createLocalSeatHost(seed: number, heroClass: HeroClass, now: number, rules?: MatchRules, planner?: SquadPlanner): SeatHost {
  const seats = { ...allAiSeats(), [seatId(SquadId.Left, 0)]: { kind: "human", heroClass } } satisfies SeatSetups;
  return createSeatHost({ seed, seats, now, ...(rules ? { rules } : {}), ...(planner ? { planner } : {}) });
}

/** A local host can save the running match as text, to resume it later. */
export interface LocalMatchHost extends MatchHost {
  /** The match seed, shown for bug reports. */
  readonly seed: number;
  /** The Match State at the start of the current Round, tagged with `SNAPSHOT_VERSION`. */
  snapshot(): string;
}

/** Starts a match at Round 1 with all Hands drawn. The AI plans the enemy Squad and the allied Heroes the player leaves out of a plan. */
export function createLocalHost(seed: number, rules?: MatchRules, planner: SquadPlanner = planOnThisThread): LocalMatchHost {
  return hostFor(startRound(createMatch(seed, rules)), planner);
}

/** Resumes a saved match. Returns undefined if the text is unreadable or has another schema version. */
export function restoreLocalHost(snapshot: string, planner: SquadPlanner = planOnThisThread): LocalMatchHost | undefined {
  const match = parseSnapshot(snapshot);
  return match && hostFor(match, planner);
}

/** The Match State of a saved match, upgraded to the current shape; undefined if the text is unreadable or has another schema version. */
function parseSnapshot(snapshot: string): MatchState | undefined {
  try {
    const saved: unknown = JSON.parse(snapshot);
    if (typeof saved !== "object" || saved === null) return undefined;
    const { version, match } = saved as { version?: unknown; match?: Partial<MatchState> };
    // Version 1 is the same shape without rules. A match saved in the removed Attack and Defend mode cannot be resumed.
    if ((match as { mode?: { kind?: string } } | undefined)?.mode?.kind === "attackAndDefend") return undefined;
    if ((version !== SNAPSHOT_VERSION && version !== 1) || typeof match !== "object" || match === null) return undefined;
    if (!Array.isArray(match.heroes) || typeof match.round !== "number" || typeof match.rngState !== "number") return undefined;
    return upgradeSavedMatch(match as MatchState);
  } catch {
    return undefined;
  }
}

/** A match saved when the Drop Point was still called "spawn" stores that name in its grid. */
function withDropPoints(match: MatchState): MatchState {
  const stale = match.grid.tiles.some((line) => line.some((tile) => (tile as string) === "spawn"));
  if (!stale) return match;
  const tiles = match.grid.tiles.map((line) => line.map((tile) => ((tile as string) === "spawn" ? TileKind.DropPoint : tile)));
  return { ...match, grid: { ...match.grid, tiles } };
}

/**
 * A match saved before Exhausted Heroes left Half Cover has no wrecks: every Exhausted Hero in it leaves Half
 * Cover on its tile now, and each Squad knows the wrecks it could have seen.
 */
function upgradeSavedMatch(match: MatchState): MatchState {
  match = withDropPoints(match);
  if (match.rules === undefined) match = { ...match, rules: {} };
  // Matches saved before the Credits start with none.
  if (match.scores === undefined) match = { ...match, scores: { [SquadId.Left]: 0, [SquadId.Right]: 0 }, zoneControl: ZONES.map(() => ({ contested: false })) };
  if (match.takeoverCooldown === undefined) match = { ...match, takeoverCooldown: ZONES.map(() => 0) };
  // Matches saved before Tilly's Scrap have no Scrap Fields and no Scrap.
  if (match.scrapFields === undefined) match = { ...match, scrapFields: [], heroes: match.heroes.map((hero) => ({ ...hero, scrap: false })) };
  if (match.knownWrecks !== undefined) return match;
  const grid = match.heroes.filter((hero) => hero.exhausted).reduce((current, hero) => withWreck(current, hero.position), match.grid);
  const upgraded: MatchState = { ...match, grid, knownWrecks: { [SquadId.Left]: [], [SquadId.Right]: [] } };
  recordSightings(upgraded);
  return upgraded;
}

function hostFor(initial: MatchState, planner: SquadPlanner): LocalMatchHost {
  let match = initial;
  return {
    seed: initial.seed,
    snapshot: () => JSON.stringify({ version: SNAPSHOT_VERSION, match }),
    async getSquadView(squad: SquadId): Promise<SquadView> {
      return buildSquadView(match, squad);
    },
    async getAllyPlan(squad: SquadId, heroIds: readonly string[]): Promise<SquadPlan> {
      return planner(buildSquadView(match, squad), heroIds, aiStyleFor(match.seed, squad), match.seed);
    },
    async submitPlan(plan: SquadPlan): Promise<SubmitResult> {
      if (match.result) throw new Error("The match is over.");
      const issues = validatePlan(buildSquadView(match, plan.squad), plan);
      if (issues.length > 0) throw new Error(`Invalid plan: ${issues.map((issue) => issue.message).join(" ")}`);
      // The AI plans from Squad Views only: every enemy Hero, and the allied Heroes the player did not plan.
      const planned = new Set(plan.heroes.map((hero) => hero.heroId));
      const allyView = buildSquadView(match, plan.squad);
      const allyIds = allyView.heroes.filter((hero) => !planned.has(hero.id)).map((hero) => hero.id);
      const enemySquad = plan.squad === SquadId.Left ? SquadId.Right : SquadId.Left;
      const round = match;
      // The search may run in a Worker; Resolution waits for both plans.
      const [allyAi, enemyAi] = await Promise.all([
        planner(allyView, allyIds, aiStyleFor(round.seed, plan.squad), round.seed),
        planner(buildSquadView(round, enemySquad), undefined, aiStyleFor(round.seed, enemySquad), round.seed),
      ]);
      if (match !== round) throw new Error("The Round changed while the AI was planning.");
      const resolution = resolveRound(match, [{ ...plan, heroes: [...plan.heroes, ...allyAi.heroes] }, enemyAi]);
      // A finished match stays at the Round it ended in.
      match = resolution.match.result ? resolution.match : startRound(resolution.match);
      return { view: buildSquadView(match, plan.squad), events: getSquadEvents(plan.squad, resolution) };
    },
  };
}

/** What a Seat gets back from a Round it planned: its view of the next Round and the events it perceived. */
export interface SeatRoundResult {
  view: SeatView;
  events: readonly MatchEvent[];
}

/**
 * The offline game for the UI: one human Seat, five AI Seats, saved and resumed as text. The AI Seats of the human's Squad
 * plan inside the host; `getAllyPlan` shows what they will do this Round (the same plan the Resolution uses).
 */
export interface LocalSeatMatch {
  /** The match seed, shown for bug reports. */
  readonly seed: number;
  /** The human's Seat. */
  readonly seat: SeatId;
  getSeatView(): Promise<SeatView>;
  /** What the AI Seats of the human's Squad plan this Round, to draw their paths. */
  getAllyPlan(): Promise<SquadPlan>;
  /** Hands in the plan of the human's Hero; the Round resolves at once, because every other Seat is the AI. */
  submitPlan(plan: HeroPlan): Promise<SeatRoundResult>;
  /** The Match State at the start of the current Round, tagged with `SNAPSHOT_VERSION`. */
  snapshot(): string;
}

/** A new offline match: the human takes the first Seat of the Left Squad and plays `heroClass`. */
export function createLocalSeatMatch(seed: number, heroClass: HeroClass, planner: SquadPlanner = planOnThisThread, rules?: MatchRules): LocalSeatMatch {
  const seat = seatId(SquadId.Left, 0);
  return seatMatchFor(createSeatHost({ seed, seats: humanSeat(seat, heroClass), now: 0, ...(rules ? { rules } : {}), planner }), seat, planner);
}

/**
 * Resumes a saved match with the human in `seat`. A match saved before Seats existed has no Seat, only the class of the
 * Own Hero (the Bruiser if it did not remember one): its Seat is the one of that class in the Left Squad.
 * Returns undefined if the text is unreadable or has another schema version.
 */
export function restoreLocalSeatMatch(snapshot: string, own: { seat: SeatId } | { legacyHeroClass: HeroClass }, planner: SquadPlanner = planOnThisThread): LocalSeatMatch | undefined {
  const match = parseSnapshot(snapshot);
  if (!match) return undefined;
  const seat = "seat" in own ? own.seat : legacySeat(match, own.legacyHeroClass);
  if (!seat || !ALL_SEATS.includes(seat) || squadOfSeat(seat) !== SquadId.Left) return undefined;
  const host = createSeatHost({ seed: match.seed, seats: humanSeat(seat, seatHero(match, seat).heroClass), now: 0, match, planner });
  return seatMatchFor(host, seat, planner);
}

function humanSeat(seat: SeatId, heroClass: HeroClass): SeatSetups {
  return { ...allAiSeats(), [seat]: { kind: "human", heroClass } };
}

/** The Left Squad's Seat of the first Hero of `heroClass` (saves made when the Own Hero was told by its class). */
function legacySeat(match: MatchState, heroClass: HeroClass): SeatId | undefined {
  const index = match.heroes.filter((hero) => hero.squad === SquadId.Left).findIndex((hero) => hero.heroClass === heroClass);
  return index < 0 ? undefined : seatId(SquadId.Left, index as 0 | 1 | 2);
}

function seatMatchFor(host: SeatHost, seat: SeatId, planner: SquadPlanner): LocalSeatMatch {
  const squad = squadOfSeat(seat);
  return {
    seed: host.seed,
    seat,
    getSeatView: () => host.getSeatView(seat),
    async getAllyPlan(): Promise<SquadPlan> {
      const match = host.matchState();
      const own = seatHero(match, seat).id;
      const allyIds = buildSquadView(match, squad).heroes.filter((hero) => hero.id !== own).map((hero) => hero.id);
      return planner(buildSquadView(match, squad), allyIds, aiStyleFor(match.seed, squad), match.seed);
    },
    async submitPlan(plan: HeroPlan): Promise<SeatRoundResult> {
      await host.submitPlan(seat, plan, 0);
      return { view: await host.getSeatView(seat), events: await host.getSeatEvents(seat) };
    },
    snapshot: () => JSON.stringify({ version: SNAPSHOT_VERSION, match: host.matchState() }),
  };
}
