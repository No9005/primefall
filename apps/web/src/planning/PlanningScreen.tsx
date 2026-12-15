import { type CardIndex, type GridPosition, HERO_DECKS, type HeroPlan, MAX_PLACED_COVER_PER_SQUAD, MAX_QUEUE_LENGTH, PLANNING_TIMER_SECONDS, positionKey, type SeatView, type SquadPlan, ZoneKind } from "game-core";
import { type MutableRefObject, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { gameAudio } from "../audio/audio";
import { levelChangeAt, type MusicLevel, musicLevelFor, musicPhaseOf } from "../audio/music";
import { useCardSounds } from "./card-sounds";
import { Board } from "../board/Board";
import { type Resolution, useResolution } from "./resolution-playback";
import type { SeatRoundResult } from "game-core/local-host";
import type { MatchView } from "../match/match-view";
import { EnergyPill, FloatingCard } from "./game-parts";
import { shownDeckCount } from "./hand-draw";
import { type HeroInspection, inspectHero } from "./hero-inspect";
import { ConnectionBar, SeatMarkerRow } from "./OnlineHud";
import { type OnlineMatchUi, SEAT_MARKER_LABEL, type SeatMarker, seatMarkerWho } from "./online-markers";
import { freeBoardArea } from "./hud-layout";
import type { BoardPicker, Point } from "../board/board-layout";
import { Callout } from "./Callout";
import { COUNTDOWN_CALLOUT_MS, countdownCallout, formatTimer, TIMER_AMBER_SECONDS, timerTone } from "./callout";
import { zoneDots } from "./prime-zone";
import { RESOLUTION_CALLOUT_MS, RESOLUTION_DIM, resolutionBarText } from "./resolution-hud";
import { type Dispatch, initialPlanningState, type OwnHero, type PlanningAction, planningReducer, type PlanningState } from "./planning-state";
import { createPlanningDisplay, type PlanningDisplay } from "./planning-display";
import { pickInstruction } from "./planning-selection";
import { useLatest } from "../use-latest";
import { Hand, type HandDraw, UndoPitchButton, useHandDraw, WaitCard } from "./PlanningHand";
import { type DeckAnimations, PileAnimations, pileDisplay, PilePanel, type Piles, useDeckAnimations } from "./PlanningPiles";
import { PlanningCommitPanel, useCommit } from "./CommitPanel";
import { shouldAutoCommit } from "./exhaustion-hud";
import { dropAt, pullApplier, pulledCardOf, PulledCardOverlay, useCardGesture } from "./card-gestures";
import { useKeyboardShortcuts } from "./keyboard-shortcuts";

/** Test hook: `?prime=contested` shows the CONTESTED Prime Zone pill, which is hard to reach in a normal run (e2e and screenshots). */
const FORCE_CONTESTED_PILL = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("prime") === "contested";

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

const NO_CARDS: readonly CardIndex[] = [];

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

/** The sounds of the match: the Heroes' sounds, the map's ambience and the match music; the next scene ends them. */
function useMatchAudio(view: MatchView): void {
  useEffect(() => {
    // The music's level follows the phase of the Round (`useMusicAndCountdown`).
    void gameAudio.enterScene({ name: "match", heroClasses: [...view.heroes, ...view.enemies].map((unit) => unit.heroClass) });
  }, []);
}

/** The card sounds of planning, and the core hum of the map, louder the nearer the player's Hero is to the Prime Zone. */
function usePlanningSounds(view: MatchView, { selectedId, queue, pitched }: PlanningState, playing: boolean): void {
  useCardSounds({ key: `${selectedId}:${view.round}`, queue: queue.length, pitched: pitched.length }, playing);
  const playerTile = view.ownHero.position;
  useEffect(() => {
    gameAudio.setListener(playerTile);
  }, [playerTile?.col, playerTile?.row]);
}

type CardInUse = PlanningDisplay["use"];

type Energy = CardInUse["energy"];

type Aiming = PlanningDisplay["aiming"];

type AimTargets = PlanningDisplay["targets"];

type ZoneDisplay = PlanningDisplay["zone"];

/** The plan the AI allies make from the same view: known before Commit, it does not change with ours. */
function useAllyPlan(view: MatchView, getAllyPlan: PlanningScreenProps["getAllyPlan"]): SquadPlan | undefined {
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
  return allyPlan;
}

/** The hum of the laser walls around the inactive Prime Zone (their dissolving sounds when they flicker out), and of the own Scout Drone while the Squad has a Site Survey area out. */
function useBoardHums(view: MatchView, wallsUp: boolean): void {
  useEffect(() => {
    gameAudio.setBarrier(wallsUp);
  }, [wallsUp]);
  // The areas in the view are the own Squad's.
  const droneAreas = view.revealedAreas.map(({ center }) => positionKey(center)).join(";");
  useEffect(() => {
    gameAudio.setScoutDrones(view.revealedAreas.map(({ center }) => center));
  }, [droneAreas]);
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

/**
 * The card counts of the tapped Hero: its name, then Deck, Discard and Exile. A Deck and Discard of 0 is Exhaustion.
 * @internal Exported for its test.
 */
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

function PlanningZoneHud({ view, lowered, showsResolution, display, secondsLeft }: { view: MatchView; lowered: boolean; showsResolution: boolean; display: ZoneDisplay; secondsLeft: number }) {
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

/** What the planning screen shows, derived from the view, the plan and the Resolution being played (`planning-display.ts`), and the sounds that follow it. */
function usePlanningDisplay(props: PlanningScreenProps, state: PlanningState, resolution: Resolution) {
  const { view } = props;
  const { playing, playback } = resolution;
  usePlanningSounds(view, state, playing);
  const allyPlan = useAllyPlan(view, props.getAllyPlan);
  const [derive] = useState(createPlanningDisplay);
  const shown = derive({ view, planning: state, playback, playing, allyPlan, scoresAfter: resolution.scoresAfter, zonesAfter: resolution.zonesAfter, forceContested: FORCE_CONTESTED_PILL });
  useBoardHums(view, shown.zone.countdown !== undefined);
  return { ...shown, pulled: pulledCardOf(view.ownHero, shown.use.heldInHand, state) };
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
  const { plan, issues, use, targets } = shown;
  const refs = { pickBoard: useRef<BoardPicker | undefined>(undefined), heroScreenRef: useRef<((heroId: string) => Point | undefined) | undefined>(undefined) };
  const energyPillRef = useRef<HTMLDivElement>(null);
  const applyPull = pullApplier(selected, dispatch);
  const drop = (point: Point) => dropAt(point, latest.current, { selected, heldInHand: use.heldInHand, dragPlaces: use.dragPlaces, pickBoard: refs.pickBoard.current, energyPill: energyPillRef.current });
  const startCardPress = useCardGesture({ latest, dispatch, playing }, applyPull, drop);
  const { secondsLeft, setSecondsLeft } = useMusicAndCountdown(playing, shown.zone.contestedNow);
  const commit = useCommit({ props, resolution, deck, unmounted, deckAfterResolution: hand.deckAfterResolution, dispatch, setSecondsLeft });
  // An Exhausted Hero has nothing to plan: commit its empty plan (after useCommit's effect has reset `committingRef` for a new view).
  const autoCommit = shouldAutoCommit({ exhausted: selected.exhausted, skull: piles.exhaustion.skull, playing });
  useEffect(() => {
    if (autoCommit) void commit({ heroId: selected.id, queue: [], pitched: [] });
  }, [autoCommit, view]);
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
    inspect: tapHero,
  };
  const cardInPicking = use.picking ? (state.armed ?? state.aiming) : undefined;
  return (
    <div className="planning">
      <Board display={shown.board} on={on} pickRef={refs.pickBoard} heroScreenRef={refs.heroScreenRef} freeArea={freeBoardArea} />
      <PlanningZoneHud view={view} lowered={resolution.lowered} showsResolution={resolution.showsResolution} display={shown.zone} secondsLeft={secondsLeft} />
      {inspection && <HeroInspectPanel inspection={inspection} marker={online?.seatMarkers[inspection.heroId]} />}
      <PlanningCallouts resolution={resolution} shownOwnPlaced={shown.cover.shownOwnPlaced} use={use} secondsLeft={secondsLeft} />
      {resolution.connectionBar !== undefined && online && <ConnectionBar kind={resolution.connectionBar} online={online} resolving={playing} />}
      <PulledCardOverlay selected={selected} pull={state.pull} latest={latest} pulled={shown.pulled} applyPull={applyPull} />
      <PlanningHandBar selected={selected} state={state} playing={playing} hand={hand} piles={piles} deck={deck} energy={use.energy} use={use} pulling={use.pulling} energyPillRef={energyPillRef} dispatch={dispatch} startCardPress={startCardPress} />
      {cardInPicking !== undefined && <PickingCard selected={selected} card={cardInPicking} aiming={shown.aiming} targets={targets} onCancel={() => dispatch({ kind: "cancelUse" })} />}
      <PlanningCommitPanel view={view} state={state} resolution={resolution} issues={issues} missHints={shown.lines.missHints} opacity={use.focus.commit} commitIdle={!canCommit || playing || piles.exhaustion.greyed} online={online} dispatch={dispatch} onCommit={() => void commit(plan)} />
    </div>
  );
}
