import {
  ActionKind,
  cardRangeArea,
  CardTarget,
  CardType,
  type CardDefinition,
  type CardIndex,
  CoverKind,
  coverAt,
  destroyCover,
  EffectKind,
  type Grid,
  type GridPosition,
  HERO_DECKS,
  HeroClass,
  type HeroPlan,
  ignoresCover,
  moveDestinations,
  gridOf,
  type MapId,
  type PlanIssue,
  type QueuedAction,
  type RangeTile,
  reachableMoveDestinations,
  samePosition,
  SquadId,
  type SquadPlan,
  validateSeatPlan,
  Visibility,
  withReach,
  withWreck,
  withZoneClosed,
  type ZoneView,
} from "game-core";
import { collisionWarnings, type PlannedPath, plannedPaths } from "../board/ally-paths";
import { type BoardDisplay, type BoardMarker, NO_WALKS, type TokenHero } from "../board/board-display";
import type { DropPlaces } from "./card-drag";
import { heldCard, type PullState, showsFaces } from "./card-pull";
import { CardUseStage, hudFocus } from "./hud-focus";
import type { MatchView } from "../match/match-view";
import { enemyTokens } from "../board/playback";
import { energyReadout } from "./planning-selection";
import type { PlanningState } from "./planning-state";
import { pointsZoneScore, primeCountdown, type SquadCounts, zoneOccupancy } from "./prime-zone";
import type { PlaybackState } from "./resolution-playback";
import { type HeroMarks, heroMarks } from "../board/shield-marks";
import { drawShots, SegmentStyle, type ShotDrawing } from "../board/shot-lines";
import { type CrossfireRing, crossfireRings, type EffectPath, NO_COVER_PLAN, plannedCoverPlan, plannedEffectPaths, plannedTargetLines, type TargetLine } from "../board/target-lines";
import { targetsInReach } from "./target-pick";
import { zoneLook } from "../board/vision-effects";
import type { EffectCue } from "../board/weapon-effects";
import { HERO_NAMES } from "../hangar/hero-select";

// What the planning screen shows, derived from the Seat View, the plan being made and the frame of the Resolution being played:
// the board's picture (`BoardDisplay`) and what the HUD around it needs. No React, no PixiJS: `createPlanningDisplay` makes the
// derivation for one screen, and it hands out the same arrays and objects as long as what they come from has not changed, so the
// board redraws only what changed.

/** What the planning screen is derived from. */
export interface PlanningDisplayInputs {
  view: MatchView;
  planning: PlanningState;
  /** The frame of the Resolution being played, if one plays. */
  playback: PlaybackState | undefined;
  /** From Commit until the next Round. */
  playing: boolean;
  /** The plan of the AI allies, once they have made it. */
  allyPlan: SquadPlan | undefined;
  /** The Credits and the zones after the Resolution, shown once its playback is done. */
  scoresAfter: SquadCounts | undefined;
  zonesAfter: readonly ZoneView[] | undefined;
  /** Test hook: show the Prime Zone as contested. */
  forceContested: boolean;
}

const NO_TILES: readonly GridPosition[] = [];
const NO_IDS: readonly string[] = [];
const NO_SHOTS: readonly ShotDrawing[] = [];
const NO_RANGE: readonly RangeTile[] = [];
const NO_PATHS: readonly PlannedPath[] = [];
const NO_LINES: readonly TargetLine[] = [];
const NO_EFFECT_PATHS: readonly EffectPath[] = [];
const NO_RINGS: readonly CrossfireRing[] = [];
const NO_EFFECTS: readonly EffectCue[] = [];
const NO_RECORD = {};

/** `fn` that gives back its last result while it is called with the same arguments (compared with `Object.is`), like React's `useMemo`. */
function lastResult<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let last: { args: A; result: R } | undefined;
  return (...args: A) => {
    if (last && args.length === last.args.length && args.every((arg, i) => Object.is(arg, last!.args[i]))) return last.result;
    const result = fn(...args);
    last = { args, result };
    return result;
  };
}

