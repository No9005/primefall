// The Hand of the planning screen and the draw: the fanned cards with their use labels and locks, the Wait card, the undo of a
// Pitch, and the cards that fly in from the Deck pile at the start of a Round (hand-draw.ts).
import { ActionKind, type CardIndex, CardType, HERO_DECKS, HeroClass, type HeroView, type QueuedAction } from "game-core";
import { type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { gameAudio } from "../audio/audio";
import type { MatchView } from "../match/match-view";
import { KeyCap } from "../input-mode";
import { HERO_BASICS } from "../heroes/hero-basics";
import { DesignedCard } from "../cards/card-design";
import { cardAtX, FAN_WIDTH, fanSpacing } from "./hand-fan";
import { drawSchedule, newCards } from "./hand-draw";
import { SHUFFLE_MS, shuffledWhileDrawing } from "./deck-shuffle";
import { actionUsesCard, CARD_USE_LABELS, CardUse } from "./planning-selection";

/** Right of the Hand: the Wait action as a card. */
export function WaitCard({ heroClass, dimmed, disabled, locked, onWait }: { heroClass: HeroClass; dimmed: boolean; disabled: boolean; locked: boolean; onWait: () => void }) {
  const look = HERO_BASICS[heroClass].wait;
  return (
    <button type="button" className={`card designed wait-card${locked ? " locked" : ""}`} aria-label="Wait" disabled={disabled || dimmed} title={locked ? LOCKED_TITLE : undefined} onClick={onWait}>
      <DesignedCard card={{ name: look.name, type: CardType.Utility, energyCost: 0, effects: [] }} width={WAIT_CARD_WIDTH} standard="Wait" art={look.art} />
      {locked && <LockedMark used={false} />}
      <KeyCap keys="W" />
    </button>
  );
}

const WAIT_CARD_WIDTH = 108;

const LOCKED_TITLE = "locked during the Resolution";

const USED_TITLE = "already used this Round";

/** The lock glyph of a locked card, with USED when the card was used this Round; it sits in the visible top of the card. */
function LockedMark({ used }: { used: boolean }) {
  return (
    <span className="card-lock" aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 14 14">
        <path fill="currentColor" d="M7 1a3 3 0 0 0-3 3v2H3v7h8V6h-1V4a3 3 0 0 0-3-3Zm-1.5 3a1.5 1.5 0 0 1 3 0v2h-3V4Z" />
      </svg>
      {used && <span>USED</span>}
    </span>
  );
}

interface HandProps {
  hero: HeroView;
  queue: readonly QueuedAction[];
  pitched: readonly CardIndex[];
  /** The card waiting for a tile (Move 3) or a target (Primary effect). */
  armed: CardIndex | undefined;
  armedLabel: string;
  /** The card pressed or pulled out: it is lifted out of the fan (shown big in the middle of the board). */
  held: CardIndex | undefined;
  /** The card whose use is in progress keeps full opacity; the others get `otherOpacity`. */
  inUse: CardIndex | undefined;
  otherOpacity: number;
  disabled: boolean;
  /** The Resolution plays: the cards show the locked look. */
  locked: boolean;
  onCardClick: (card: CardIndex, event: ReactMouseEvent) => void;
  onCardPointerDown: (card: CardIndex, event: ReactPointerEvent) => void;
  /** A target is being picked: the fan slides away (the selected card is shown as a chip beside it). */
  collapsed: boolean;
  /** Cards still flying in from the Deck pile (the draw animation): they start face down at the pile. */
  arriving: readonly CardIndex[];
}

/** Where the centre of the Deck pile lies relative to the left edge of the fan and to the centre of a card (CSS pixels). */
const PILE_CENTRE_X = -39;

const PILE_TO_CARD_Y = 22;

const ACTION_USE_LABELS: Record<Exclude<ActionKind, ActionKind.Wait>, string> = {
  [ActionKind.Move]: CARD_USE_LABELS[CardUse.Move],
  [ActionKind.Primary]: CARD_USE_LABELS[CardUse.Primary],
};

/** The note on a card of the Hand that is in use: what it does in the Queue, that a Pitch can be undone, or what to pick next. */
function cardUseLabel({ queued, queuedAt, isPitched, armed, armedLabel }: { queued: QueuedAction | undefined; queuedAt: number; isPitched: boolean; armed: boolean; armedLabel: string }): string {
  if (queued && queued.kind !== ActionKind.Wait) return `${ACTION_USE_LABELS[queued.kind]} · #${queuedAt + 1}`;
  if (isPitched) return `${CARD_USE_LABELS[CardUse.Pitch]} · tap to undo`;
  return armed ? armedLabel : "";
}

/** Where a card that is drawn flies in from: the Deck pile, after its turn in the draw (empty for a card that is already in the Hand). */
function arrivalStyle(position: number, arrivalOrder: number, spacing: ReturnType<typeof fanSpacing>): CSSProperties {
  if (arrivalOrder < 0) return {};
  return {
    "--from-x": `${PILE_CENTRE_X - (position * spacing.step + spacing.cardWidth / 2)}px`,
    "--from-y": `${PILE_TO_CARD_Y}px`,
    "--draw-delay": `${drawSchedule(arrivalOrder).start}ms` } as CSSProperties;
}

const cardButtonClass = (type: CardType, { used, locked, lifted }: { used: boolean; locked: boolean; lifted: boolean }) =>
  `card designed ${type}${used ? " used" : ""}${locked ? " locked" : ""}${lifted ? " lifted" : ""}`;

/** The tooltip of a locked card: it was used this Round, or the Resolution is playing. */
function lockedTitle(locked: boolean, used: boolean): string | undefined {
  if (!locked) return undefined;
  return used ? USED_TITLE : LOCKED_TITLE;
}

type PressedCard = (event: ReactPointerEvent<HTMLElement> | ReactMouseEvent<HTMLElement>, fallback: CardIndex) => CardIndex;

/** One card of the fan. */
function HandCard({ hand, cardIndex, position, spacing, pressedCard, hovered }: { hand: HandProps; cardIndex: number; position: number; spacing: ReturnType<typeof fanSpacing>; pressedCard: PressedCard; hovered: boolean }) {
  const { hero, queue, pitched, armed, armedLabel, held, inUse, otherOpacity, disabled, locked, onCardClick, onCardPointerDown, arriving } = hand;
  const card = HERO_DECKS[hero.heroClass][cardIndex]!;
  const queuedAt = queue.findIndex((action) => actionUsesCard(action, cardIndex));
  const queued = queue[queuedAt];
  const isPitched = pitched.includes(cardIndex);
  const used = Boolean(queued || isPitched);
  const use = cardUseLabel({ queued, queuedAt, isPitched, armed: cardIndex === armed, armedLabel });
  const arrivalOrder = arriving.indexOf(cardIndex);
  const dim = inUse !== undefined && cardIndex !== inUse ? otherOpacity : 1;
  return (
    <li
      className={`${arrivalOrder >= 0 ? "arriving" : ""}${hovered ? " hovered" : ""}`.trim() || undefined}
      style={{ "--offset": position - (hero.hand.length - 1) / 2, "--position": position, "--dim": dim, ...arrivalStyle(position, arrivalOrder, spacing) } as CSSProperties}
    >
      <button
        type="button"
        className={cardButtonClass(card.type, { used, locked, lifted: cardIndex === held })}
        aria-label={card.name}
        title={lockedTitle(locked, used)}
        aria-pressed={cardIndex === armed || cardIndex === held || queuedAt >= 0 || isPitched}
        disabled={disabled}
        onClick={(event) => onCardClick(event.detail === 0 ? cardIndex : pressedCard(event, cardIndex), event)}
        onPointerDown={(event) => onCardPointerDown(pressedCard(event, cardIndex), event)}
      >
        <DesignedCard card={card} width={spacing.cardWidth} />
        {use && <span className="card-use">{use}</span>}
        {locked && <LockedMark used={used} />}
        {arrivalOrder >= 0 && <span className="card-back" aria-hidden="true" />}
      </button>
      <KeyCap keys={String(position + 1)} className="card-key" />
    </li>
  );
}

export function Hand(props: HandProps) {
  const { hero, disabled, onCardPointerDown, collapsed, arriving, held, inUse } = props;
  const spacing = fanSpacing(FAN_WIDTH, hero.hand.length);
  // A mouse pointer over the fan raises the card under it. Touch and pen never set it, so a finger pulling a card is not affected (styles.css repeats this for hover-less devices).
  const [hoveredCard, setHoveredCard] = useState<CardIndex | undefined>(undefined);
  const hoverable = !disabled && held === undefined && inUse === undefined;
  // The card under the finger is the one whose strip it is on, however the rotated card boxes overlap.
  const pressedCard: PressedCard = (event, fallback) => {
    const fan = event.currentTarget.closest("ul");
    if (!fan) return fallback;
    const rect = fan.getBoundingClientRect();
    // On a big screen the Hand bar is zoomed (styles.css), so the pointer is measured in fan pixels.
    const x = ((event.clientX - rect.left) * spacing.width) / rect.width;
    return hero.hand[cardAtX(spacing, hero.hand.length, x)] ?? fallback;
  };
  return (
    <ul
      className={`hand${collapsed ? " collapsed" : ""}${arriving.length > 0 ? " drawing" : ""}`}
      aria-label="Hand"
      style={{ "--card-w": `${spacing.cardWidth}px`, "--step": `${spacing.step}px`, width: spacing.width } as CSSProperties}
      // The rotated cards leave gaps in the top band of the fan: a press there grabs the card whose strip it is on.
      onPointerDown={(event) => {
        if (!(event.target as Element).closest("button") && !disabled && hero.hand.length > 0) onCardPointerDown(pressedCard(event, hero.hand[0]!), event);
      }}
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse" || !hoverable) return setHoveredCard(undefined);
        // The raised card reaches above the fan: while the pointer is on it, it stays the hovered one.
        if (hoveredCard !== undefined && (event.target as Element).closest("li.hovered")) return;
        setHoveredCard(pressedCard(event, hero.hand[0]!));
      }}
      onPointerLeave={() => setHoveredCard(undefined)}
      onDragStart={(event) => event.preventDefault()}
    >
      {hero.hand.map((cardIndex, position) => (
        <HandCard key={cardIndex} hand={props} cardIndex={cardIndex} position={position} spacing={spacing} pressedCard={pressedCard} hovered={hoverable && cardIndex === hoveredCard} />
      ))}
    </ul>
  );
}

