// What the player plans for the Own Hero in one Round, and the card whose use is in progress: one state and the actions that
// change it. The planning screen dispatches the actions from taps, drags and keys; the rules of a plan stay in game-core
// (`validateSeatPlan`), this only builds the Queue the way the taps do.

import { type CardIndex, CardTarget, type GridPosition, HERO_DECKS, type HeroClass, type QueuedAction } from "game-core";
import type { MatchView } from "../match/match-view";
import { applyDrop, type DropUse } from "./card-drag";
import { type Face, IDLE, openCard, type PullState } from "./card-pull";
import { undoTarget } from "./planning-keys";
import { actionUsesCard, addWaitAction, CardUse, moveAction, primaryAction, removeQueueAction, selectHero, unpitchCard } from "./planning-selection";

/** The Own Hero of the view: the Hero the player plans for. */
export type OwnHero = MatchView["ownHero"];
/** Applies a planning action. */
export type Dispatch = (action: PlanningAction) => void;

export interface PlanningState {
  selectedId: string;
  queue: readonly QueuedAction[];
  pitched: readonly CardIndex[];
  /** The card of a Move that waits for the player to tap its tile. */
  armed: CardIndex | undefined;
  /** The card of a Primary effect that waits for the player to tap its target. */
  aiming: CardIndex | undefined;
  /** The card in the Hand that is pressed or pulled out (card-pull.ts); the faces of its uses are shown. */
  pull: PullState;
}

/** The Hero whose cards are used: the Deck they come from and the target of a card that aims at the Hero itself. */
interface CardOwner {
  heroId: string;
  heroClass: HeroClass;
}

/** A use chosen on the faces of a pulled card. */
interface ChosenUse {
  card: CardIndex;
  face: Face;
  owner: CardOwner;
}

export type PlanningAction =
  /** The player selects a Hero; the Queue and the pitched cards belong to the selected Hero. */
  | { kind: "select"; heroId: string; playing: boolean }
  /** The pull of a card moved on (pressed, dragged, parked, released); a released pull may have chosen a use. */
  | { kind: "pull"; pull: PullState; chosen?: ChosenUse }
  /** A pulled card was dropped on a place that takes it. */
  | { kind: "drop"; card: CardIndex; drop: DropUse }
  /** A tap on a card: a used card is freed again, a free one opens when `opens`. */
  | { kind: "toggleCard"; card: CardIndex; opens: boolean }
  | { kind: "wait" }
  /** The card waiting for a tile or a target is taken back. */
  | { kind: "cancelUse" }
  /** The card waiting for a tile or a target and the pulled card are taken back. */
  | { kind: "putBack" }
  /** The target of the aimed card was tapped. */
  | { kind: "aimAtHero"; targetId: string }
  /** A tile was tapped: the target of a card aimed at a tile, or else the destination of the armed Move. */
  | { kind: "tapTile"; tile: GridPosition; aimsAtTile: boolean; heroId: string }
  | { kind: "removeQueued"; index: number }
  /** Takes back the last Queue entry or, with an empty Queue, the last Pitch. */
  | { kind: "undo" }
  | { kind: "unpitchLast" }
  /** The planning time ran out: the Queue goes empty. */
  | { kind: "clearQueue" }
  /** The plan was committed (by the player or the planning timer): no card stays in use, the plan stays. */
  | { kind: "committed" }
  /** The Resolution was played: the next Round starts with nothing planned. */
  | { kind: "resolved" };

export function initialPlanningState(heroId: string): PlanningState {
  return { selectedId: heroId, queue: [], pitched: [], armed: undefined, aiming: undefined, pull: IDLE };
}

const withoutCardInUse = (state: PlanningState): PlanningState => ({ ...state, armed: undefined, aiming: undefined });

