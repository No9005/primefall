// The Seat-level Match Host (ADR 0028, updating ADR 0017): six Seats, one plan per Seat. Pure game logic with
// no transport, clock or random source: time is passed in, and a network host or the local host wraps it.

import { type AiStyle, aiStyleFor } from "../ai/style";
import { planSquad } from "../ai/planner";
import { type MatchEvent } from "../simulation/events";
import { ALL_SEATS, SEAT_INDICES, type SeatId, seatId, type SeatSetup, SquadId, squadOfSeat } from "../rules/squads";
import { type SeatView, type SquadView } from "../simulation/views";
import { buildSeatView, buildSquadView, seatHero } from "../simulation/build-views";
import { createMatch, DEFAULT_SQUADS, type MatchState, type SquadComposition, startRound } from "../simulation/match";
import { ActionKind, type HeroPlan, type SquadPlan, validateSeatPlan } from "../simulation/plan";
import { getSquadEvents } from "../simulation/perceived-events";
import { resolveRound } from "../simulation/resolution";
import { type MatchRules, MAX_QUEUE_LENGTH, PLANNING_TIMER_SECONDS } from "../rules/numbers";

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

/** Plans Heroes of a Squad from its view; the browser passes one that runs the search in a Web Worker. */
export type SquadPlanner = (view: SquadView, heroIds: readonly string[] | undefined, style: AiStyle, seed: number) => Promise<SquadPlan>;

export const planOnThisThread: SquadPlanner = async (view, heroIds, style, seed) => planSquad(view, heroIds, style, seed);

/** The six Seats of a match; a Squad lists its Seats in Drop Point order. */
export type SeatSetups = Record<SeatId, SeatSetup>;

/** Six AI Seats: the same match as today's AI against AI. */
export const allAiSeats = (): SeatSetups => Object.fromEntries(ALL_SEATS.map((seat) => [seat, { kind: "ai" }])) as SeatSetups;

/**
 * The Hero classes of a Squad: a human Seat plays the class it chose; an AI Seat takes, in order, the classes of the
 * default Squad that no human Seat of the Squad chose.
 */
export function squadComposition(squad: SquadId, seats: SeatSetups): SquadComposition {
  const setups = SEAT_INDICES.map((index) => seats[seatId(squad, index)]);
  const chosen = new Set(setups.flatMap((setup) => (setup.kind === "human" ? [setup.heroClass] : [])));
  const free = DEFAULT_SQUADS[squad].filter((heroClass) => !chosen.has(heroClass));
  let nextFree = 0;
  return setups.map((setup) => (setup.kind === "human" ? setup.heroClass : free[nextFree++ % free.length]!)) as unknown as SquadComposition;
}

export interface SeatHostOptions {
  seed: number;
  seats: SeatSetups;
  /** The time the first Round starts, on the clock of every later `now`. */
  now: number;
  rules?: MatchRules;
  planner?: SquadPlanner;
  /** The planning timer of a Round, in milliseconds. */
  planningMs?: number;
  /** Resumes a saved match (at the start of a Round) instead of starting a new one; `seats` must agree with its Heroes. */
  match?: MatchState;
}

export interface SeatHost extends SeatMatchHost {
  readonly seed: number;
  /** What the AI plans for the Hero of a Seat in the current Round (Takeover). It depends on the Match State and the seed only. */
  planAsAi(seat: SeatId): Promise<HeroPlan>;
  /** The Match State at the start of the current Round. Server side only: a client never gets it (ADR 0017). */
  matchState(): MatchState;
}

