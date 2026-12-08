// The Deck, Discard and Exile piles of the planning screen, with the Deck Damage burns and the shuffles that play on them.
import { type ReactNode, useRef, useState } from "react";
import type { PlaybackState } from "./resolution-playback";
import { type BurnBatch, NO_BURN_PENDING, settleBurn, shownBurnCounts } from "./deck-burn";
import { DeckBurn } from "./DeckBurn";
import { NO_SHUFFLE_PENDING, settleShuffle, shownDeckAfterShuffle, shownDiscardCount, type ShuffleStep } from "./deck-shuffle";
import { DeckShuffle } from "./DeckShuffle";
import { exhaustionHud } from "./exhaustion-hud";
import type { OwnHero } from "./planning-state";
import { useLatest } from "../use-latest";
import type { DrawState, HandDraw } from "./PlanningHand";

/** The piles of the selected Hero: the Deck as a stack with its count on top, Discard and Exile as a tiny grey row. */
/** Exhaustion (issue 205): a red skull replaces the Deck count; it drops in and shakes once. */
function Skull() {
  return (
    <svg className="deck-skull" width="32" height="32" viewBox="0 0 32 32" role="img" aria-label="Exhausted" data-testid="deck-skull">
      <path
        fill="currentColor"
        d="M16 2C8.8 2 4 7 4 13.5c0 4 1.9 6.6 4.5 8.2V27h4v-3h2v3h3v-3h2v3h4v-5.3c2.6-1.6 4.5-4.2 4.5-8.2C28 7 23.2 2 16 2Zm-5.5 17a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Zm11 0a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
      />
    </svg>
  );
}

/** The pile group of the selected Hero: the Deck, the Discard and the Exile, greyed when its Deck is Exhausted. */
export function PilePanel({
  deck,
  discard,
  exile,
  opacity,
  burn,
  skull,
  greyed,
  resolving }: {
  /** The Resolution runs: the Deck group is dimmed, but not the pile animations inside it. */
  resolving?: boolean;
  deck: number;
  discard: number;
  exile: number;
  opacity: number;
  burn?: ReactNode;
  skull: boolean;
  greyed: boolean;
}) {
  return (
    <div className={`piles${resolving ? " resolving" : ""}`} style={greyed ? undefined : { opacity }}>
      <div className={`pile-minor${greyed ? " exhausted-hud" : ""}`}>
        <span data-testid="discard-count">Discard {discard}</span>
        <span data-testid="exile-count">Exile {exile}</span>
      </div>
      {/* The skull is a sibling of the greyed Deck pile, so the greying never touches it. */}
      <div className="deck-group">
        <div className={`deck-pile${greyed ? " exhausted-hud" : ""}`} data-testid="deck-pile" aria-label={`Deck: ${deck} cards`}>
          {skull ? null : <span className="deck-count">{deck}</span>}
          {burn}
        </div>
        {skull ? <Skull /> : null}
      </div>
    </div>
  );
}

const noop = () => {};

/**
 * The Deck Damage animation (issue 203): hits on the player's Heroes wait in a queue and burn one batch at a time. The shuffle
 * animation (issue 204) waits in the same line, so it plays after the cards burned before it.
 */
export function useDeckAnimations() {
  const [queue, setQueue] = useState<readonly (BurnBatch | ShuffleStep)[]>([]);
  const queueRef = useLatest(queue);
  const [burnPending, setBurnPending] = useState(NO_BURN_PENDING);
  const [shufflePending, setShufflePending] = useState(NO_SHUFFLE_PENDING);
  const nextId = useRef(0);
  return { queue, queueRef, burnPending, shufflePending, nextId, set: { burnQueue: setQueue, burnPending: setBurnPending, shufflePending: setShufflePending } };
}

export type DeckAnimations = ReturnType<typeof useDeckAnimations>;

/** The Deck, Discard and Exile piles as shown: the playback's Deck Damage and shuffles count in once their animations reach them. */
export function pileDisplay(selected: OwnHero, playback: PlaybackState | undefined, deck: DeckAnimations, { draw, drawing }: HandDraw) {
  const burning = deck.queue[0];
  const burnCounts = shownBurnCounts(
    selected.deckCount - (playback?.deckDamage[selected.id] ?? 0) + (playback?.shuffled[selected.id] ?? 0),
    selected.exileCount + (playback?.deckDamage[selected.id] ?? 0),
    deck.burnPending,
    selected.id,
  );
  const shownDeck = shownDeckAfterShuffle(burnCounts.deck, deck.shufflePending, selected.id);
  const shownDiscard = shownDiscardCount(selected.discardCount, playback?.shuffled[selected.id] ?? 0, deck.shufflePending, selected.id);
  const shuffleWhileDrawing = drawing && draw.shuffled > 0 && !draw.shuffleDone;
  const exhaustion = exhaustionHud({
    exhausted: selected.exhausted,
    exhaustedInPlayback: playback?.exhausted.includes(selected.id) ?? false,
    animationsQueued: deck.queue.length > 0,
  });
  return { burning, burnCounts, shownDeck, shownDiscard, shuffleWhileDrawing, exhaustion };
}

export type Piles = ReturnType<typeof pileDisplay>;

/** The Deck Damage and shuffle animations on the Deck pile, one at a time from the queue. */
export function PileAnimations({ selectedId, deck, draw, piles }: { selectedId: string; deck: DeckAnimations; draw: DrawState; piles: Pick<Piles, "burning" | "shuffleWhileDrawing"> }) {
  const { burning, shuffleWhileDrawing } = piles;
  const { burnQueue: setBurnQueue, burnPending: setBurnPending, shufflePending: setShufflePending } = deck.set;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <>
      {burning?.kind === "burn" && (
        <DeckBurn
          key={burning.id}
          cards={burning.cards}
          visible={burning.heroId === selectedId}
          reducedMotion={reducedMotion}
          onLifted={() => setBurnPending((pending) => settleBurn(pending, burning.heroId, "lifted"))}
          onBurned={() => setBurnPending((pending) => settleBurn(pending, burning.heroId, "burned"))}
          onDone={() => setBurnQueue((queued) => queued.filter((batch) => batch.id !== burning.id))}
        />
      )}
      {burning?.kind === "shuffle" && (
        <DeckShuffle
          key={burning.id}
          cards={burning.cards}
          visible={burning.heroId === selectedId}
          reducedMotion={reducedMotion}
          onStart={() => setShufflePending((pending) => settleShuffle(pending, burning.heroId, "started", burning.cards))}
          onDone={() => {
            setShufflePending((pending) => settleShuffle(pending, burning.heroId, "ended", burning.cards));
            setBurnQueue((queued) => queued.filter((step) => step.id !== burning.id));
          }}
        />
      )}
      {shuffleWhileDrawing && <DeckShuffle cards={draw.shuffled} visible reducedMotion={false} onStart={noop} onDone={noop} />}
    </>
  );
}