/** Puts a chosen use of a card on its way: straight into the Queue when it needs no target, otherwise to the picking. */
function applyChosenUse(state: PlanningState, { card, face, owner }: ChosenUse): PlanningState {
  const free = withoutCardInUse(state);
  if (face === CardUse.Pitch) return { ...free, pitched: [...free.pitched, card] };
  if (face === CardUse.Move) return { ...free, armed: card };
  if (HERO_DECKS[owner.heroClass][card]!.target === CardTarget.SelfHero) return { ...free, queue: [...free.queue, primaryAction(card, owner.heroId)] };
  return { ...free, aiming: card };
}

function toggleCard(state: PlanningState, card: CardIndex, opens: boolean): PlanningState {
  const free = withoutCardInUse(state);
  if (free.queue.some((action) => actionUsesCard(action, card)) || free.pitched.includes(card)) {
    return { ...free, queue: free.queue.filter((action) => !actionUsesCard(action, card)), pitched: unpitchCard(free.pitched, card), pull: IDLE };
  }
  return opens ? { ...free, pull: openCard(card) } : free;
}

function tapTile(state: PlanningState, { tile, aimsAtTile, heroId }: { tile: GridPosition; aimsAtTile: boolean; heroId: string }): PlanningState {
  if (state.aiming !== undefined && aimsAtTile) return { ...state, queue: [...state.queue, primaryAction(state.aiming, heroId, { tile })], aiming: undefined };
  if (state.armed === undefined) return state;
  return { ...state, queue: [...state.queue, moveAction(state.armed, tile)], armed: undefined };
}

function undo(state: PlanningState): PlanningState {
  const target = undoTarget(state.queue, state.pitched);
  if (target === "queue") return { ...state, queue: removeQueueAction(state.queue, state.queue.length - 1), pull: IDLE };
  if (target === "pitch") return { ...state, pitched: unpitchCard(state.pitched, state.pitched[state.pitched.length - 1]!), pull: IDLE };
  return state;
}

type Handlers = { [Kind in PlanningAction["kind"]]: (state: PlanningState, action: Extract<PlanningAction, { kind: Kind }>) => PlanningState };

/** What each action does to the state. */
const HANDLERS: Handlers = {
  select: (state, { heroId, playing }) => ({ ...state, ...selectHero(state, heroId, playing), aiming: undefined, pull: IDLE }),
  pull: (state, { pull, chosen }) => (chosen ? applyChosenUse({ ...state, pull }, chosen) : { ...state, pull }),
  drop: (state, { card, drop }) => ({ ...withoutCardInUse(state), ...applyDrop(card, drop, state.queue, state.pitched), pull: IDLE }),
  toggleCard: (state, { card, opens }) => toggleCard(state, card, opens),
  wait: (state) => ({ ...withoutCardInUse(state), queue: addWaitAction(state.queue), pull: IDLE }),
  cancelUse: (state) => withoutCardInUse(state),
  putBack: (state) => ({ ...withoutCardInUse(state), pull: IDLE }),
  aimAtHero: (state, { targetId }) => (state.aiming === undefined ? state : { ...state, queue: [...state.queue, primaryAction(state.aiming, targetId)], aiming: undefined }),
  tapTile: (state, action) => tapTile(state, action),
  removeQueued: (state, { index }) => ({ ...withoutCardInUse(state), queue: removeQueueAction(state.queue, index), pull: IDLE }),
  undo: (state) => undo(state),
  unpitchLast: (state) => ({ ...state, pitched: unpitchCard(state.pitched, state.pitched[state.pitched.length - 1]!), pull: IDLE }),
  clearQueue: (state) => ({ ...state, queue: [] }),
  committed: (state) => ({ ...withoutCardInUse(state), pull: IDLE }),
  resolved: (state) => ({ ...withoutCardInUse(state), queue: [], pitched: [], pull: IDLE }),
};

/** The state after one action. Pure: the screen plays the sounds that go with an action. */
export function planningReducer(state: PlanningState, action: PlanningAction): PlanningState {
  const handle = HANDLERS[action.kind] as (state: PlanningState, action: PlanningAction) => PlanningState;
  return handle(state, action);
}
