// Resolution of a Round (ADR 0013, ADR 0020). Pure and deterministic: the same Match State and plans
// always give the same result. A Round runs Tick by Tick: moves, then attacks and utility, then the Zones.

import { MAX_QUEUE_LENGTH, MOVE_DISTANCE } from "../rules/numbers";
import { type CardDefinition, type CardIndex, CardType, HERO_DECKS } from "../rules/cards";
import { EventKind, type MatchEvent } from "./events";
import { SquadId } from "../rules/squads";
import { recordSightings } from "./sight";
import { type HeroState, type MatchState, refillDeck } from "./match";
import { ActionKind, type QueuedAction, type SquadPlan } from "./plan";
import { withWreck } from "../rules/notstrom-map";
import { resolveMoves } from "./moves";
import { type Attack, resolveAttacks, unpaidDeckDamage } from "./attacks";
import { expireTemporaryEffects, resolveUtility } from "./utility";
import { evaluateMatchEnd } from "./scoring";
import { perceivers, rememberSeenSteps, tagCardEvents, type WithheldField, withheldFields } from "./perceived-events";

export interface ResolutionResult {
  /** The Match State after the Resolution; the Round counter and Hands are unchanged. */
  match: MatchState;
  /** Everything that happened, for all Squads. Clients only ever see `getSquadEvents`. */
  events: readonly MatchEvent[];
  /** Parallel to `events`: the Squads that perceive each event. */
  perceivedBy: readonly (readonly SquadId[])[];
  /**
   * The fields of an event a Squad that perceives it must not get, by index in `events`: a Pull the Squad sees only in
   * part does not tell where the Hero stood, where it passed or who pulled it (`getSquadEvents` drops them).
   */
  withheld: Readonly<Record<number, Readonly<Partial<Record<SquadId, readonly WithheldField[]>>>>>;
}

interface HeroQueue {
  heroId: string;
  /** One entry per planned action; `undefined` marks an action that is illegal and fails (ADR 0013). */
  queue: readonly (QueuedAction | undefined)[];
  /** The Hand cards that leave the Hand: each at most once, and only cards the Hero holds. */
  spent: CardIndex[];
}

/** The card an action plays. */
const playedCard = (hero: HeroState, action: { card: CardIndex }): CardDefinition => HERO_DECKS[hero.heroClass][action.card]!;

/**
 * Drops what the host should have validated, so the simulation is safe on its own: a card that is not in
 * the Hand or was already used this Round, and every action beyond the Queue limit, fails without
 * affecting the other actions. Pitched cards are claimed first, like in `validatePlan`.
 */
function legalQueues(match: MatchState, plans: readonly SquadPlan[]): HeroQueue[] {
  return plans.flatMap((plan) =>
    plan.heroes.flatMap(({ heroId, queue, pitched = [] }) => {
      const hero = match.heroes.find((candidate) => candidate.id === heroId);
      if (!hero) return [];
      const spent: CardIndex[] = [];
      const claim = (card: CardIndex) => {
        if (!hero.hand.includes(card) || spent.includes(card)) return false;
        spent.push(card);
        return true;
      };
      pitched.forEach(claim);
      const legal = queue.map((action, index) => {
        if (index >= MAX_QUEUE_LENGTH) return undefined;
        if (action.kind === ActionKind.Wait) return action;
        if (!claim(action.card)) return undefined;
        return action;
      });
      return [{ heroId, queue: legal, spent }];
    }),
  );
}

/**
 * Plays out the plans: Tick n resolves the n-th action of every Hero's Queue. Cards used in a Queue
 * leave the Hand for the Discard, whether the action succeeds or fails. An action that is illegal
 * (card not in the Hand, used twice, beyond the Queue limit) fails and costs nothing.
 */
export function resolveRound(previous: MatchState, plans: readonly SquadPlan[]): ResolutionResult {
  const match = structuredClone(previous);
  const queues = legalQueues(match, plans);
  const events: MatchEvent[] = [];
  const perceivedBy: SquadId[][] = [];
  const withheld: Record<number, Partial<Record<SquadId, readonly WithheldField[]>>> = {};
  // Judged at the end of each Tick, when Heroes stand where the Tick left them; also feeds Ghost memory.
  const endTick = () => {
    const first = perceivedBy.length;
    perceivedBy.push(...perceivers(match, events, first));
    Object.assign(withheld, withheldFields(match, events, perceivedBy, first));
    rememberSeenSteps(match, events, perceivedBy, first);
    recordSightings(match);
  };

  // Cargo Hook can name a Ghost: it aims at what the Squad remembered when the Resolution began, not at later sightings.
  const ghostTiles = structuredClone(match.ghosts);
  const ticks = Math.max(0, ...queues.map(({ queue }) => queue.length));
  for (let tick = 1; tick <= ticks; tick++) {
    resolveTick(match, tick, queues, ghostTiles, events);
    endTick();
  }
  settleRound(match, queues, events, Math.max(ticks, 1));
  endTick();
  return { match, events, perceivedBy, withheld };
}

