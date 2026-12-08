import type { AllyView, SeatView } from "game-core";

/**
 * What the screens read: the Seat's view plus the Squad's Heroes in one list, the Own Hero first. Only the Own Hero has a
 * Hand (`ownHero`); an ally in the list shows what ADR 0017 allows. The Own Hero is told by `ownHero`, never by its class.
 */
export interface MatchView extends SeatView {
  readonly heroes: readonly AllyView[];
}

/** Built once per Round: screens compare views by identity to see a new Round. */
export function matchViewOf(view: SeatView): MatchView {
  return { ...view, heroes: [view.ownHero, ...view.allies] };
}