/** Where the Hero stands for the next card of its Queue: the destination of its last planned Move. */
function planningFromOf(queue: readonly QueuedAction[], position: GridPosition): GridPosition {
  const lastMove = queue.filter((action) => action.kind === ActionKind.Move).at(-1);
  return lastMove?.kind === ActionKind.Move ? lastMove.destination : position;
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
function tileTargetsOf(view: MatchView, knownGrid: Grid, from: GridPosition, card: CardDefinition | undefined): readonly GridPosition[] {
  if (card?.target !== CardTarget.Tile && card?.target !== CardTarget.Area && card?.target !== CardTarget.EmptyTile) return [];
  // Any tile within the Range can be aimed at; Line of Sight is checked in the Resolution. Temporary Solution needs an
  // empty tile, so Cover and Heroes known to the Squad are left out.
  const original = gridOf(view.grid.map);
  const reachable = moveDestinations(from, original, card.range ?? Math.max(original.width, original.height));
  if (card.target !== CardTarget.EmptyTile) return reachable;
  const occupied = [...view.heroes, ...view.enemies.filter((enemy) => enemy.visibility === Visibility.Visible)].map((unit) => unit.position);
  return reachable.filter(
    (tile) => coverAt(knownGrid, tile) === CoverKind.None && !view.placedCover.some((cover) => samePosition(cover, tile)) && !occupied.some((position) => samePosition(position, tile)),
  );
}

/** The Heroes `card` can reach from `from`: the candidates with a position inside its reach whose shot can hit. */
function heroesInReach(view: MatchView, card: CardDefinition, candidateIds: readonly string[], from: GridPosition, shots: readonly ShotDrawing[]): string[] {
  const candidates = [...view.heroes, ...view.enemies].flatMap((unit) => (candidateIds.includes(unit.id) && "position" in unit ? [{ id: unit.id, position: unit.position }] : []));
  return targetsInReach(candidates, from, card, (id) => shots.find((shot) => shot.targetId === id)?.ringed ?? true);
}

/** The lines of fire of an Attack card from `from` to the given Heroes; none for any other card. */
function shotsOf(view: MatchView, knownGrid: Grid, from: GridPosition, card: CardDefinition | undefined, targetIds: readonly string[]): readonly ShotDrawing[] {
  if (card?.type !== CardType.Attack || card.range === undefined) return NO_SHOTS;
  return drawShots(knownGrid, from, { range: card.range, enemies: view.enemies, targetIds: [...targetIds], ignoreCover: ignoresCover(card) });
}

/** The Heroes a pulled card can be dropped on: its targets in reach (every Visible enemy for a Declared Target), none for a card on the Hero itself. */
function dropHeroIds(view: MatchView, card: CardDefinition, knownGrid: Grid, from: GridPosition): string[] {
  if (card.target === CardTarget.SelfHero) return [];
  const candidates = heroTargetsOf(view, card);
  if (card.type === CardType.Attack && card.target === CardTarget.VisibleEnemy) return candidates;
  return heroesInReach(view, card, candidates, from, shotsOf(view, knownGrid, from, card, candidates));
}

const placesCover = (card: CardDefinition | undefined) => card?.effects.some((effect) => effect.kind === EffectKind.PlaceCover) === true;

/** How far the use of a card has come: nothing in use, a card selected, or a use chosen on the faces of a pulled card. */
function cardUseStage(cardInUse: CardIndex | undefined, pull: PullState): CardUseStage {
  if (cardInUse === undefined) return CardUseStage.Idle;
  return showsFaces(pull) ? CardUseStage.UseChosen : CardUseStage.Selected;
}

/** Shield rubies, bubble and planned icons above the Heroes the Squad may see (own Heroes and Visible enemies). */
function shieldMarksOf(view: MatchView, squadPlans: SquadPlan[], playback: PlaybackState | undefined, playing: boolean): Record<string, HeroMarks> {
  const ownHeroId = view.ownHero.id;
  const held = (id: string, base: number) => base + (playback?.shields[id] ?? 0);
  const ownQueue = squadPlans.flatMap((squadPlan) => squadPlan.heroes).find((planned) => planned.heroId === ownHeroId)?.queue;
  const own = view.heroes.map((hero) => [
    hero.id,
    // Shield lasts only for the Round (ADR 0002): an own Hero holds none outside the Resolution. Only the player's own plan gets marks;
    // allied plans are drawn as faint lines only.
    heroMarks({ own: true, heroClass: hero.heroClass, shield: held(hero.id, 0), queue: hero.id === ownHeroId ? ownQueue : undefined, resolving: playing }),
  ]);
  const enemies = view.enemies.map((enemy) => [
    enemy.id,
    heroMarks({ own: false, heroClass: enemy.heroClass, visibility: enemy.visibility, shield: enemy.visibility === Visibility.Visible ? held(enemy.id, enemy.shield) : 0, resolving: playing }),
  ]);
  return Object.fromEntries([...own, ...enemies]);
}

/** The Heroes as the board shows them: where the playback has them, and Slowed, Marked or Exhausted by it. */
function onBoard<T extends { id: string; position: GridPosition; exhausted: boolean }>(units: readonly T[], playback: PlaybackState | undefined) {
  return units.map((unit) => ({
    ...unit,
    ...(playback?.slowed.includes(unit.id) && { slowed: true }),
    ...(playback?.marked.includes(unit.id) && { marked: true }),
    position: playback?.positions[unit.id] ?? unit.position,
    exhausted: unit.exhausted || (playback?.exhausted.includes(unit.id) ?? false),
  }));
}

/** The plan of the Own Hero as it would be committed, what is wrong with it, and the plans of the whole Squad with their paths. */
function planStage() {
  const planOf = lastResult((heroId: string, queue: readonly QueuedAction[], pitched: readonly CardIndex[]): HeroPlan => ({ heroId, queue, pitched }));
  const issuesOf = lastResult((view: MatchView, plan: HeroPlan): readonly PlanIssue[] => validateSeatPlan(view, plan));
  const squadPlansOf = lastResult((squad: SquadId, plan: HeroPlan, allyPlan: SquadPlan | undefined): SquadPlan[] => [{ squad, heroes: [plan] }, ...(allyPlan ? [allyPlan] : [])]);
  const pathsOf = lastResult((playing: boolean, heroes: MatchView["heroes"], squadPlans: SquadPlan[], ownHeroId: string) =>
    playing ? NO_PATHS : plannedPaths(heroes, squadPlans, ownHeroId),
  );
  const warningsOf = lastResult((heroes: MatchView["heroes"], squadPlans: SquadPlan[], grid: Grid) =>
    collisionWarnings(heroes, squadPlans, Object.fromEntries(heroes.map((hero) => [hero.id, HERO_NAMES[hero.heroClass]])), grid),
  );
  const collisionTilesOf = lastResult((playing: boolean, warnings: ReturnType<typeof collisionWarnings>) => (playing ? NO_TILES : warnings.collisions.map(({ destination }) => destination)));
  return ({ view, planning, playing, allyPlan }: PlanningDisplayInputs) => {
    const plan = planOf(planning.selectedId, planning.queue, planning.pitched);
    const squadPlans = squadPlansOf(view.squad, plan, allyPlan);
    return {
      plan,
      issues: issuesOf(view, plan),
      squadPlans,
      paths: pathsOf(playing, view.heroes, squadPlans, view.ownHero.id),
      collisionTiles: collisionTilesOf(playing, warningsOf(view.heroes, squadPlans, view.grid)),
    };
  };
}

/** The Cover the board shows (during the playback also the Cover destroyed or placed in it so far) and the grid as the Squad knows it. */
function coverStage() {
  const destroyedOf = lastResult((destroyed: readonly GridPosition[], played: readonly GridPosition[] | undefined, noScorch: readonly GridPosition[] | undefined) =>
    played ? [...destroyed, ...played.filter((tile) => !noScorch?.some((plain) => samePosition(plain, tile)))] : destroyed,
  );
  const placedOf = lastResult((placed: readonly GridPosition[], played: readonly GridPosition[] | undefined, playedDestroyed: readonly GridPosition[] | undefined) =>
    played ? [...placed.filter((tile) => !playedDestroyed?.some((gone) => samePosition(gone, tile))), ...played] : placed,
  );
  // The Squad's own Placed Cover, oldest first, as the board marks it: the view's, less what the playback destroyed, plus what it placed.
  const ownPlacedOf = lastResult(placedOf);
  const knownGridOf = lastResult((map: MapId | undefined, destroyed: readonly GridPosition[], wrecks: readonly GridPosition[], zoneClosed: boolean) =>
    withZoneClosed(wrecks.reduce(withWreck, destroyed.reduce(destroyCover, gridOf(map))), zoneClosed),
  );
  return ({ view, playback }: PlanningDisplayInputs) => ({
    shownDestroyed: destroyedOf(view.destroyedCover, playback?.coverDestroyed, playback?.coverNoScorch),
    shownPlaced: placedOf(view.placedCover, playback?.coverPlaced, playback?.coverDestroyed),
    shownOwnPlaced: ownPlacedOf(view.ownPlacedCover, playback?.coverPlacedOwn, playback?.coverDestroyed),
    knownGrid: knownGridOf(view.grid.map, view.destroyedCover, view.wreckCover, view.grid.zoneClosed ?? false),
  });
}

/** The lines and marks of the plan on the board: who targets whom, Pulls and Charges, Tick rings, the "may miss" notes and the Shield marks. */
function linesStage() {
  const targetLinesOf = lastResult((playing: boolean, playback: PlaybackState | undefined, knownGrid: Grid, view: MatchView, squadPlans: SquadPlan[]): readonly TargetLine[] =>
    playing
      ? (playback?.lines ?? NO_LINES)
      : plannedTargetLines(knownGrid, view.heroes, view.enemies, squadPlans).map((line) => ({ ...line, faint: line.heroId !== view.ownHero.id })),
  );
  const effectPathsOf = lastResult((playing: boolean, knownGrid: Grid, view: MatchView, squadPlans: SquadPlan[]) =>
    playing ? NO_EFFECT_PATHS : plannedEffectPaths(knownGrid, view.heroes, view.enemies, squadPlans),
  );
  const ringsOf = lastResult((playing: boolean, targetLines: readonly TargetLine[], view: MatchView) => (playing ? NO_RINGS : crossfireRings(targetLines, view.enemies)));
  // The "may miss" note of each Queue slot of the Own Hero whose Attack cannot hit from the planned position.
  const missHintsOf = lastResult((targetLines: readonly TargetLine[], ownHeroId: string) =>
    targetLines.flatMap((line) => (line.planned && line.heroId === ownHeroId && line.missHint ? [[line.tick - 1, line.missHint] as const] : [])),
  );
  const marksOf = lastResult(shieldMarksOf);
  return ({ view, playback, playing }: PlanningDisplayInputs, knownGrid: Grid, squadPlans: SquadPlan[]) => {
    const targetLines = targetLinesOf(playing, playback, knownGrid, view, squadPlans);
    return {
      targetLines,
      effectPaths: effectPathsOf(playing, knownGrid, view, squadPlans),
      crossfireRings: ringsOf(playing, targetLines, view),
      missHints: missHintsOf(targetLines, view.ownHero.id),
      marks: marksOf(view, squadPlans, playback, playing),
    };
  };
}

/** What the planning offers to tap: the card being aimed, the lit tiles and the numbers of the planned Moves. */
function aimingStage() {
  // A Long Shot reaches only its normal Range unless the Hero is Hidden (a Marked target is checked by the Resolution).
  const aimedCardOf = lastResult((heroClass: HeroClass, aiming: CardIndex | undefined, hidden: boolean) => (aiming === undefined ? undefined : withReach(HERO_DECKS[heroClass][aiming]!, hidden)));
  const highlightsOf = lastResult((armed: CardIndex | undefined, aimedCard: CardDefinition | undefined, from: GridPosition, knownGrid: Grid, view: MatchView): readonly GridPosition[] => {
    if (armed !== undefined) return reachableMoveDestinations(from, view.grid);
    return tileTargetsOf(view, knownGrid, from, aimedCard).filter((tile, i, all) => all.findIndex((other) => samePosition(other, tile)) === i);
  });
  const markersOf = lastResult((queue: readonly QueuedAction[]): readonly BoardMarker[] =>
    queue.flatMap((action, i) => (action.kind === ActionKind.Move ? [{ position: action.destination, label: String(i + 1) }] : [])),
  );
  return ({ view, planning, playing }: PlanningDisplayInputs, from: GridPosition, knownGrid: Grid) => {
    const selected = view.ownHero;
    const aimedCard = aimedCardOf(selected.heroClass, planning.aiming, selected.hidden);
    // Cards aimed at a tile or an area (Urban Renewal, Site Survey, Temporary Solution, Heavy Metal) are confirmed by tapping a tile.
    const aimsAtTile = aimedCard?.target === CardTarget.Tile || aimedCard?.target === CardTarget.Area || aimedCard?.target === CardTarget.EmptyTile;
    return { aimedCard, aimsAtTile, highlights: playing ? NO_TILES : highlightsOf(planning.armed, aimedCard, from, knownGrid, view), markers: markersOf(planning.queue) };
  };
}

/** What the aimed card can hit: the lines of fire, the Heroes that can be tapped as its target, its Range area and the hints of the aiming sheet. */
function targetsStage() {
  const candidateIdsOf = lastResult((playing: boolean, aimedCard: CardDefinition | undefined, view: MatchView): readonly string[] =>
    aimedCard === undefined || playing ? NO_IDS : [...new Set(heroTargetsOf(view, aimedCard))],
  );
  // The line of fire to every enemy the aimed Attack card can be aimed at.
  const shotLinesOf = lastResult((aimedCard: CardDefinition | undefined, knownGrid: Grid, from: GridPosition, view: MatchView, candidateIds: readonly string[]) =>
    shotsOf(view, knownGrid, from, aimedCard, candidateIds),
  );
  // A Declared Target: every Visible enemy can be named, the shot is checked in the Tick it fires.
  const targetableIdsOf = lastResult((aimedCard: CardDefinition, candidateIds: readonly string[], from: GridPosition, view: MatchView, shotLines: readonly ShotDrawing[]) =>
    heroesInReach(view, aimedCard, candidateIds, from, shotLines),
  );
  const rangeAreaOf = lastResult((shown: boolean, knownGrid: Grid, from: GridPosition, aimedCard: CardDefinition | undefined) =>
    shown && aimedCard ? cardRangeArea(knownGrid, from, aimedCard) : NO_RANGE,
  );
  // The aiming sheet says so when the shot at an enemy cannot hit from where the Hero will stand.
  const aimHintOf = lastResult((namesDeclaredTarget: boolean, aimedCard: CardDefinition | undefined, shotLines: readonly ShotDrawing[]) => {
    if (!namesDeclaredTarget || !aimedCard || aimedCard.range === undefined) return undefined;
    const outOfReach = shotLines.some((shot) => !shot.ringed || shot.segments.some((segment) => segment.style !== SegmentStyle.Clear));
    return outOfReach ? "red lines may miss from the planned position" : undefined;
  });
  return ({ view, playing }: PlanningDisplayInputs, { aimedCard, aimsAtTile }: { aimedCard: CardDefinition | undefined; aimsAtTile: boolean }, from: GridPosition, knownGrid: Grid) => {
    const candidateIds = candidateIdsOf(playing, aimedCard, view);
    const shotLines = playing ? NO_SHOTS : shotLinesOf(aimedCard, knownGrid, from, view, candidateIds);
    // A card that aims at another Hero reaches it only inside its Range area, and a shot must be able to hit (issue 209).
    const aimsAtOtherHero = aimedCard !== undefined && !aimsAtTile && aimedCard.target !== CardTarget.SelfHero;
    const namesDeclaredTarget = aimedCard?.type === CardType.Attack && aimedCard.target === CardTarget.VisibleEnemy;
    const targetableIds = aimsAtOtherHero && !namesDeclaredTarget ? targetableIdsOf(aimedCard, candidateIds, from, view, shotLines) : candidateIds;
    return {
      shotLines,
      targetableIds,
      rangeArea: rangeAreaOf(aimsAtOtherHero && !playing, knownGrid, from, aimedCard),
      noEnemyInRange: aimsAtOtherHero && targetableIds.length === 0,
      aimHint: aimHintOf(namesDeclaredTarget, aimedCard, shotLines),
    };
  };
}

/** The card whose use is in progress and what it changes on screen: the Cover it places, the HUD focus, the camera framing and the places a pulled card can be dropped on. */
function cardInUseStage() {
  const coverChangeOf = lastResult((playing: boolean, ownPlaced: readonly GridPosition[], view: MatchView, squadPlans: SquadPlan[], aimsToPlaceCover: boolean) =>
    playing ? undefined : plannedCoverPlan(ownPlaced, view.heroes, squadPlans, aimsToPlaceCover),
  );
  // While a card is pulled, the places it can be dropped on are lit (issue 410): the tiles of Move 3 and of its tile target, and the Heroes its
  // Primary can be aimed at. They are the same places the tap flow offers.
  const dragPlacesOf = lastResult((pulling: boolean, heldInHand: CardIndex | undefined, view: MatchView, from: GridPosition, knownGrid: Grid): DropPlaces | undefined => {
    if (!pulling || heldInHand === undefined) return undefined;
    const selected = view.ownHero;
    const card = withReach(HERO_DECKS[selected.heroClass][heldInHand]!, selected.hidden);
    return { selfId: selected.id, heroIds: dropHeroIds(view, card, knownGrid, from), primaryTiles: tileTargetsOf(view, knownGrid, from, card), moveTiles: reachableMoveDestinations(from, view.grid), here: undefined };
  });
  const dragHighlightsOf = lastResult((dragPlaces: DropPlaces | undefined) => (dragPlaces ? [...dragPlaces.moveTiles, ...dragPlaces.primaryTiles] : NO_TILES));
  return (
    { view, planning, playing }: PlanningDisplayInputs,
    context: { squadPlans: SquadPlan[]; from: GridPosition; knownGrid: Grid; aimedCard: CardDefinition | undefined; aimsAtTile: boolean },
  ) => {
    const { armed, aiming, pull } = planning;
    const energy = energyReadout(view.ownHero.heroClass, planning.queue, planning.pitched);
    // The card whose use is in progress: pressed or pulled out, or selected for a tile or target.
    const heldInHand = playing ? undefined : heldCard(pull);
    const cardInUse = playing ? undefined : (heldInHand ?? armed ?? aiming);
    // A card that places Cover counts from the moment it is picked up (pulled from the Hand) or aimed, so the player sees at once which Cover it takes.
    const aimsToPlaceCover = !playing && (placesCover(context.aimedCard) || (heldInHand !== undefined && placesCover(HERO_DECKS[view.ownHero.heroClass][heldInHand])));
    const coverChange = coverChangeOf(playing, view.ownPlacedCover, view, context.squadPlans, aimsToPlaceCover);
    const picking = (armed !== undefined || aiming !== undefined) && !playing;
    const pulling = !playing && pull.phase === "pulled";
    const dragPlaces = dragPlacesOf(pulling, heldInHand, view, context.from, context.knownGrid);
    return {
      energy,
      heldInHand,
      cardInUse,
      aimsToPlaceCover,
      coverChange,
      coverPlan: coverChange ?? NO_COVER_PLAN,
      focus: hudFocus({ energy: energy.available, stage: cardUseStage(cardInUse, pull) }),
      picking,
      /** The hero whose surroundings the camera frames while a tile is picked. */
      frameHero: picking && (armed !== undefined || context.aimsAtTile) ? context.from : undefined,
      pulling,
      dragPlaces,
      dragHighlights: dragHighlightsOf(dragPlaces),
    };
  };
}

/** The Heroes and the Prime Zone as the board and the zone HUD show them. */
function zoneStage() {
  const heroesOf = lastResult((heroes: MatchView["heroes"], playback: PlaybackState | undefined): readonly TokenHero[] => onBoard(heroes, playback));
  // Unknown enemies have no marker; Ghosts stay where they were last seen, faded.
  const enemiesOf = lastResult((enemies: MatchView["enemies"], playback: PlaybackState | undefined): readonly TokenHero[] => enemyTokens(enemies, (visible) => onBoard(visible, playback)));
  // The tint of the Prime Zone tiles (`zoneTint`), the same object while the score looks the same.
  const tintOf = lastResult(zoneLook);
  return ({ view, playback, scoresAfter, zonesAfter, forceContested }: PlanningDisplayInputs) => {
    const boardHeroes = heroesOf(view.heroes, playback);
    const boardEnemies = enemiesOf(view.enemies, playback);
    const contestedNow = zoneOccupancy(boardHeroes, boardEnemies).contested || forceContested;
    const score = pointsZoneScore(view.zones, view.squad, contestedNow);
    const zoneList = zonesAfter ?? view.zones;
    // The zones after the Resolution belong to the next Round.
    const countdown = primeCountdown(zoneList, zonesAfter ? view.round + 1 : view.round);
    return {
      boardHeroes,
      boardEnemies,
      contestedNow,
      score,
      tint: tintOf(score.state, score.filled),
      points: scoresAfter ?? view.scores,
      zoneList,
      countdown,
      enemySquad: view.squad === SquadId.Left ? SquadId.Right : SquadId.Left,
    };
  };
}

/** What the Resolution being played back puts on the board: nothing while the Squad plans. */
function playbackPartOf(playback: PlanningDisplayInputs["playback"]): Pick<BoardDisplay, "hitIds" | "clips" | "clipDelays" | "walks" | "sightAfter" | "aims" | "effects"> {
  if (!playback) return { hitIds: NO_IDS, clips: NO_RECORD, clipDelays: NO_RECORD, walks: NO_WALKS, sightAfter: undefined, aims: NO_RECORD, effects: NO_EFFECTS };
  const { hit, clips, clipDelays, walks, sightAfter, aims, effects } = playback;
  return { hitIds: hit, clips, clipDelays, walks, sightAfter, aims, effects };
}

/** The board's picture from the parts the stages derived. */
function boardOf(
  { view, planning, playback }: PlanningDisplayInputs,
  parts: {
    plan: ReturnType<ReturnType<typeof planStage>>;
    cover: ReturnType<ReturnType<typeof coverStage>>;
    lines: ReturnType<ReturnType<typeof linesStage>>;
    aiming: ReturnType<ReturnType<typeof aimingStage>>;
    targets: ReturnType<ReturnType<typeof targetsStage>>;
    use: ReturnType<ReturnType<typeof cardInUseStage>>;
    zone: ReturnType<ReturnType<typeof zoneStage>>;
  },
): BoardDisplay {
  const { plan, cover, lines, aiming, targets, use, zone } = parts;
  const { dragPlaces } = use;
  return {
    destroyedCover: cover.shownDestroyed,
    placedCover: cover.shownPlaced,
    ownPlacedCover: cover.shownOwnPlaced,
    coverPlan: use.coverPlan,
    wreckCover: view.wreckCover,
    revealedAreas: view.revealedAreas,
    scrapFields: view.scrapFields,
    scannedAreas: view.scannedAreas,
    visibleTiles: view.visibleTiles,
    heroes: zone.boardHeroes,
    enemies: zone.boardEnemies,
    selectedId: planning.selectedId,
    ownHeroId: view.ownHero.id,
    targetableIds: dragPlaces ? dragPlaces.heroIds : targets.targetableIds,
    ...playbackPartOf(playback),
    highlights: dragPlaces ? use.dragHighlights : aiming.highlights,
    markers: aiming.markers,
    moveFrameHero: use.frameHero,
    zoneTint: zone.tint,
    primeWalls: zone.countdown !== undefined,
    rangeArea: targets.rangeArea,
    shotLines: targets.shotLines,
    paths: plan.paths,
    targetLines: lines.targetLines,
    crossfireRings: lines.crossfireRings,
    effectPaths: lines.effectPaths,
    marks: lines.marks,
    collisionTiles: plan.collisionTiles,
  };
}

/** What the planning screen shows: the board's picture and the parts the HUD around it needs. */
export type PlanningDisplay = ReturnType<ReturnType<typeof createPlanningDisplay>>;

/**
 * The derivation of what one planning screen shows. Call the returned function with the current inputs on every render: it gives back
 * the same arrays and objects for the parts whose inputs have not changed.
 */
export function createPlanningDisplay() {
  const stages = { plan: planStage(), cover: coverStage(), lines: linesStage(), aiming: aimingStage(), targets: targetsStage(), use: cardInUseStage(), zone: zoneStage() };
  return (inputs: PlanningDisplayInputs) => {
    const plan = stages.plan(inputs);
    const cover = stages.cover(inputs);
    const from = planningFromOf(inputs.planning.queue, inputs.view.ownHero.position);
    const lines = stages.lines(inputs, cover.knownGrid, plan.squadPlans);
    const aiming = stages.aiming(inputs, from, cover.knownGrid);
    const targets = stages.targets(inputs, aiming, from, cover.knownGrid);
    const use = stages.use(inputs, { squadPlans: plan.squadPlans, from, knownGrid: cover.knownGrid, aimedCard: aiming.aimedCard, aimsAtTile: aiming.aimsAtTile });
    const zone = stages.zone(inputs);
    const board = boardOf(inputs, { plan, cover, lines, aiming, targets, use, zone });
    return { board, plan: plan.plan, issues: plan.issues, cover, lines, aiming, targets, use, zone };
  };
}
