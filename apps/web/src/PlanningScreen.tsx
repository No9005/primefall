import {
  ActionKind,
  cardRangeArea,
  ignoresCover,
  withReach,
  type RangeTile,
  type CardIndex,
  type CardDefinition,
  CardTarget,
  CardType,
  CoverKind,
  coverAt,
  destroyCover,
  EffectKind,
  
  HERO_DECKS,
  HeroClass,
  MAX_PLACED_COVER_PER_SQUAD,
  MAX_QUEUE_LENGTH,
  withWreck,
  withZoneClosed,
  moveDestinations,
  reachableMoveDestinations,
  type Grid,
  type GridPosition,
  type HeroView,
  type PlanIssue,
  type QueuedAction,
  NOTSTROM_MAP,
  PLANNING_TIMER_SECONDS,
  SquadId,
  type HeroPlan,
  type SquadPlan,
  validateSeatPlan,
  Visibility,
  ZoneKind,
  type ZoneView,
  positionKey,
  samePosition,
} from "game-core";
import { type CSSProperties, type MouseEvent as ReactMouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { collisionWarnings, type PlannedPath, plannedPaths } from "./ally-paths";
import { gameAudio } from "./audio";
import { levelChangeAt, type MusicLevel, musicLevelFor, musicPhaseOf } from "./music";
import { useCardSounds } from "./card-sounds";
import { Board } from "./Board";
import { type PlaybackPorts, type PlaybackState, playResolution } from "./resolution-playback";
import type { SeatRoundResult } from "game-core/local-host";
import type { SeatView } from "game-core";
import type { MatchView } from "./match-view";
import { EnergyPill, FloatingCard, PulledCard } from "./game-parts";
import { KeyCap } from "./input-mode";
import { type PlanningCommand, planningCommand, typesText } from "./planning-keys";
import { HERO_BASICS } from "./hero-basics";
import { DesignedCard } from "./card-design";
import { cancel as cancelPull, type Face, faceReveal, faceViews, heldCard, MIDDLE_LINE, move as movePull, press as pressCard, type PullState, release as releasePull, showsFaces, tap as tapPull } from "./card-pull";
import { CardUseStage, hudFocus } from "./hud-focus";
import { drawShots, SegmentStyle, type ShotDrawing } from "./shot-lines";
import { heroMarks } from "./shield-marks";
import { crossfireRings, NO_COVER_PLAN, plannedCoverPlan, plannedEffectPaths, plannedTargetLines   } from "./target-lines";
import { cardAtX, FAN_WIDTH, fanSpacing } from "./hand-fan";
import { drawSchedule, newCards, shownDeckCount } from "./hand-draw";
import { type HeroInspection, inspectHero } from "./hero-inspect";
import { ConnectionBar, SeatMarkerRow, useConnectionBar } from "./OnlineHud";
import { CommitFace, commitFaceLabel, commitFaceOf, type OnlineMatchUi, SEAT_MARKER_LABEL, type SeatMarker, seatMarkerWho, waitingCountText } from "./online-markers";
import { type BurnBatch, NO_BURN_PENDING, settleBurn, shownBurnCounts } from "./deck-burn";
import { DeckBurn } from "./DeckBurn";
import { NO_SHUFFLE_PENDING, settleShuffle, shownDeckAfterShuffle, shownDiscardCount, SHUFFLE_MS, type ShuffleStep, shuffledWhileDrawing } from "./deck-shuffle";
import { DeckShuffle } from "./DeckShuffle";
import { exhaustionHud } from "./exhaustion-hud";
import { type BoardPick, type DropLayout, type DropPlaces, type DropUse, type Point, type Rect, resolveDrop } from "./card-drag";
import { Callout } from "./Callout";
import { COUNTDOWN_CALLOUT_MS, countdownCallout, formatTimer, TIMER_AMBER_SECONDS, timerTone } from "./callout";
import { type PrimeCallout, primeCountdown, type SquadCounts, pointsZoneScore, zoneDots, zoneOccupancy, zoneTint } from "./prime-zone";
import { targetsInReach } from "./target-pick";
import { queueRowState, RESOLUTION_CALLOUT_MS, RESOLUTION_DIM, type ResolutionStage, resolutionBarText, resolutionCommitLabel } from "./resolution-hud";
import { enemyTokens   } from "./playback";
import type {  } from "./hero-clips";
import type {  } from "./weapon-effects";
import { initialPlanningState, type PlanningAction, planningReducer, type PlanningState } from "./planning-state";
import { actionUsesCard, CARD_USE_LABELS, CardUse, cardUseReasons, describeEffects, energyReadout, queueRowLabel, pickInstruction } from "./planning-selection";

const NO_TILES: readonly GridPosition[] = [];
const NO_SHOTS: readonly ShotDrawing[] = [];
const NO_RANGE: readonly RangeTile[] = [];
const NO_PATHS: readonly PlannedPath[] = [];
/** Test hook: `?prime=contested` shows the CONTESTED Prime Zone pill, which is hard to reach in a normal run (e2e and screenshots). */
const FORCE_CONTESTED_PILL = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("prime") === "contested";

const NO_LABELS: readonly { position: GridPosition; text: string }[] = [];

const HERO_NAMES: Record<HeroClass, string> = {
  [HeroClass.Bruiser]: "Bruiser",
  [HeroClass.Controller]: "Controller",
  [HeroClass.Assassin]: "Assassin",
};

/**
 * The chip at the top right under the timer: how many Placed Cover tiles the Squad has of the most it may have (docs/design/
 * role-visuals/380/placed-cover.png). While a placement beyond the cap is planned or aimed it reads `●●● → 3 / 3`: the oldest goes.
 */
function CoverChip({ count, overflow, resolving }: { count: number; overflow: boolean; resolving: boolean }) {
  return (
    <div className={`cover-chip${resolving ? " resolving" : ""}`} data-testid="cover-chip" aria-label={`Placed Cover: ${count} of ${MAX_PLACED_COVER_PER_SQUAD}${overflow ? ", the oldest goes" : ""}`}>
      <span className="cover-chip-label">COVER</span>
      <span className="cover-chip-dots" aria-hidden="true">
        {Array.from({ length: MAX_PLACED_COVER_PER_SQUAD }, (_, i) => (
          <i key={i} className={i < count ? "on" : ""} />
        ))}
      </span>
      {overflow && <span className="cover-chip-arrow">→</span>}
      <span className="cover-chip-count">{count} / {MAX_PLACED_COVER_PER_SQUAD}</span>
    </div>
  );
}

/** Bottom right, above Commit: the Queue of the selected Hero, tick 1 on top. Each row shows the action, its target and why it is invalid. */
export function QueueColumn({
  queue,
  heroClass,
  heroId,
  issues,
  disabled,
  resolutionTick,
  nameOf,
  missHints,
  onRemove,
}: {
  queue: readonly QueuedAction[];
  heroClass: HeroClass;
  heroId: string;
  issues: readonly PlanIssue[];
  disabled: boolean;
  /** Set during the Resolution (0 before the first Tick): the Queue is read-only and the row of the current Tick is lit. */
  resolutionTick: number | undefined;
  nameOf: (heroId: string) => string;
  /** Slot (0-based) and the "may miss" note of a planned Attack that cannot hit from the planned position: a hint, not an issue. */
  missHints: readonly (readonly [number, string])[];
  onRemove: (index: number) => void;
}) {
  // An issue without a slot of its own (a whole-Queue rule) is shown on the last row.
  const reasonsAt = (slot: number) =>
    issues.filter((issue) => (issue.slot ?? queue.length - 1) === slot).map((issue) => issue.message);
  return (
    <section className="queue" aria-label="Queue">
      <ol className="queue-rows">
        {Array.from({ length: Math.max(MAX_QUEUE_LENGTH, queue.length) }, (_, slot) => {
          const action = queue[slot];
          if (!action) {
            return (
              <li key={slot} className="queue-row empty" aria-label={`Empty slot ${slot + 1}`}>
                <span className="queue-number" aria-hidden="true">{slot + 1}</span>
              </li>
            );
          }
          const { name, target } = queueRowLabel(heroClass, heroId, action, nameOf);
          const reasons = reasonsAt(slot);
          return (
            <li
              key={slot}
              className={`queue-row${reasons.length > 0 ? " invalid" : ""}${resolutionTick === undefined ? "" : ` ${queueRowState(slot, resolutionTick)}`}`}
              title={reasons.join(" ")}
            >
              <span className="queue-number">{slot + 1}</span>
              <span className="queue-text">
                <span className="queue-name">
                  {name}
                </span>
                {target && <span className="queue-target">{target}</span>}
                {reasons.length > 0 && (
                  <span className="queue-reason" role="alert">
                    {reasons.join(" ")}
                  </span>
                )}
                {reasons.length === 0 && missHints.some(([hintSlot]) => hintSlot === slot) && (
                  <span className="queue-reason">{missHints.find(([hintSlot]) => hintSlot === slot)![1]}</span>
                )}
              </span>
              {resolutionTick === undefined && (
                <button type="button" className="queue-remove" disabled={disabled} aria-label={`Remove action ${slot + 1}`} onClick={() => onRemove(slot)}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Right of the Hand: the Wait action as a card. */
function WaitCard({ heroClass, dimmed, disabled, locked, onWait }: { heroClass: HeroClass; dimmed: boolean; disabled: boolean; locked: boolean; onWait: () => void }) {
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

export function PilePanel({
  deck,
  discard,
  exile,
  opacity,
  burn,
  skull,
  greyed,
  resolving,
}: {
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
    "--draw-delay": `${drawSchedule(arrivalOrder).start}ms`,
  } as CSSProperties;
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

function Hand(props: HandProps) {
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

const NO_CARDS: readonly CardIndex[] = [];
const noop = () => {};

interface DrawState {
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

interface PlanningScreenProps {
  /** The view of the human's Seat; its `ownHero` is the Hero the player plans for, the other two Heroes of the Squad are AI planned. */
  view: MatchView;
  submitPlan: (plan: HeroPlan) => Promise<SeatRoundResult>;
  /** What the AI plans for the allied Heroes this Round, to draw their paths. */
  getAllyPlan: () => Promise<SquadPlan>;
  /** Called with the view of the next Round once the playback has finished. */
  onResolved: (view: SeatView) => void;
  /** An online match: who has committed, the Seat markers, the connection and the server's deadline (issue 545). Absent offline. */
  online?: OnlineMatchUi;
}

type OwnHero = MatchView["ownHero"];
type Dispatch = (action: PlanningAction) => void;

/** A ref that always holds the value of the latest render. */
function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * The planning state (planning-state.ts). `latest` holds the state after the last action at once, because the window
 * listeners of a card gesture read it between renders.
 */
function usePlanningState(heroId: string) {
  const latest = useRef<PlanningState>(initialPlanningState(heroId));
  const [state, setState] = useState(latest.current);
  const [dispatch] = useState<Dispatch>(() => (action: PlanningAction) => {
    latest.current = planningReducer(latest.current, action);
    setState(latest.current);
  });
  return { state, latest, dispatch };
}

/** Whether the screen has gone, for the playback that runs on after an `await`. */
function useUnmounted(): MutableRefObject<boolean> {
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);
  return unmounted;
}

/** The sounds of the match: the Heroes' sounds, the map's ambience and the match music, for as long as the screen stands. */
function useMatchAudio(view: MatchView): void {
  useEffect(() => {
    // The sounds of the Heroes in this match load while the player plans.
    void gameAudio.load([...new Set([...view.heroes, ...view.enemies].map((unit) => unit.heroClass))]);
    // The map's own sounds: its ambience runs for the match.
    void gameAudio.loadMap().then(() => gameAudio.startAmbience());
    // The music of the match: a loop in layers; its level follows the phase of the round (`useMusicAndCountdown`).
    void gameAudio.loadMusic("match").then(() => {
      gameAudio.startMusic();
      void gameAudio.loadMusic("ending");
    });
    return () => {
      gameAudio.stopAll();
      gameAudio.stopAmbience();
      gameAudio.stopMusic();
    };
  }, []);
}

/** The Resolution as the screen shows it: from Commit until the next Round. */
function useResolution(online: OnlineMatchUi | undefined) {
  const [playback, setPlayback] = useState<PlaybackState>();
  /** Set from Commit until the next Round: Waiting..., the RESOLUTION callout, the Ticks, Done. */
  const [stage, setStage] = useState<ResolutionStage>();
  /** The Credits after the Resolution, shown once its playback is done; the callout being shown goes until the next view arrives. */
  const [scoresAfter, setScoresAfter] = useState<SquadCounts>();
  const [zonesAfter, setZonesAfter] = useState<readonly ZoneView[]>();
  const [primeCallout, setPrimeCallout] = useState<PrimeCallout>();
  const connectionBar = useConnectionBar(online);
  const playing = stage !== undefined;
  /** Online, the Commit waits for the other humans: the planning screen stays as it is, with the clock still running. The Resolution has not started. */
  const waitingForPlayers = online !== undefined && stage === "waiting";
  const showsResolution = playing && !waitingForPlayers;
  /** The Resolution bar and the connection bar take the top edge: the pills move below them. */
  const lowered = showsResolution || connectionBar !== undefined;
  const set = { playback: setPlayback, resolutionStage: setStage, scoresAfter: setScoresAfter, zonesAfter: setZonesAfter, primeCallout: setPrimeCallout };
  return { playback, stage, scoresAfter, zonesAfter, primeCallout, connectionBar, playing, waitingForPlayers, showsResolution, lowered, set };
}
type Resolution = ReturnType<typeof useResolution>;

/**
 * The Deck Damage animation (issue 203): hits on the player's Heroes wait in a queue and burn one batch at a time. The shuffle
 * animation (issue 204) waits in the same line, so it plays after the cards burned before it.
 */
function useDeckAnimations() {
  const [queue, setQueue] = useState<readonly (BurnBatch | ShuffleStep)[]>([]);
  const queueRef = useLatest(queue);
  const [burnPending, setBurnPending] = useState(NO_BURN_PENDING);
  const [shufflePending, setShufflePending] = useState(NO_SHUFFLE_PENDING);
  const nextId = useRef(0);
  return { queue, queueRef, burnPending, shufflePending, nextId, set: { burnQueue: setQueue, burnPending: setBurnPending, shufflePending: setShufflePending } };
}
type DeckAnimations = ReturnType<typeof useDeckAnimations>;

/** The plan of the Own Hero as it would be committed, and what is wrong with it. */
function useHeroPlan(view: MatchView, { selectedId, queue, pitched }: PlanningState) {
  const plan: HeroPlan = useMemo(() => ({ heroId: selectedId, queue, pitched }), [selectedId, queue, pitched]);
  const issues = useMemo(() => validateSeatPlan(view, plan), [view, plan]);
  return { plan, issues };
}

/** The card sounds of planning, and the core hum of the map, louder the nearer the player's Hero is to the Prime Zone. */
function usePlanningSounds(view: MatchView, { selectedId, queue, pitched }: PlanningState, playing: boolean): void {
  useCardSounds({ key: `${selectedId}:${view.round}`, queue: queue.length, pitched: pitched.length }, playing);
  const playerTile = view.ownHero.position;
  useEffect(() => {
    gameAudio.setListener(playerTile);
  }, [playerTile?.col, playerTile?.row]);
}

/**
 * The draw animation: the cards new in the player's Hand fly in one after the other (hand-draw.ts). The state is derived
 * while rendering the first time a view is seen, so no card shows face up before it has flown.
 */
function useHandDraw(view: MatchView, selectedId: string) {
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
type HandDraw = ReturnType<typeof useHandDraw>;

/** The Deck, Discard and Exile piles as shown: the playback's Deck Damage and shuffles count in once their animations reach them. */
function pileDisplay(selected: OwnHero, playback: PlaybackState | undefined, deck: DeckAnimations, { draw, drawing }: HandDraw) {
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
type Piles = ReturnType<typeof pileDisplay>;

/** The plans of the Squad (the player's and the AI allies'), the paths of their Moves and the Moves that collide. */
function useSquadPreview(view: MatchView, getAllyPlan: PlanningScreenProps["getAllyPlan"], plan: HeroPlan, playing: boolean) {
  // The AI allies plan from the same view, so their plan is known before Commit and does not change with ours.
  const [allyPlan, setAllyPlan] = useState<SquadPlan>();
  const getAllyPlanRef = useLatest(getAllyPlan);
  useEffect(() => {
    let cancelled = false;
    setAllyPlan(undefined);
    void getAllyPlanRef.current().then((planned) => {
      if (!cancelled) setAllyPlan(planned);
    });
    return () => {
      cancelled = true;
    };
  }, [view]);
  const ownHeroId = view.ownHero.id;
  const squadPlans = useMemo(() => [{ squad: view.squad, heroes: [plan] }, ...(allyPlan ? [allyPlan] : [])], [view.squad, plan, allyPlan]);
  const paths = useMemo(() => (playing ? NO_PATHS : plannedPaths(view.heroes, squadPlans, ownHeroId)), [playing, view.heroes, squadPlans, ownHeroId]);
  const warnings = useMemo(
    () => collisionWarnings(view.heroes, squadPlans, Object.fromEntries(view.heroes.map((hero) => [hero.id, HERO_NAMES[hero.heroClass]]))),
    [view.heroes, squadPlans],
  );
  const collisionTiles = useMemo(() => (playing ? NO_TILES : warnings.collisions.map(({ destination }) => destination)), [playing, warnings]);
  return { squadPlans, paths, collisionTiles };
}
type SquadPreview = ReturnType<typeof useSquadPreview>;

/** Where the Hero stands for the next card of its Queue: the destination of its last planned Move. */
function planningFromOf(queue: readonly QueuedAction[], selected: OwnHero): GridPosition {
  const lastMove = queue.filter((action) => action.kind === ActionKind.Move).at(-1);
  return lastMove?.kind === ActionKind.Move ? lastMove.destination : selected.position;
}

/** The Cover the board shows: during the playback also the Cover destroyed or placed in it so far. */
function useShownCover(view: MatchView, playback: PlaybackState | undefined) {
  const playedDestroyed = playback?.coverDestroyed;
  const playedPlaced = playback?.coverPlaced;
  const playedPlacedOwn = playback?.coverPlacedOwn;
  const playedNoScorch = playback?.coverNoScorch;
  const shownDestroyed = useMemo(
    () => (playedDestroyed ? [...view.destroyedCover, ...playedDestroyed.filter((tile) => !playedNoScorch?.some((plain) => samePosition(plain, tile)))] : view.destroyedCover),
    [view.destroyedCover, playedDestroyed, playedNoScorch],
  );
  const shownPlaced = useMemo(
    () => (playedPlaced ? [...view.placedCover.filter((tile) => !playedDestroyed?.some((gone) => samePosition(gone, tile))), ...playedPlaced] : view.placedCover),
    [view.placedCover, playedPlaced, playedDestroyed],
  );
  // The Squad's own Placed Cover, oldest first, as the board marks it: the view's, less what the playback destroyed, plus what it placed.
  const shownOwnPlaced = useMemo(
    () => (playedPlacedOwn ? [...view.ownPlacedCover.filter((tile) => !playedDestroyed?.some((gone) => samePosition(gone, tile))), ...playedPlacedOwn] : view.ownPlacedCover),
    [view.ownPlacedCover, playedPlacedOwn, playedDestroyed],
  );
  const knownGrid = useMemo(
    () => withZoneClosed(view.wreckCover.reduce(withWreck, view.destroyedCover.reduce(destroyCover, NOTSTROM_MAP)), view.grid.zoneClosed ?? false),
    [view.destroyedCover, view.wreckCover, view.grid.zoneClosed],
  );
  return { shownDestroyed, shownPlaced, shownOwnPlaced, knownGrid };
}
type ShownCover = ReturnType<typeof useShownCover>;

/** The lines and marks of the plan on the board: who targets whom, Pulls and Charges, Tick rings, the "may miss" notes and the Shield marks. */
function usePlanLines(view: MatchView, { playback, playing }: Pick<Resolution, "playback" | "playing">, squadPlans: SquadPreview["squadPlans"], knownGrid: Grid) {
  const ownHeroId = view.ownHero.id;
  // Who targets whom: the queued actions of the Squad while planning, the actions of the current Tick in the replay.
  const targetLines = useMemo(
    () =>
      playing
        ? (playback?.lines ?? [])
        : plannedTargetLines(knownGrid, view.heroes, view.enemies, squadPlans).map((line) => ({ ...line, faint: line.heroId !== ownHeroId })),
    [playing, playback, knownGrid, view.heroes, view.enemies, squadPlans, ownHeroId],
  );
  // The paths of the queued Pulls and Charges of the own Squad; gone in the Resolution.
  const effectPaths = useMemo(() => (playing ? [] : plannedEffectPaths(knownGrid, view.heroes, view.enemies, squadPlans)), [playing, knownGrid, view.heroes, view.enemies, squadPlans]);
  // The Tick rings of the plan preview; gone in the Resolution.
  const crossfireRingList = useMemo(() => (playing ? [] : crossfireRings(targetLines, view.enemies)), [playing, targetLines, view.enemies]);
  // The "may miss" note of each Queue slot of the Own Hero whose Attack cannot hit from the planned position.
  const missHints = useMemo(
    () => targetLines.flatMap((line) => (line.planned && line.heroId === ownHeroId && line.missHint ? [[line.tick - 1, line.missHint] as const] : [])),
    [targetLines, ownHeroId],
  );
  const marks = useMemo(() => shieldMarksOf(view, squadPlans, playback, playing), [view.heroes, view.enemies, squadPlans, playback, playing, ownHeroId]);
  return { targetLines, effectPaths, crossfireRingList, missHints, marks };
}
type PlanLines = ReturnType<typeof usePlanLines>;

/** Shield rubies, bubble and planned icons above the Heroes the Squad may see (own Heroes and Visible enemies). */
function shieldMarksOf(view: MatchView, squadPlans: SquadPreview["squadPlans"], playback: PlaybackState | undefined, playing: boolean) {
  const ownHeroId = view.ownHero.id;
  const held = (id: string, base: number) => base + (playback?.shields[id] ?? 0);
  const own = view.heroes.map((hero) => [
    hero.id,
    heroMarks({
      own: true,
      heroClass: hero.heroClass,
      // Shield lasts only for the Round (ADR 0002): an own Hero holds none outside the Resolution.
      shield: held(hero.id, 0),
      // Only the player's own plan gets marks; allied plans are drawn as faint lines only.
      queue: hero.id === ownHeroId ? squadPlans.flatMap((squadPlan) => squadPlan.heroes).find((planned) => planned.heroId === hero.id)?.queue : undefined,
      resolving: playing,
    }),
  ]);
  const enemies = view.enemies.map((enemy) => [
    enemy.id,
    heroMarks({
      own: false,
      heroClass: enemy.heroClass,
      visibility: enemy.visibility,
      shield: enemy.visibility === Visibility.Visible ? held(enemy.id, enemy.shield) : 0,
      resolving: playing,
    }),
  ]);
  return Object.fromEntries([...own, ...enemies]);
}

/** The Heroes a single-target card can be aimed at: Visible enemies or Ghosts for a Cargo Hook, otherwise Visible enemies that are not Exhausted. */
function enemyTargetsOf(view: MatchView, card: CardDefinition | undefined): string[] {
  const ghostsToo = card?.target === CardTarget.VisibleOrGhostEnemy;
  return view.enemies.filter((enemy) => (enemy.visibility === Visibility.Visible && !enemy.exhausted) || (ghostsToo && enemy.visibility === Visibility.Ghost)).map((enemy) => enemy.id);
}

/** The Heroes a card in one mode can be aimed at. */
function heroTargetsOf(view: MatchView, mode: CardDefinition): string[] {
  if (mode.target === CardTarget.SelfHero) return [view.ownHero.id];
  return enemyTargetsOf(view, mode);
}

/** The tiles a card with a tile target can be aimed at, from where the Hero stands for it. */
function tileTargetsOf(view: MatchView, knownGrid: Grid, from: GridPosition, card: CardDefinition | undefined): GridPosition[] {
  if (card?.target !== CardTarget.Tile && card?.target !== CardTarget.Area && card?.target !== CardTarget.EmptyTile) return [];
  // Any tile within the Range can be aimed at; Line of Sight is checked in the Resolution. Temporary Solution needs an
  // empty tile, so Cover and Heroes known to the Squad are left out.
  const reachable = moveDestinations(from, NOTSTROM_MAP, card.range ?? Math.max(NOTSTROM_MAP.width, NOTSTROM_MAP.height));
  if (card.target !== CardTarget.EmptyTile) return reachable;
  const occupied = [...view.heroes, ...view.enemies.filter((enemy) => enemy.visibility === Visibility.Visible)].map((unit) => unit.position);
  return reachable.filter(
    (tile) =>
      coverAt(knownGrid, tile) === CoverKind.None &&
      !view.placedCover.some((cover) => samePosition(cover, tile)) &&
      !occupied.some((position) => samePosition(position, tile)),
  );
}

/** How a Hero is named in the Queue: its class, with "Enemy" for the other Squad. */
function nameOf(view: MatchView, heroId: string): string {
  const unit = [...view.heroes, ...view.enemies].find((candidate) => candidate.id === heroId);
  return unit ? `${heroId.startsWith(view.squad) ? "" : "Enemy "}${HERO_NAMES[unit.heroClass]}` : heroId;
}

/** What the planning offers to tap: the card being aimed, the lit tiles and the numbers of the planned Moves. */
function useAiming(view: MatchView, { queue, armed, aiming }: PlanningState, { playing, planningFrom, knownGrid }: { playing: boolean; planningFrom: GridPosition; knownGrid: Grid }) {
  const selected = view.ownHero;
  // A Long Shot reaches only its normal Range unless the Hero is Hidden (a Marked target is checked by the Resolution).
  const aimedCard = aiming === undefined ? undefined : withReach(HERO_DECKS[selected.heroClass][aiming]!, selected.hidden);
  // Cards aimed at a tile or an area (Urban Renewal, Site Survey, Temporary Solution, Heavy Metal) are confirmed by tapping a tile.
  const aimsAtTile = aimedCard?.target === CardTarget.Tile || aimedCard?.target === CardTarget.Area || aimedCard?.target === CardTarget.EmptyTile;
  const highlights = useMemo(() => {
    if (playing) return [];
    if (armed !== undefined) return reachableMoveDestinations(planningFrom, view.grid);
    return tileTargetsOf(view, knownGrid, planningFrom, aimedCard).filter((tile, i, all) => all.findIndex((other) => samePosition(other, tile)) === i);
  }, [armed, aimedCard, playing, planningFrom, knownGrid, view.grid, view.heroes, view.enemies, view.placedCover]);
  const markers = useMemo(() => queue.flatMap((action, i) => (action.kind === ActionKind.Move ? [{ position: action.destination, label: String(i + 1) }] : [])), [queue]);
  return { aimedCard, aimsAtTile, highlights, markers };
}
type Aiming = ReturnType<typeof useAiming>;

/** The Heroes and the Prime Zone as the board shows them, with the hum of the laser walls and the Scout Drone. */
function useBoardDisplay(view: MatchView, { playback, scoresAfter, zonesAfter }: Pick<Resolution, "playback" | "scoresAfter" | "zonesAfter">) {
  const onBoard = <T extends { id: string; position: GridPosition; exhausted: boolean }>(units: readonly T[]) =>
    units.map((unit) => ({
      ...unit,
      ...(playback?.slowed.includes(unit.id) && { slowed: true }),
      ...(playback?.marked.includes(unit.id) && { marked: true }),
      position: playback?.positions[unit.id] ?? unit.position,
      exhausted: unit.exhausted || (playback?.exhausted.includes(unit.id) ?? false),
    }));
  const boardHeroes = useMemo(() => onBoard(view.heroes), [view.heroes, playback]);
  // Unknown enemies have no marker; Ghosts stay where they were last seen, faded.
  const boardEnemies = useMemo(() => enemyTokens(view.enemies, onBoard), [view.enemies, playback]);
  const contestedNow = zoneOccupancy(boardHeroes, boardEnemies).contested || FORCE_CONTESTED_PILL;
  const score = pointsZoneScore(view.zones, view.squad, contestedNow);
  const points = scoresAfter ?? view.scores;
  const zoneList = zonesAfter ?? view.zones;
  // The zones after the Resolution belong to the next Round.
  const countdown = primeCountdown(zoneList, zonesAfter ? view.round + 1 : view.round);
  // The laser walls around the inactive Prime Zone hum; when they flicker out, their dissolving sounds.
  const wallsUp = countdown !== undefined;
  useEffect(() => {
    gameAudio.setBarrier(wallsUp);
  }, [wallsUp]);
  // The own Scout Drone hums while the Squad has a Site Survey area out (the areas in the view are the own Squad's).
  const droneAreas = view.revealedAreas.map(({ center }) => positionKey(center)).join(";");
  useEffect(() => {
    gameAudio.setScoutDrones(view.revealedAreas.map(({ center }) => center));
  }, [droneAreas]);
  const enemySquad = view.squad === SquadId.Left ? SquadId.Right : SquadId.Left;
  return { boardHeroes, boardEnemies, contestedNow, score, points, zoneList, countdown, enemySquad };
}
type BoardDisplay = ReturnType<typeof useBoardDisplay>;

/** What the aimed card can hit: the lines of fire, the Heroes that can be tapped as its target, its Range area and the hints of the aiming sheet. */
function useAimTargets(view: MatchView, { aimedCard, aimsAtTile }: Pick<Aiming, "aimedCard" | "aimsAtTile">, { playing, planningFrom, knownGrid }: { playing: boolean; planningFrom: GridPosition; knownGrid: Grid }) {
  const candidateIds = useMemo(() => (aimedCard === undefined || playing ? [] : [...new Set(heroTargetsOf(view, aimedCard))]), [aimedCard, playing, view.ownHero.id, view.heroes, view.enemies]);
  // The line of fire to every enemy the aimed Attack card can be aimed at.
  const shotLines = useMemo(
    () =>
      aimedCard?.type === CardType.Attack && aimedCard.range !== undefined && !playing
        ? drawShots(knownGrid, planningFrom, { range: aimedCard.range, enemies: view.enemies, targetIds: candidateIds, ignoreCover: ignoresCover(aimedCard) })
        : NO_SHOTS,
    [aimedCard, playing, knownGrid, planningFrom, view.enemies, candidateIds],
  );
  // A card that aims at another Hero reaches it only inside its Range area, and a shot must be able to hit (issue 209).
  const aimsAtOtherHero = aimedCard !== undefined && !aimsAtTile && aimedCard.target !== CardTarget.SelfHero;
  const namesDeclaredTarget = aimedCard?.type === CardType.Attack && aimedCard.target === CardTarget.VisibleEnemy;
  const targetableIds = useMemo(() => {
    // A Declared Target: every Visible enemy can be named, the shot is checked in the Tick it fires.
    if (!aimsAtOtherHero || !aimedCard || namesDeclaredTarget) return candidateIds;
    const candidates = [...view.heroes, ...view.enemies].flatMap((unit) => (candidateIds.includes(unit.id) && "position" in unit ? [{ id: unit.id, position: unit.position }] : []));
    return targetsInReach(candidates, planningFrom, aimedCard, (id) => shotLines.find((shot) => shot.targetId === id)?.ringed ?? true);
  }, [aimsAtOtherHero, namesDeclaredTarget, candidateIds, view.heroes, view.enemies, planningFrom, aimedCard, shotLines]);
  const rangeArea = useMemo(() => (aimsAtOtherHero && !playing && aimedCard ? cardRangeArea(knownGrid, planningFrom, aimedCard) : NO_RANGE), [aimsAtOtherHero, playing, knownGrid, planningFrom, aimedCard]);
  const noEnemyInRange = aimsAtOtherHero && targetableIds.length === 0;
  // The aiming sheet says so when the shot at an enemy cannot hit from where the Hero will stand.
  const aimHint = useMemo(() => {
    if (!namesDeclaredTarget || !aimedCard || aimedCard.range === undefined) return undefined;
    const outOfReach = shotLines.some((shot) => !shot.ringed || shot.segments.some((segment) => segment.style !== SegmentStyle.Clear));
    return outOfReach ? "red lines may miss from the planned position" : undefined;
  }, [namesDeclaredTarget, aimedCard, shotLines]);
  return { shotLines, targetableIds, rangeArea, noEnemyInRange, aimHint };
}
type AimTargets = ReturnType<typeof useAimTargets>;

const placesCover = (card: CardDefinition | undefined) => card?.effects.some((effect) => effect.kind === EffectKind.PlaceCover) === true;

/** How far the use of a card has come: nothing in use, a card selected, or a use chosen on the faces of a pulled card. */
function cardUseStage(cardInUse: CardIndex | undefined, pull: PullState): CardUseStage {
  if (cardInUse === undefined) return CardUseStage.Idle;
  return showsFaces(pull) ? CardUseStage.UseChosen : CardUseStage.Selected;
}

/** The card whose use is in progress and what it changes on screen: the Cover it places, the HUD focus and the camera framing. */
function useCardInUse(
  view: MatchView,
  { armed, aiming, pull }: PlanningState,
  context: { playing: boolean; squadPlans: SquadPreview["squadPlans"]; energy: Energy; planningFrom: GridPosition; aiming: Pick<Aiming, "aimedCard" | "aimsAtTile"> },
) {
  const { playing, squadPlans, energy, planningFrom } = context;
  const { aimedCard, aimsAtTile } = context.aiming;
  // The card whose use is in progress: pressed or pulled out, or selected for a tile or target.
  const heldInHand = playing ? undefined : heldCard(pull);
  const cardInUse = playing ? undefined : (heldInHand ?? armed ?? aiming);
  // The Placed Cover the plans put down and the oldest that goes for it; a Placed-Cover card being aimed counts as one more.
  // A card that places Cover counts from the moment it is picked up (pulled from the Hand) or aimed, so the player sees at once which Cover it takes.
  const aimsToPlaceCover = !playing && (placesCover(aimedCard) || (heldInHand !== undefined && placesCover(HERO_DECKS[view.ownHero.heroClass][heldInHand])));
  const coverChange = useMemo(
    () => (playing ? undefined : plannedCoverPlan(view.ownPlacedCover, view.heroes, squadPlans, aimsToPlaceCover)),
    [playing, view.ownPlacedCover, view.heroes, squadPlans, aimsToPlaceCover],
  );
  const focus = hudFocus({ energy: energy.available, stage: cardUseStage(cardInUse, pull) });
  const picking = (armed !== undefined || aiming !== undefined) && !playing;
  /** The hero whose surroundings the camera frames while a tile is picked. */
  const frameHero = picking && (armed !== undefined || aimsAtTile) ? planningFrom : undefined;
  return { heldInHand, cardInUse, aimsToPlaceCover, coverChange, coverPlan: coverChange ?? NO_COVER_PLAN, focus, picking, frameHero };
}
type CardInUse = ReturnType<typeof useCardInUse>;
type Energy = ReturnType<typeof energyReadout>;

/**
 * While a card is pulled, the places it can be dropped on are lit (issue 410): the tiles of Move 3 and of its tile target, and
 * the Heroes its Primary can be aimed at. They are the same places the tap flow offers.
 */
function useDragPlaces(view: MatchView, { pull }: PlanningState, context: { playing: boolean; heldInHand: CardIndex | undefined; planningFrom: GridPosition; knownGrid: Grid }) {
  const { playing, heldInHand, planningFrom, knownGrid } = context;
  const selected = view.ownHero;
  const pulling = !playing && pull.phase === "pulled";
  const dragPlaces = useMemo<DropPlaces | undefined>(() => {
    if (!pulling || heldInHand === undefined) return undefined;
    const card = withReach(HERO_DECKS[selected.heroClass][heldInHand]!, selected.hidden);
    return { selfId: selected.id, heroIds: dropHeroIds(view, card, knownGrid, planningFrom), primaryTiles: tileTargetsOf(view, knownGrid, planningFrom, card), moveTiles: reachableMoveDestinations(planningFrom, view.grid), here: undefined };
  }, [pulling, heldInHand, selected.id, selected.heroClass, planningFrom, knownGrid, view.grid, view.heroes, view.enemies, view.placedCover]);
  const dragHighlights = useMemo(() => (dragPlaces ? [...dragPlaces.moveTiles, ...dragPlaces.primaryTiles] : NO_TILES), [dragPlaces]);
  return { pulling, dragPlaces, dragHighlights };
}
type DragPlaces = ReturnType<typeof useDragPlaces>;

/** The Heroes a pulled card can be dropped on: its targets in reach (every Visible enemy for a Declared Target), none for a card on the Hero itself. */
function dropHeroIds(view: MatchView, card: CardDefinition, knownGrid: Grid, from: GridPosition): string[] {
  if (card.target === CardTarget.SelfHero) return [];
  const candidates = heroTargetsOf(view, card);
  if (card.type === CardType.Attack && card.target === CardTarget.VisibleEnemy) return candidates;
  const shots = card.type === CardType.Attack && card.range !== undefined ? drawShots(knownGrid, from, { range: card.range, enemies: view.enemies, targetIds: candidates, ignoreCover: ignoresCover(card) }) : NO_SHOTS;
  const positioned = [...view.heroes, ...view.enemies].flatMap((unit) => (candidates.includes(unit.id) && "position" in unit ? [{ id: unit.id, position: unit.position }] : []));
  return targetsInReach(positioned, from, card, (id) => shots.find((shot) => shot.targetId === id)?.ringed ?? true);
}

/** The pulled card and the faces of its uses, each with the reason it cannot be chosen, if any. */
function pulledCardOf(selected: OwnHero, heldInHand: CardIndex | undefined, { queue, pitched }: PlanningState) {
  const pulledCard = heldInHand === undefined ? undefined : HERO_DECKS[selected.heroClass][heldInHand]!;
  const pulledFaces =
    heldInHand === undefined || pulledCard === undefined
      ? []
      : faceViews(pulledCard, cardUseReasons(selected.heroClass, heldInHand, queue, pitched), { primary: describeEffects(pulledCard.effects) ?? "" });
  return { pulledCard, pulledFaces };
}
type PulledCardView = ReturnType<typeof pulledCardOf>;

/** The enabled face under a point, if any. */
function faceAt(point: Point): Face | undefined {
  const element = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-face]");
  return element && element.getAttribute("aria-disabled") !== "true" ? (element.dataset.face as Face) : undefined;
}

/** The use a pulled card released at `point` performs, if the point is a drop zone that is allowed right now. */
function dropAt(point: Point, state: PlanningState, context: { selected: OwnHero; heldInHand: CardIndex | undefined; dragPlaces: DropPlaces | undefined; pickBoard: BoardPicker | undefined; energyPill: HTMLElement | null }): { card: CardIndex; drop: DropUse } | undefined {
  const { pull } = state;
  const { selected, heldInHand, dragPlaces, pickBoard, energyPill } = context;
  if (pull.phase !== "pulled" || !dragPlaces || !pickBoard || heldInHand !== pull.card) return undefined;
  const rectOf = (element: Element | null): Rect => {
    const box = element?.getBoundingClientRect();
    return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : { left: 0, top: 0, right: -1, bottom: -1 };
  };
  const layout: DropLayout = {
    board: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
    energyOrb: rectOf(energyPill),
    hud: [".hand-column", ".commit-panel"].map((selector) => rectOf(document.querySelector(selector))),
    pickBoard,
  };
  const drop = resolveDrop(point, layout, dragPlaces, cardUseReasons(selected.heroClass, pull.card, state.queue, state.pitched));
  return drop && { card: pull.card, drop };
}

type BoardPicker = (point: Point) => BoardPick;
type ApplyPull = (pulled: { state: PullState; chosen?: { card: CardIndex; face: Face } }) => void;

/** The pull of a card applied to the plan; choosing Pitch on its faces plays the Pitch sound. */
function pullApplier(selected: OwnHero, dispatch: Dispatch): ApplyPull {
  return ({ state, chosen }) => {
    const owner = { heroId: selected.id, heroClass: selected.heroClass };
    dispatch({ kind: "pull", pull: state, ...(chosen && { chosen: { ...chosen, owner } }) });
    if (chosen?.face === CardUse.Pitch) gameAudio.playMoment("cardPitched", { heroId: selected.id, heroClass: selected.heroClass, tile: selected.position });
  };
}

/**
 * The gesture on a card of the Hand: pressing starts it, the window listeners follow the pointer, and the release chooses a face,
 * drops the card on a place that takes it, or puts it back.
 */
function useCardGesture(planning: { latest: MutableRefObject<PlanningState>; dispatch: Dispatch; playing: boolean }, applyPull: ApplyPull, drop: (point: Point) => { card: CardIndex; drop: DropUse } | undefined) {
  const { latest, dispatch, playing } = planning;
  const gesture = useRef<{ pointerId: number } | undefined>(undefined);
  // The window listeners must be the same functions when added and removed, so they call the latest handlers.
  const dragHandlers = useRef<{ move: (event: PointerEvent) => void; end: (event: PointerEvent) => void }>({ move: () => {}, end: () => {} });
  const [{ onDragMove, onDragEnd }] = useState(() => ({
    onDragMove: (event: PointerEvent) => dragHandlers.current.move(event),
    onDragEnd: (event: PointerEvent) => dragHandlers.current.end(event),
  }));
  const stopListening = () => {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragEnd);
  };
  useEffect(() => stopListening, [onDragMove, onDragEnd]);
  dragHandlers.current.move = (event) => {
    if (event.pointerId !== gesture.current?.pointerId) return;
    dispatch({ kind: "pull", pull: movePull(latest.current.pull, { x: event.clientX, y: event.clientY }) });
  };
  dragHandlers.current.end = (event) => {
    if (event.pointerId !== gesture.current?.pointerId) return;
    gesture.current = undefined;
    stopListening();
    if (event.type === "pointercancel") return dispatch({ kind: "pull", pull: cancelPull() });
    const point = { x: event.clientX, y: event.clientY };
    const face = faceAt(point);
    const dropped = face === undefined ? drop(point) : undefined;
    if (dropped) dispatch({ kind: "drop", ...dropped });
    else applyPull(releasePull(latest.current.pull, face, window.innerHeight * MIDDLE_LINE));
  };
  function startCardPress(card: CardIndex, event: ReactPointerEvent) {
    if (playing || gesture.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    // A mouse press must not start a text selection or a native drag, which would cancel the pointer gesture (the click still fires).
    if (event.pointerType === "mouse") event.preventDefault();
    const { queue, pitched } = latest.current;
    if (queue.some((action) => actionUsesCard(action, card)) || pitched.includes(card)) return;
    gesture.current = { pointerId: event.pointerId };
    dispatch({ kind: "pull", pull: pressCard(card, { x: event.clientX, y: event.clientY }) });
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
  }
  return startCardPress;
}

/** The planning clock and the music that follows it: planning, its last seconds, the Resolution, and a contested Prime Zone as the climax. */
function useMusicAndCountdown(playing: boolean, contestedNow: boolean) {
  // Planning ends early on Commit, or when the timer runs out; a timeout leaves the player's Queues empty.
  const [secondsLeft, setSecondsLeft] = useState(PLANNING_TIMER_SECONDS);
  const musicLevel = musicLevelFor(musicPhaseOf(playing, secondsLeft, TIMER_AMBER_SECONDS), contestedNow);
  // A step into the Resolution or the climax, the countdown and the return to planning change the music at once; waiting for the next bar
  // line (up to 3.3 s) was heard as a delay.
  const previousMusicLevel = useRef<MusicLevel>(0);
  useEffect(() => {
    const at = levelChangeAt(previousMusicLevel.current, musicLevel);
    previousMusicLevel.current = musicLevel;
    gameAudio.setMusicLevel(musicLevel, at);
  }, [musicLevel]);
  // Every big number of the countdown thumps; the last one has a longer, lower tone.
  useEffect(() => {
    const due = playing ? undefined : countdownCallout(secondsLeft);
    if (due) gameAudio.playUi(due.sound);
  }, [secondsLeft, playing]);
  return { secondsLeft, setSecondsLeft };
}

/** What the Commit needs: the screen's props, the playback it starts and the state it resets for the next Round. */
interface CommitInputs {
  props: PlanningScreenProps;
  resolution: Pick<Resolution, "playback" | "set">;
  deck: Pick<DeckAnimations, "queueRef" | "nextId" | "set">;
  unmounted: MutableRefObject<boolean>;
  deckAfterResolution: MutableRefObject<number | undefined>;
  dispatch: Dispatch;
  setSecondsLeft: (seconds: number) => void;
}

/** The Commit of the plan, by the player or by the planning timer, and the playback of the Resolution that follows. */
function useCommit(inputs: CommitInputs) {
  const { props, resolution, unmounted, dispatch, setSecondsLeft } = inputs;
  const { view } = props;
  const commitRef = useLatest(commit);
  const committingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);
  /** Counts failed Commits: the timer starts again, so a Round whose planning failed is not left without one. */
  const [commitFailures, setCommitFailures] = useState(0);
  // Online the server owns the timer: its absolute deadline replaces the local one, and at zero the server ends the Round (no empty plan from here).
  const serverDeadline = props.online?.deadline;
  useEffect(() => {
    committingRef.current = false;
    const deadline = serverDeadline ?? Date.now() + PLANNING_TIMER_SECONDS * 1000;
    setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    const interval = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) {
        clearInterval(interval);
        if (serverDeadline !== undefined) return;
        dispatch({ kind: "clearQueue" });
        void commitRef.current({ heroId: view.ownHero.id, queue: [], pitched: [] });
      }
    }, 250);
    timerRef.current = interval;
    return () => clearInterval(interval);
  }, [view, commitFailures, serverDeadline]);

  async function commit(toSubmit: HeroPlan) {
    // Set synchronously so a timeout during a manual Commit's submitPlan cannot submit a second plan.
    if (resolution.playback !== undefined || committingRef.current) return;
    committingRef.current = true;
    // Nothing stays in use while the plan waits and the Resolution plays (issue 574).
    dispatch({ kind: "committed" });
    // Online the clock keeps running after the Commit: the server's deadline ends the Round for the players still planning.
    if (serverDeadline === undefined) clearInterval(timerRef.current);
    resolution.set.resolutionStage("waiting");
    let result;
    try {
      result = await props.submitPlan(toSubmit);
    } catch (error) {
      // The Round stays open: Commit works again and the timer restarts. The error is only logged, nothing awaits `commit`.
      console.error(error);
      committingRef.current = false;
      resolution.set.resolutionStage(undefined);
      setCommitFailures((count) => count + 1);
      return;
    }
    resolution.set.resolutionStage("callout");
    await new Promise((resolve) => setTimeout(resolve, RESOLUTION_CALLOUT_MS));
    if (unmounted.current) return;
    const deckLeft = await playResolution(playbackPorts(inputs), result);
    if (deckLeft === undefined) return;
    inputs.deckAfterResolution.current = deckLeft;
    dispatch({ kind: "resolved" });
    props.onResolved(result.view);
  }
  return commit;
}

/** What the playback of the Resolution asks of the screen (resolution-playback.ts). */
function playbackPorts({ props, resolution, deck, unmounted }: CommitInputs): PlaybackPorts {
  return {
    view: props.view,
    isUnmounted: () => unmounted.current,
    queuedAnimations: () => deck.queueRef.current.length,
    nextBurnId: () => deck.nextId.current++,
    set: { ...resolution.set, ...deck.set },
  };
}

/** What the keyboard and mouse shortcuts act on. */
interface ShortcutInputs {
  selected: OwnHero;
  state: PlanningState;
  dispatch: Dispatch;
  pulledFaces: PulledCardView["pulledFaces"];
  applyPull: ApplyPull;
  commit: () => void;
  canCommit: boolean;
  /** The Resolution plays, the Hand is drawn or the Deck is Exhausted: no shortcut works. */
  locked: boolean;
}

/**
 * Keyboard and mouse shortcuts of the planning screen. Each one does what the matching tap does, and nothing while the
 * Resolution plays, the Hand is drawn or the Deck is Exhausted. Right mouse button and Escape take back the card in use.
 */
function useKeyboardShortcuts({ selected, state, dispatch, pulledFaces, applyPull, commit, canCommit, locked }: ShortcutInputs) {
  const { queue, pull, armed, aiming } = state;
  function run(command: PlanningCommand) {
    if (command.kind === "card") {
      const card = selected.hand[command.slot];
      if (card !== undefined) dispatch({ kind: "toggleCard", card, opens: true });
    } else if (command.kind === "use") {
      const face = pull.phase === "parked" ? pulledFaces.find((candidate) => candidate.face === command.use) : undefined;
      if (face && face.reason === undefined) applyPull(tapPull(pull, command.use));
    } else if (command.kind === "wait") {
      if (queue.length < MAX_QUEUE_LENGTH) dispatch({ kind: "wait" });
    } else if (command.kind === "undo") dispatch({ kind: "undo" });
    else if (command.kind === "commit") {
      if (canCommit) commit();
    } else dispatch({ kind: "putBack" });
  }
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const command = planningCommand(event);
      if (!command || locked || typesText(event.target)) return;
      // Enter must not also press the focused button, Backspace must not leave the page.
      if (command.kind === "commit" || command.kind === "undo") event.preventDefault();
      run(command);
    }
    // The browser menu is held back only where the right mouse button takes a card back.
    function onContextMenu(event: MouseEvent) {
      const cardInUse = armed !== undefined || aiming !== undefined || pull.phase !== "idle";
      if (locked || !cardInUse || !(event.target as Element | null)?.closest(".planning")) return;
      event.preventDefault();
      dispatch({ kind: "putBack" });
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  });
}

/**
 * Tapping a Hero on the board shows its card counts (issue 409), for an own Hero and for an enemy that is Visible right now.
 * A second tap on the same Hero, a tap on a tile, a new Round or the Resolution closes it.
 */
function useHeroInspect(view: MatchView, playing: boolean, aiming: CardIndex | undefined, targetableIds: readonly string[]) {
  const [inspectedId, setInspectedId] = useState<string>();
  useEffect(() => setInspectedId(undefined), [view.round, playing]);
  const inspection = inspectedId === undefined || playing ? undefined : inspectHero(view, inspectedId);
  /** A tap that picks the target of the card in use is no inspection. */
  function tapHero(heroId: string) {
    if (playing || (aiming !== undefined && targetableIds.includes(heroId))) return;
    setInspectedId((current) => (current === heroId ? undefined : heroId));
  }
  const closeInspection = () => setInspectedId(undefined);
  return { inspection, tapHero, closeInspection };
}

/** The card counts of the tapped Hero: its name, then Deck, Discard and Exile. A Deck and Discard of 0 is Exhaustion. */
export function HeroInspectPanel({ inspection, marker }: { inspection: HeroInspection; marker?: SeatMarker }) {
  const { name, own, deck, discard, exile, exhausted } = inspection;
  return (
    <div className={`hero-inspect ${own ? "own" : "enemy"}`} data-testid="hero-inspect" role="status" aria-label={`${name}: Deck ${deck}, Discard ${discard}, Exile ${exile}${marker ? `, ${[SEAT_MARKER_LABEL[marker.kind], seatMarkerWho(marker)].filter(Boolean).join(" ")}` : ""}`}>
      <span className="hero-inspect-name">{exhausted ? `${name} · EXHAUSTED` : name}</span>
      <span className="hero-inspect-counts">
        <span>DECK <b>{deck}</b></span>
        <span>DISCARD <b>{discard}</b></span>
        <span>EXILE <b>{exile}</b></span>
      </span>
      {marker && <SeatMarkerRow marker={marker} />}
    </div>
  );
}

/** What the board of the planning screen shows, and where its taps go. */
interface PlanningBoardProps {
  view: MatchView;
  playback: PlaybackState | undefined;
  selectedId: string;
  preview: Pick<SquadPreview, "paths" | "collisionTiles">;
  cover: ShownCover;
  lines: PlanLines;
  aiming: Pick<Aiming, "highlights" | "markers">;
  targets: Pick<AimTargets, "shotLines" | "targetableIds" | "rangeArea">;
  display: Pick<BoardDisplay, "boardHeroes" | "boardEnemies" | "score" | "countdown">;
  use: Pick<CardInUse, "coverPlan" | "frameHero">;
  drag: Pick<DragPlaces, "dragPlaces" | "dragHighlights">;
  refs: { pickBoard: MutableRefObject<BoardPicker | undefined>; heroScreenRef: MutableRefObject<((heroId: string) => Point | undefined) | undefined> };
  on: { select: (heroId: string) => void; tapTarget: (heroId: string) => void; tapTile: (tile: GridPosition) => void; tapHero: (heroId: string) => void };
}

function PlanningBoard({ view, playback, selectedId, preview, cover, lines, aiming, targets, display, use, drag, refs, on }: PlanningBoardProps) {
  const { dragPlaces } = drag;
  return (
    <Board
      destroyedCover={cover.shownDestroyed}
      placedCover={cover.shownPlaced}
      ownPlacedCover={cover.shownOwnPlaced}
      wreckCover={view.wreckCover}
      revealedAreas={view.revealedAreas}
      scannedAreas={view.scannedAreas}
      scrapFields={view.scrapFields}
      visibleTiles={view.visibleTiles}
      heroes={display.boardHeroes}
      enemies={display.boardEnemies}
      selectedId={selectedId}
      ownHeroId={view.ownHero.id}
      onSelect={on.select}
      targetableIds={dragPlaces ? dragPlaces.heroIds : targets.targetableIds}
      onTargetTap={on.tapTarget}
      hitIds={playback?.hit ?? []}
      clips={playback?.clips}
      walks={playback?.walks}
      sightAfter={playback?.sightAfter}
      aims={playback?.aims}
      clipDelays={playback?.clipDelays}
      effects={playback?.effects}
      highlights={dragPlaces ? drag.dragHighlights : aiming.highlights}
      zoneTint={zoneTint(display.score)}
      primeWalls={display.countdown !== undefined}
      zoneLabels={NO_LABELS}
      areaTiles={NO_TILES}
      rangeArea={targets.rangeArea}
      shotLines={targets.shotLines}
      targetLines={lines.targetLines}
      effectPaths={lines.effectPaths}
      coverPlan={use.coverPlan}
      crossfireRings={lines.crossfireRingList}
      marks={lines.marks}
      paths={preview.paths}
      collisionTiles={preview.collisionTiles}
      pickRef={refs.pickBoard}
      markers={aiming.markers}
      onTileTap={on.tapTile}
      onInspect={on.tapHero}
      moveFrameHero={use.frameHero}
      heroScreenRef={refs.heroScreenRef}
    />
  );
}

function PlanningZoneHud({ view, lowered, showsResolution, display, secondsLeft }: { view: MatchView; lowered: boolean; showsResolution: boolean; display: BoardDisplay; secondsLeft: number }) {
  const { score, points, zoneList, countdown, enemySquad } = display;
  return (
    <>
      <div
        className={`prime-pill prime-${score.state} with-zones${lowered ? " resolving" : ""}`}
        data-testid="prime-progress"
        aria-label={`Credits, you ${points[view.squad]}, enemy ${points[enemySquad]}`}
      >
        <span className="prime-label">{score.label}</span>
        <span className="prime-credits-score prime-credits-own">{points[view.squad]}</span>
        <span className="prime-credits-divider">:</span>
        <span className="prime-credits-score prime-credits-enemy">{points[enemySquad]}</span>
        <span className="zone-dots" data-testid="zone-dots">
          {zoneDots(zoneList, view.squad).map((dot, i) => (
            <span key={i} className={`zone-dot zone-dot-${dot.state}${dot.kind === ZoneKind.PrimeZone ? " zone-dot-prime" : ""}`} data-state={dot.state}>
              {dot.state === "inactive" && dot.kind === ZoneKind.PrimeZone ? `R${dot.unlockRound}` : ""}
            </span>
          ))}
        </span>
      </div>
      {countdown !== undefined && (
        <div className={`zone-note${lowered ? " resolving" : ""}`} data-testid="zone-note">
          PRIME ZONE ACTIVE IN {countdown}
        </div>
      )}
      <div
        className={`timer-pill timer-${timerTone(secondsLeft)}${lowered ? " resolving" : ""}`}
        title={`Round ${view.round} / ${view.roundLimit}`}
        aria-label={`Round ${view.round} of ${view.roundLimit}`}
      >
        <span data-testid="round" className="timer-round">
          {`ROUND ${view.round} / ${view.roundLimit}`}
        </span>
        <span data-testid="timer" className="timer-time" aria-label="Planning time left">
          {secondsLeft === 0 || showsResolution ? "LOCKED" : formatTimer(secondsLeft)}
        </span>
      </div>
    </>
  );
}

function PlanningCallouts({ resolution, shownOwnPlaced, use, secondsLeft }: { resolution: Resolution; shownOwnPlaced: readonly GridPosition[]; use: Pick<CardInUse, "aimsToPlaceCover" | "coverChange">; secondsLeft: number }) {
  const { playback, playing, showsResolution, lowered, stage, primeCallout } = resolution;
  const { aimsToPlaceCover, coverChange } = use;
  const countdown = playing ? undefined : countdownCallout(secondsLeft);
  return (
    <>
      {(shownOwnPlaced.length > 0 || coverChange?.fresh.length || aimsToPlaceCover) && (
        <CoverChip count={shownOwnPlaced.length} overflow={coverChange?.overflow === true} resolving={lowered} />
      )}
      {countdown !== undefined && <Callout kind="number" text={countdown.text} tone={countdown.tone} durationMs={COUNTDOWN_CALLOUT_MS} />}
      {stage === "callout" && <Callout kind="word" text="RESOLUTION" tone="teal" durationMs={RESOLUTION_CALLOUT_MS} />}
      {showsResolution && (
        <div className="resolution-bar" data-testid="resolution-bar" aria-hidden="true">
          {resolutionBarText(stage!, playback?.tick ?? 0, playback?.tickCount ?? 0)}
        </div>
      )}
      {primeCallout !== undefined && <Callout kind="word" text={primeCallout.text} detail={primeCallout.detail} tone={primeCallout.tone} durationMs={primeCallout.durationMs} />}
    </>
  );
}

function PulledCardOverlay({ selected, pull, latest, pulled, applyPull }: { selected: OwnHero; pull: PullState; latest: MutableRefObject<PlanningState>; pulled: PulledCardView; applyPull: ApplyPull }) {
  const { pulledCard, pulledFaces } = pulled;
  if (!pulledCard) return null;
  return (
    <PulledCard
      card={pulledCard}
      heroClass={selected.heroClass}
      faces={showsFaces(pull) ? pulledFaces : undefined}
      floatingAt={pull.phase === "pulled" ? pull.point : undefined}
      reveal={pull.phase === "pulled" ? faceReveal(pull.point.y, document.querySelector(".hand")?.getBoundingClientRect().top ?? Infinity) : 1}
      onFace={(face) => applyPull(tapPull(latest.current.pull, face))}
      onOutside={() => applyPull(tapPull(latest.current.pull, undefined))}
    />
  );
}

/** Takes the last Pitch back: the Energy goes down and the card is free again. */
function UndoPitchButton({ disabled, opacity, onUndo }: { disabled: boolean; opacity: number; onUndo: () => void }) {
  return (
    <button type="button" className="pitch-undo" disabled={disabled} style={{ opacity }} onClick={onUndo}>
      Undo Pitch
      <KeyCap keys="⌫" />
    </button>
  );
}

/** What the Hand bar shows and where its taps go. */
interface HandBarProps {
  selected: OwnHero;
  state: PlanningState;
  playing: boolean;
  hand: HandDraw;
  piles: Piles;
  deck: DeckAnimations;
  energy: Energy;
  use: Pick<CardInUse, "heldInHand" | "cardInUse" | "focus" | "picking">;
  pulling: boolean;
  energyPillRef: MutableRefObject<HTMLDivElement | null>;
  dispatch: Dispatch;
  startCardPress: (card: CardIndex, event: ReactPointerEvent) => void;
}

function PlanningHandBar({ selected, state, playing, hand, piles, deck, energy, use, pulling, energyPillRef, dispatch, startCardPress }: HandBarProps) {
  const { queue, pitched, armed, aiming } = state;
  const { draw, drawing } = hand;
  const { focus, picking } = use;
  const { exhaustion } = piles;
  const disabled = playing || drawing || exhaustion.greyed;
  return (
    <div className={`hud hand-bar${picking ? " collapsed" : ""}`}>
      <PilePanel
        deck={piles.shuffleWhileDrawing ? draw.deckBefore : shownDeckCount(piles.shownDeck, drawing ? draw.cards.length : 0, draw.departed)}
        discard={piles.shownDiscard}
        exile={piles.burnCounts.exile}
        opacity={focus.deck}
        resolving={playing}
        skull={exhaustion.skull}
        greyed={exhaustion.greyed}
        burn={<PileAnimations selectedId={selected.id} deck={deck} draw={draw} piles={piles} />}
      />
      <div className={`hand-column${exhaustion.greyed ? " exhausted-hud" : ""}`} style={playing ? { opacity: RESOLUTION_DIM } : undefined}>
        <div className="energy-row">
          <EnergyPill available={energy.available} lit={pulling} active={false} pillRef={energyPillRef} title={`Pitched ${energy.pitched} · Spent ${energy.spent}`} opacity={focus.energyPill} />
          {pitched.length > 0 && <UndoPitchButton disabled={disabled} opacity={focus.energyPill} onUndo={() => dispatch({ kind: "unpitchLast" })} />}
        </div>
        <Hand
          hero={selected}
          queue={queue}
          pitched={pitched}
          armed={armed ?? aiming}
          armedLabel={aiming !== undefined ? "Pick a target" : "Pick a tile"}
          held={use.heldInHand}
          inUse={use.cardInUse}
          otherOpacity={focus.otherCards}
          disabled={disabled}
          locked={playing}
          arriving={drawing ? draw.cards : NO_CARDS}
          // Tapping a used card frees it again. A free card is opened by pressing it; a click without a pointer (keyboard) opens it too.
          onCardClick={(card, event) => dispatch({ kind: "toggleCard", card, opens: event.detail === 0 })}
          onCardPointerDown={startCardPress}
          collapsed={picking}
        />
      </div>
      {!picking && (
        <WaitCard dimmed={queue.length >= MAX_QUEUE_LENGTH} disabled={disabled} locked={playing} heroClass={selected.heroClass} onWait={() => dispatch({ kind: "wait" })} />
      )}
    </div>
  );
}

/** The card in use as a chip, with what to tap next. */
function PickingCard({ selected, card, aiming, targets, onCancel }: { selected: OwnHero; card: CardIndex; aiming: Pick<Aiming, "aimedCard" | "aimsAtTile">; targets: Pick<AimTargets, "noEnemyInRange" | "aimHint">; onCancel: () => void }) {
  const { aimedCard, aimsAtTile } = aiming;
  const { noEnemyInRange, aimHint } = targets;
  const instruction = aimedCard === undefined ? "Tap a lit tile" : pickInstruction({ card: aimedCard, aimsAtTile, noEnemyInRange }) + (aimHint ? ` · ${aimHint}` : "");
  return <FloatingCard card={HERO_DECKS[selected.heroClass][card]!} instruction={instruction} onCancel={onCancel} />;
}

function CommitButton({ resolution, idle, online, onCommit }: { resolution: Pick<Resolution, "stage" | "playback" | "waitingForPlayers">; idle: boolean; online: OnlineMatchUi | undefined; onCommit: () => void }) {
  const { stage, playback, waitingForPlayers } = resolution;
  const label = stage ? resolutionCommitLabel(stage, playback?.tick ?? 0) : "Commit";
  const keycap = !stage && <KeyCap keys="Enter" />;
  if (!online) {
    return (
      <button type="button" className={`commit${stage ? " resolving" : ""}`} disabled={idle} onClick={onCommit}>
        {label}
        {keycap}
      </button>
    );
  }
  // A Commit that waits for the others counts as committed at once, before the server's list of commits says so.
  return <OnlineCommitButton online={{ ...online, committed: online.committed || waitingForPlayers }} resolving={stage !== undefined && !waitingForPlayers} idle={idle} label={label} keycap={keycap} onCommit={onCommit} />;
}

/** Online the button has a second face: after the Commit it grows to the left and says who is still planning (issue 545). */
function OnlineCommitButton({ online, resolving, idle, label, keycap, onCommit }: { online: OnlineMatchUi; resolving: boolean; idle: boolean; label: string; keycap: ReactNode; onCommit: () => void }) {
  const face = commitFaceOf(online, resolving);
  const committed = face !== CommitFace.Commit;
  return (
    <button type="button" className={`commit online face-${face}${resolving ? " resolving" : ""}`} disabled={committed || idle} aria-label={commitFaceLabel(face, online.commits)} onClick={onCommit}>
      <span className="commit-face commit-face-main" aria-hidden={committed}>
        {label}
        {keycap}
      </span>
      <span className="commit-face commit-face-wait" aria-hidden="true">
        <span className="commit-wait-title">{face === CommitFace.Queued ? "Commit queued" : "Waiting for players"}</span>
        <span className="commit-wait-note">{face === CommitFace.Queued ? "Sent when online" : waitingCountText(online.commits)}</span>
      </span>
    </button>
  );
}

/** The Queue of the Own Hero with its Commit button. */
interface CommitPanelProps {
  view: MatchView;
  state: PlanningState;
  resolution: Resolution;
  issues: readonly PlanIssue[];
  missHints: PlanLines["missHints"];
  opacity: number;
  commitIdle: boolean;
  online: OnlineMatchUi | undefined;
  dispatch: Dispatch;
  onCommit: () => void;
}

function PlanningCommitPanel({ view, state, resolution, issues, missHints, opacity, commitIdle, online, dispatch, onCommit }: CommitPanelProps) {
  const selected = view.ownHero;
  const { playing, playback } = resolution;
  return (
    <section className="commit-panel" aria-label="Commit" style={{ opacity }}>
      <QueueColumn
        queue={state.queue}
        heroClass={selected.heroClass}
        heroId={selected.id}
        issues={issues}
        disabled={playing}
        resolutionTick={playing ? (playback?.tick ?? 0) : undefined}
        nameOf={(heroId) => nameOf(view, heroId)}
        missHints={missHints}
        onRemove={(index) => dispatch({ kind: "removeQueued", index })}
      />
      <CommitButton resolution={resolution} idle={commitIdle} online={online} onCommit={onCommit} />
    </section>
  );
}

/** The Deck Damage and shuffle animations on the Deck pile, one at a time from the queue. */
function PileAnimations({ selectedId, deck, draw, piles }: { selectedId: string; deck: DeckAnimations; draw: DrawState; piles: Pick<Piles, "burning" | "shuffleWhileDrawing"> }) {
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

/** What the planning screen shows, derived from the view, the plan and the Resolution being played. */
function usePlanningDisplay(props: PlanningScreenProps, state: PlanningState, resolution: Resolution) {
  const { view } = props;
  const { playing, playback } = resolution;
  const selected = view.ownHero;
  const { plan, issues } = useHeroPlan(view, state);
  usePlanningSounds(view, state, playing);
  const preview = useSquadPreview(view, props.getAllyPlan, plan, playing);
  const planningFrom = planningFromOf(state.queue, selected);
  const energy = energyReadout(selected.heroClass, state.queue, state.pitched);
  const cover = useShownCover(view, playback);
  const lines = usePlanLines(view, resolution, preview.squadPlans, cover.knownGrid);
  const aiming = useAiming(view, state, { playing, planningFrom, knownGrid: cover.knownGrid });
  const display = useBoardDisplay(view, resolution);
  const targets = useAimTargets(view, aiming, { playing, planningFrom, knownGrid: cover.knownGrid });
  const use = useCardInUse(view, state, { playing, squadPlans: preview.squadPlans, energy, planningFrom, aiming });
  const drag = useDragPlaces(view, state, { playing, heldInHand: use.heldInHand, planningFrom, knownGrid: cover.knownGrid });
  const pulled = pulledCardOf(selected, use.heldInHand, state);
  return { plan, issues, preview, energy, cover, lines, aiming, display, targets, use, drag, pulled };
}

export function PlanningScreen(props: PlanningScreenProps) {
  const { view, online } = props;
  const selected = view.ownHero;
  const { state, latest, dispatch } = usePlanningState(selected.id);
  const unmounted = useUnmounted();
  useMatchAudio(view);
  const resolution = useResolution(online);
  const { playing } = resolution;
  const deck = useDeckAnimations();
  const hand = useHandDraw(view, state.selectedId);
  const piles = pileDisplay(selected, resolution.playback, deck, hand);
  const shown = usePlanningDisplay(props, state, resolution);
  const { plan, issues, use, drag, targets } = shown;
  const refs = { pickBoard: useRef<BoardPicker | undefined>(undefined), heroScreenRef: useRef<((heroId: string) => Point | undefined) | undefined>(undefined) };
  const energyPillRef = useRef<HTMLDivElement>(null);
  const applyPull = pullApplier(selected, dispatch);
  const drop = (point: Point) => dropAt(point, latest.current, { selected, heldInHand: use.heldInHand, dragPlaces: drag.dragPlaces, pickBoard: refs.pickBoard.current, energyPill: energyPillRef.current });
  const startCardPress = useCardGesture({ latest, dispatch, playing }, applyPull, drop);
  const { secondsLeft, setSecondsLeft } = useMusicAndCountdown(playing, shown.display.contestedNow);
  const commit = useCommit({ props, resolution, deck, unmounted, deckAfterResolution: hand.deckAfterResolution, dispatch, setSecondsLeft });
  const { inspection, tapHero, closeInspection } = useHeroInspect(view, playing, state.aiming, targets.targetableIds);
  const canCommit = state.queue.length > 0 && issues.length === 0;
  const locked = playing || hand.drawing || piles.exhaustion.greyed;
  useKeyboardShortcuts({ selected, state, dispatch, pulledFaces: shown.pulled.pulledFaces, applyPull, commit: () => void commit(plan), canCommit, locked });
  const on = {
    select: (heroId: string) => heroId === selected.id && dispatch({ kind: "select", heroId, playing }),
    tapTarget: (targetId: string) => state.aiming !== undefined && !playing && targets.targetableIds.includes(targetId) && dispatch({ kind: "aimAtHero", targetId }),
    tapTile: (tile: GridPosition) => {
      closeInspection();
      dispatch({ kind: "tapTile", tile, aimsAtTile: shown.aiming.aimsAtTile, heroId: selected.id });
    },
    tapHero,
  };
  const cardInPicking = use.picking ? (state.armed ?? state.aiming) : undefined;
  return (
    <div className="planning">
      <PlanningBoard view={view} playback={resolution.playback} selectedId={state.selectedId} preview={shown.preview} cover={shown.cover} lines={shown.lines} aiming={shown.aiming} targets={targets} display={shown.display} use={use} drag={drag} refs={refs} on={on} />
      <PlanningZoneHud view={view} lowered={resolution.lowered} showsResolution={resolution.showsResolution} display={shown.display} secondsLeft={secondsLeft} />
      {inspection && <HeroInspectPanel inspection={inspection} marker={online?.seatMarkers[inspection.heroId]} />}
      <PlanningCallouts resolution={resolution} shownOwnPlaced={shown.cover.shownOwnPlaced} use={use} secondsLeft={secondsLeft} />
      {resolution.connectionBar !== undefined && online && <ConnectionBar kind={resolution.connectionBar} online={online} resolving={playing} />}
      <PulledCardOverlay selected={selected} pull={state.pull} latest={latest} pulled={shown.pulled} applyPull={applyPull} />
      <PlanningHandBar selected={selected} state={state} playing={playing} hand={hand} piles={piles} deck={deck} energy={shown.energy} use={use} pulling={drag.pulling} energyPillRef={energyPillRef} dispatch={dispatch} startCardPress={startCardPress} />
      {cardInPicking !== undefined && <PickingCard selected={selected} card={cardInPicking} aiming={shown.aiming} targets={targets} onCancel={() => dispatch({ kind: "cancelUse" })} />}
      <PlanningCommitPanel view={view} state={state} resolution={resolution} issues={issues} missHints={shown.lines.missHints} opacity={use.focus.commit} commitIdle={!canCommit || playing || piles.exhaustion.greyed} online={online} dispatch={dispatch} onCommit={() => void commit(plan)} />
    </div>
  );
}
