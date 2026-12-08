// Local host entry point: runs the server-side simulation inside the browser for the offline
// prototype behind the same interface a network host will use later (ADR 0017).

import { aiStyleFor } from "./ai";
import type { HeroClass } from "./cards";
import { type MatchEvent } from "./events";
import { type MatchRules } from "./rules";
import { ALL_SEATS, type SeatId, seatId, SquadId, squadOfSeat } from "./squads";
import { type SeatView } from "./views";
import { allAiSeats, createSeatHost, planOnThisThread, type SeatHost, type SeatSetups, type SquadPlanner } from "./seat-host";
import { buildSquadView, seatHero } from "./match";
import { legacySeat, parseSnapshot, SNAPSHOT_VERSION, snapshotOf } from "./snapshot";
import type { HeroPlan, SquadPlan } from "./plan";

export { SNAPSHOT_VERSION };
export type { SeatHost, SquadPlanner };

/**
 * The offline game as a Seat host: one human Seat (the first of the Left Squad, playing `heroClass`) and five AI
 * Seats, without the `LocalSeatMatch` wrapper the web app uses.
 */
export function createLocalSeatHost(seed: number, heroClass: HeroClass, now: number, rules?: MatchRules, planner?: SquadPlanner): SeatHost {
  const seats = { ...allAiSeats(), [seatId(SquadId.Left, 0)]: { kind: "human", heroClass } } satisfies SeatSetups;
  return createSeatHost({ seed, seats, now, ...(rules ? { rules } : {}), ...(planner ? { planner } : {}) });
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
    snapshot: () => snapshotOf(host.matchState()),
  };
}