export interface DrawState {
  view: MatchView;
  heroId: string;
  /** The player's Hand in `view`, to find the new cards of the next Round. */
  hand: readonly CardIndex[];
  /** The cards that fly in, in Hand order. */
  cards: readonly CardIndex[];
  /** How many of them have left the Deck pile. */
  departed: number;
  /** Cards the draw shuffled from the Discard into the Deck before it went on (0 for none), with the Deck count before. */
  shuffled: number;
  deckBefore: number;
  /** The shuffle has ended; the cards fly only after it. */
  shuffleDone: boolean;
  done: boolean;
}

/**
 * The draw of a Round: nothing flies with reduced motion, or when no card is new. `deckBefore` is the Deck count the
 * Resolution left; when the draw needed more cards than that, the Discard was shuffled in first.
 */
function startDraw(view: MatchView, previousHand: readonly CardIndex[] | undefined, deckBefore: number | undefined): DrawState {
  const hero = view.ownHero;
  const cards = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? [] : newCards(previousHand, hero.hand);
  const shuffled = deckBefore === undefined ? 0 : shuffledWhileDrawing(deckBefore, cards.length, hero.deckCount);
  return { view, heroId: hero.id, hand: hero.hand, cards, departed: 0, shuffled, deckBefore: deckBefore ?? 0, shuffleDone: shuffled === 0, done: cards.length === 0 };
}