/** The action each living Hero plays in a Tick; an illegal action in the Queue fails here without effect. */
function actionsOfTick(match: MatchState, tick: number, queues: readonly HeroQueue[], events: MatchEvent[]): { hero: HeroState; action: QueuedAction }[] {
  return match.heroes.filter((hero) => !hero.exhausted).flatMap((hero) => {
    const queue = queues.find(({ heroId }) => heroId === hero.id)?.queue;
    if (queue && tick <= queue.length && !queue[tick - 1]) {
      events.push({ kind: EventKind.ActionFailed, tick, heroId: hero.id });
    }
    const action = queue?.[tick - 1];
    return action ? [{ hero, action }] : [];
  });
}

/** One Tick, in the order of ADR 0013: Waits, Utility cards, Moves, then Attacks. */
function resolveTick(match: MatchState, tick: number, queues: readonly HeroQueue[], ghostTiles: MatchState["ghosts"], events: MatchEvent[]): void {
  const actions = actionsOfTick(match, tick, queues, events);
  for (const { hero, action } of actions) {
    if (action.kind === ActionKind.Wait) events.push({ kind: EventKind.Wait, tick, heroId: hero.id });
  }
  for (const { hero, action } of actions) {
    if (action.kind !== ActionKind.Primary) continue;
    const card = playedCard(hero, action);
    if (card.type !== CardType.Utility) continue;
    const first = events.length;
    resolveUtility(match, tick, events, { caster: hero, card, targetId: action.target, tile: action.tile, ghostTile: ghostTiles[hero.squad][action.target]?.position });
    tagCardEvents(match, events, first, { caster: hero, card });
  }
  const movers = actions.flatMap(({ hero, action }) => {
    if (action.kind !== ActionKind.Move) return [];
    return [{ heroId: hero.id, destination: action.destination, distance: MOVE_DISTANCE }];
  });
  resolveMoves(match, tick, movers, events);
  const attacks: Attack[] = actions.flatMap(({ hero, action }) =>
    action.kind === ActionKind.Primary && playedCard(hero, action).type === CardType.Attack
      ? [{
          hero,
          card: playedCard(hero, action),
          targetId: action.target,
          tile: action.tile,
        }]
      : [],
  );
  resolveAttacks(match, tick, attacks, events);
}

/** The end of the Resolution: used cards go to the Discard, effects of the Round expire, Decks refill, Exhaustion and the end of the match are judged (ADR 0006). */
function settleRound(match: MatchState, queues: readonly HeroQueue[], events: MatchEvent[], lastTick: number): void {
  // Pitched and queued cards leave the Hand for the Discard; Energy and Shield expire with the Round.
  for (const { heroId, spent } of queues) {
    const hero = match.heroes.find((candidate) => candidate.id === heroId)!;
    if (hero.exhausted) continue;
    // Unpaid Deck Damage exiles used cards first, so a Hero cannot cycle its last cards through the Hand to dodge damage.
    let unpaid = unpaidDeckDamage.get(match)?.get(heroId) ?? 0;
    for (const card of spent) {
      hero.hand.splice(hero.hand.indexOf(card), 1);
      if (unpaid > 0) {
        hero.exile.push(card);
        unpaid -= 1;
      } else {
        hero.discard.push(card);
      }
    }
  }
  for (const hero of match.heroes) {
    hero.shield = 0;
    hero.slow = Math.max(0, hero.slow - 1);
    hero.hidden = Math.max(0, hero.hidden - 1);
    hero.marked = Math.max(0, hero.marked - 1);
    hero.scrap = false;
  }
  expireTemporaryEffects(match);
  // An empty Deck is refilled from the Discard right now. Exhaustion takes effect only after that, when no
  // card is left to take or draw, so a Hero whose cards ran out mid-Resolution finished its Queue (ADR 0006).
  for (const hero of match.heroes.filter((candidate) => !candidate.exhausted)) {
    const shuffled = refillDeck(match, hero);
    if (shuffled > 0) events.push({ kind: EventKind.DeckShuffled, tick: lastTick, heroId: hero.id, amount: shuffled });
  }
  for (const hero of match.heroes.filter((candidate) => !candidate.exhausted && candidate.deck.length === 0)) {
    hero.exhausted = true;
    match.grid = withWreck(match.grid, hero.position);
    events.push({ kind: EventKind.Exhausted, tick: lastTick, heroId: hero.id });
  }
  evaluateMatchEnd(match, events, lastTick);
}