/** Starts a match at Round 1 with all Hands drawn. */
export function createSeatHost(options: SeatHostOptions): SeatHost {
  const { seats, planner = planOnThisThread, planningMs = PLANNING_TIMER_SECONDS * 1000 } = options;
  const compositions = { [SquadId.Left]: squadComposition(SquadId.Left, seats), [SquadId.Right]: squadComposition(SquadId.Right, seats) };
  let match = options.match ?? startRound(createMatch(options.seed, options.rules, compositions));
  let deadline = options.now + planningMs;
  const plans = new Map<SeatId, HeroPlan>();
  let lastEvents: Record<SquadId, readonly MatchEvent[]> = { [SquadId.Left]: [], [SquadId.Right]: [] };
  let resolving: Promise<void> | undefined;

  const humanSeats = ALL_SEATS.filter((seat) => seats[seat].kind === "human");
  const allCommitted = () => humanSeats.every((seat) => plans.has(seat));

  const state = (): CommitState => ({
    round: match.round,
    ...(match.result ? {} : { deadline }),
    seats: ALL_SEATS.map((seat) => ({ seat, kind: seats[seat].kind, committed: seats[seat].kind === "ai" || plans.has(seat) })),
  });

  /** The plan of a Squad: the AI Seats' Heroes together, and each human Seat's plan, or Wait when it handed none in. */
  async function planOf(round: MatchState, squad: SquadId): Promise<SquadPlan> {
    const squadSeats = SEAT_INDICES.map((index) => seatId(squad, index));
    const aiHeroIds = squadSeats.filter((seat) => seats[seat].kind === "ai").map((seat) => seatHero(round, seat).id);
    const ai = aiHeroIds.length === 0 ? [] : (await planner(buildSquadView(round, squad), aiHeroIds.length === squadSeats.length ? undefined : aiHeroIds, aiStyleFor(round.seed, squad), round.seed)).heroes;
    const humans = squadSeats.filter((seat) => seats[seat].kind === "human").map((seat): HeroPlan => {
      const heroId = seatHero(round, seat).id;
      return plans.get(seat) ?? { heroId, queue: Array.from({ length: MAX_QUEUE_LENGTH }, () => ({ kind: ActionKind.Wait as const })) };
    });
    return { squad, heroes: [...ai, ...humans] };
  }

  async function resolve(now: number): Promise<void> {
    const round = match;
    const roundPlans = await Promise.all([SquadId.Left, SquadId.Right].map((squad) => planOf(round, squad)));
    if (match !== round) throw new Error("The Round changed while the AI was planning.");
    const resolution = resolveRound(round, roundPlans);
    lastEvents = { [SquadId.Left]: getSquadEvents(SquadId.Left, resolution), [SquadId.Right]: getSquadEvents(SquadId.Right, resolution) };
    // A finished match stays at the Round it ended in.
    match = resolution.match.result ? resolution.match : startRound(resolution.match);
    plans.clear();
    deadline = now + planningMs;
  }

  async function advance(now: number): Promise<CommitState> {
    // A Resolution in progress finishes first; a failed one leaves the Round open for another try.
    if (resolving) await resolving.catch(() => undefined);
    if (!match.result && (allCommitted() || now >= deadline)) {
      resolving = resolve(now);
      try {
        await resolving;
      } finally {
        resolving = undefined;
      }
    }
    return state();
  }

  return {
    seed: options.seed,
    async getSeatView(seat: SeatId): Promise<SeatView> {
      return buildSeatView(match, seat);
    },
    async getSeatEvents(seat: SeatId): Promise<readonly MatchEvent[]> {
      return lastEvents[squadOfSeat(seat)];
    },
    async submitPlan(seat: SeatId, plan: HeroPlan, now: number): Promise<CommitState> {
      if (match.result) throw new Error("The match is over.");
      if (seats[seat].kind !== "human") throw new Error(`Seat ${seat} is played by the AI.`);
      const issues = validateSeatPlan(buildSeatView(match, seat), plan);
      if (issues.length > 0) throw new Error(`Invalid plan: ${issues.map((issue) => issue.message).join(" ")}`);
      plans.set(seat, plan);
      return advance(now);
    },
    advance,
    async planAsAi(seat: SeatId): Promise<HeroPlan> {
      const squad = squadOfSeat(seat);
      const hero = seatHero(match, seat);
      const planned = await planner(buildSquadView(match, squad), [hero.id], aiStyleFor(match.seed, squad), match.seed);
      const plan = planned.heroes.find((entry) => entry.heroId === hero.id);
      if (!plan) throw new Error(`The AI made no plan for Seat ${seat}.`);
      return plan;
    },
    async commitState(): Promise<CommitState> {
      return state();
    },
    matchState: () => match,
  };
}