/**
 * The draw animation: the cards new in the player's Hand fly in one after the other (hand-draw.ts). The state is derived
 * while rendering the first time a view is seen, so no card shows face up before it has flown.
 */
export function useHandDraw(view: MatchView, selectedId: string) {
  // The Deck count the last Resolution left for the player's Hero, to see whether the draw shuffled the Discard in.
  const deckAfterResolution = useRef<number | undefined>(undefined);
  const [draw, setDraw] = useState(() => startDraw(view, undefined, undefined));
  if (draw.view !== view) setDraw(startDraw(view, draw.hand, deckAfterResolution.current));
  const drawing = !draw.done && selectedId === draw.heroId;
  useEffect(() => {
    if (draw.done || draw.view !== view) return;
    const forThisView = (change: (state: DrawState) => DrawState) => (state: DrawState) => (state.view === view ? change(state) : state);
    // The cards fly only after a shuffle that the draw needed has ended.
    const wait = draw.shuffled > 0 ? SHUFFLE_MS : 0;
    const timers = draw.cards.map((_, order) =>
      setTimeout(() => {
        gameAudio.playUi("cardDraw");
        setDraw(forThisView((state) => ({ ...state, departed: Math.max(state.departed, order + 1) })));
      }, wait + drawSchedule(order).start),
    );
    timers.push(setTimeout(() => setDraw(forThisView((state) => ({ ...state, shuffleDone: true }))), wait));
    timers.push(setTimeout(() => setDraw(forThisView((state) => ({ ...state, done: true }))), wait + drawSchedule(draw.cards.length - 1).landed));
    // A tap anywhere finishes the animation at once.
    const skip = () => setDraw(forThisView((state) => ({ ...state, departed: state.cards.length, shuffleDone: true, done: true })));
    window.addEventListener("pointerdown", skip, true);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("pointerdown", skip, true);
    };
  }, [draw.view, draw.done, view]);
  return { deckAfterResolution, drawing, draw };
}

export type HandDraw = ReturnType<typeof useHandDraw>;

/** Takes the last Pitch back: the Energy goes down and the card is free again. */
export function UndoPitchButton({ disabled, opacity, onUndo }: { disabled: boolean; opacity: number; onUndo: () => void }) {
  return (
    <button type="button" className="pitch-undo" disabled={disabled} style={{ opacity }} onClick={onUndo}>
      Undo Pitch
      <KeyCap keys="⌫" />
    </button>
  );
}
