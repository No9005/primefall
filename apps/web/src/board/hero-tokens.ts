// The Hero tokens on the board: the figure with its clip, rings, lights, Shield and status marks, the fade between an enemy and its
// Ghost, and the glide of a Step or a Pull while the Resolution plays.
import { coverAt, CoverKind, type Grid, type HeroClass } from "game-core";
import { Container, Graphics } from "pixi.js";
import { type BoardClock, clock, runFor } from "./board-scene";
import type { BoardDisplay, TokenHero } from "./board-display";
import { ghostMark } from "./board-drawing";
import { type MutableRefObject, useEffect, useRef } from "react";
import { gridToWorld, TILE_HEIGHT, TILE_WIDTH } from "./board-layout";
import { depthOf, footOffset } from "./terrain";
import { CLIP_SPEED, ClipPlayer } from "../heroes/clip-player";
import { hiddenSeenMark, markedMark, shieldMark, slowMark, STATUS_AT_REST_MS, type StatusMark } from "./effects-layer";
import { slideProgress } from "./weapon-effects";
import { baseFacing, type Facing } from "../heroes/facing";
import { enemyIsDrawn, walkProgress } from "./playback";
import { areaContains, canMove, enemyFade, finished, GHOST_ALPHA, GHOST_FADE_MS, pulseAlpha } from "./vision-effects";
import { restClipName } from "../heroes/hero-clips";
import { type HeroPose, marksFigure, shieldBubble } from "../heroes/hero-figure";
import { type PixelHero, styledHeroFigure } from "../heroes/heroes";
import { HERO_STYLE } from "../heroes/hero-style";
import type { HeroMarks } from "./shield-marks";
import { TERRAIN_STYLE } from "./terrain-style";

/** The still pose of a Hero's figure: Exhausted wins, then a hit (shown for reduced motion), else idle. */
function heroPose({ exhausted, hit }: { exhausted: boolean; hit: boolean }): HeroPose {
  if (exhausted) return "exhausted";
  return hit ? "hit" : "idle";
}

/** Whether the enemy was shown as a Ghost or as seen in the last frame, so the fade between the two can play. */
function previousSighting(heroId: string, ghosts: ReadonlySet<string>, seen: ReadonlySet<string>): "ghost" | "seen" | undefined {
  if (ghosts.has(heroId)) return "ghost";
  return seen.has(heroId) ? "seen" : undefined;
}

/** Grows a shape from small and transparent to full size in `ms`; with reduced motion it just shows. Returns a cancel function. */
function animateAppear(clock: BoardClock, shape: Graphics, ms: number): () => void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => undefined;
  shape.alpha = 0;
  shape.scale.set(0.4);
  return runFor(clock, (elapsed) => {
    const t = Math.min(1, elapsed / ms);
    shape.alpha = t;
    shape.scale.set(0.4 + 0.6 * t);
    return t >= 1;
  });
}

/** Fades a figure between the real figure and its Ghost; with reduced motion the caller does not call this. Returns a cancel function. */
function animateFade(clock: BoardClock, figure: Container, kind: "toGhost" | "toSeen" | "appear"): () => void {
  figure.alpha = enemyFade(kind, 0);
  return runFor(clock, (elapsed) => {
    figure.alpha = enemyFade(kind, elapsed);
    return finished(elapsed, GHOST_FADE_MS);
  });
}

/** Fades a shape from full to transparent in `ms`. Returns a cancel function. */
function animateFadeOut(clock: BoardClock, shape: Graphics, ms: number): () => void {
  return runFor(clock, (elapsed) => {
    const t = Math.min(1, elapsed / ms);
    shape.alpha = 1 - t;
    shape.scale.set(1 + 0.2 * t);
    return t >= 1;
  });
}

/** The props the tokens are drawn from. */
type TokenProps = Pick<
  BoardDisplay,
  "revealedAreas" | "heroes" | "enemies" | "selectedId" | "ownHeroId" | "targetableIds" | "hitIds" | "clips" | "clipDelays" | "walks" | "aims" | "effects" | "shotLines" | "marks"
>;

/** What the tokens read besides their props: the Cover, the camera's stroke scale, the frame clock and the facings of the Heroes. */
interface TokenContext {
  coverGrid: Grid;
  strokeScale: number;
  frameClock: MutableRefObject<number>;
  facings: MutableRefObject<Map<string, Facing>>;
}

/** What the tokens remember between redraws: one clip player per Hero, and what was shown last time, to animate a change. */
interface TokenMemory {
  clipPlayers: MutableRefObject<Map<string, ClipPlayer>>;
  bubbleSeen: MutableRefObject<Set<string>>;
  /** Enemy Heroes shown as a Ghost in the last redraw, to fade a change between Ghost and real figure. */
  ghostSeen: MutableRefObject<Set<string>>;
  enemiesSeen: MutableRefObject<Set<string>>;
  /** The enemies were drawn at least once, so an enemy that is new in the view came into sight and did not just load with the board. */
  enemiesDrawn: MutableRefObject<boolean>;
}

/** What one redraw of the tokens reads. */
type TokenInputs = TokenProps & TokenContext & TokenMemory;

/** What one redraw of the tokens builds, and what the effect must cancel or destroy when the tokens are drawn again. */
interface TokenBuild {
  created: Container[];
  cancels: (() => void)[];
  /** The rings of the Heroes that can be tapped as target pulse (issue 209); with reduced motion they stand still. */
  pulsingRings: Graphics[];
  statusMarks: StatusMark[];
  /** Shields that change in this frame, and Heroes that slide one tile of Pull (the rules moved them already). */
  shieldMarks: StatusMark[];
  slides: { token: Container; fromX: number; fromY: number; startMs: number }[];
  /** Heroes that walk one tile in this frame glide from the tile they came from. */
  glides: { token: Container; fromX: number; fromY: number }[];
  /** The figures that play a clip (not the hit or Exhausted ones, which are flat poses). */
  animated: { id: string; heroClass: HeroClass; cover: CoverKind; pixel: PixelHero }[];
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const tokenRing = (color: number) => new Graphics().ellipse(0, -TILE_HEIGHT / 2, TILE_WIDTH * 0.42, TILE_HEIGHT * 0.42).stroke({ width: 4, color });

/** A soft light on the floor around each own Hero. */
function addHeroLights(tokens: Container, created: Container[], heroes: readonly TokenHero[]): void {
  for (const hero of heroes) {
    const { x, y } = gridToWorld(hero.position);
    const { color, alpha, rings } = TERRAIN_STYLE.heroLight;
    const light = new Graphics();
    // Drawn in one batch with the sprites around it: PixiJS gives a Graphics of 200 vertices or more a draw call of its own.
    light.context.batchMode = "batch";
    for (let ring = 1; ring <= rings; ring++) {
      const reach = ring / rings;
      light.ellipse(0, 0, TILE_WIDTH * 0.9 * reach, TILE_HEIGHT * 0.9 * reach).fill({ color, alpha: alpha / rings });
    }
    light.position.set(x, y);
    light.zIndex = -1;
    tokens.addChild(light);
    created.push(light);
  }
}

/**
 * The container of a Hero's token at its tile. A Hero that is pulled slides from the tile it was pulled from, and a Hero that walks
 * one tile in this frame glides from the tile it came from; both are registered in `build` for the clip loop.
 */
function startToken(inputs: TokenInputs, build: TokenBuild, hero: TokenHero, enemy: boolean): Container {
  const { effects, walks, enemiesSeen } = inputs;
  const { x, y } = gridToWorld(hero.position);
  const token = new Container();
  token.position.set(x, y + footOffset());
  token.zIndex = depthOf(hero.position) + 0.5;
  // Only a figure that was on the board before can move on it: a Ghost, and an enemy that has just come into sight, stand where
  // they are (they fade in; a glide from a tile of an earlier Round would slide them across the map).
  const movable = canMove(hero, enemy, enemiesSeen.current.has(hero.id));
  const slide = !movable || prefersReducedMotion() ? undefined : effects.find((cue) => cue.kind === "pull" && cue.toId === hero.id);
  if (slide?.kind === "pull" && slide.from) {
    // The token starts on the tile it was pulled from and slides to the one the rules put it on.
    const from = gridToWorld(slide.from);
    build.slides.push({ token, fromX: from.x - x, fromY: from.y - y, startMs: slide.startMs });
  }
  const walkedFrom = movable ? walks[hero.id] : undefined;
  if (walkedFrom !== undefined && !prefersReducedMotion()) {
    const from = gridToWorld(walkedFrom);
    build.glides.push({ token, fromX: from.x - x, fromY: from.y - y });
  }
  return token;
}

/** The ring of the selected Hero and the pulsing ring of a Hero that can be tapped as the target. */
function addTokenRings(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero, enemy: boolean): void {
  const { selectedId, targetableIds, shotLines } = inputs;
  if (hero.id === selectedId) token.addChild(tokenRing(0x2ec4b6));
  const cannotHit = shotLines.some((shot) => shot.targetId === hero.id && !shot.ringed);
  if (targetableIds.includes(hero.id) && !cannotHit) {
    const targetRing = tokenRing(enemy ? 0xe5484d : 0x2ec4b6);
    token.addChild(targetRing);
    build.pulsingRings.push(targetRing);
  }
}

/** The fade of an enemy that just left sight (to its Ghost) or came into sight (from its Ghost, or from nothing). */
function fadeEnemy(inputs: TokenInputs, build: TokenBuild, figure: Container, hero: TokenHero): void {
  const { revealedAreas, ghostSeen, enemiesSeen, enemiesDrawn } = inputs;
  const was = previousSighting(hero.id, ghostSeen.current, enemiesSeen.current);
  if (hero.ghost && was === "seen") build.cancels.push(animateFade(clock, figure, "toGhost"));
  else if (!hero.ghost && was === "ghost") build.cancels.push(animateFade(clock, figure, "toSeen"));
  else if (!hero.ghost && was === undefined && (enemiesDrawn.current || revealedAreas.some((area) => areaContains(area.center, area.size, hero.position)))) {
    // A Scout Drone lifted the fog over it, or a walking Hero came into sight of it (it shows with the next Round's view): it fades in.
    build.cancels.push(animateFade(clock, figure, "appear"));
  }
}

/** The figure of a Hero in its pose, with the Ghost and Hidden looks, and the fade of an enemy. Returns the pose it drew. */
function addFigure(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero, enemy: boolean): string {
  const { clips, hitIds, strokeScale, facings, coverGrid, ownHeroId } = inputs;
  // A hit Hero plays the Hit clip; with reduced motion nothing moves, so it shows the flat white pose instead.
  const reduced = prefersReducedMotion();
  // An Exhausted Hero plays its fall in the frame that Exhausts it; at any other time it shows the flat pose (a saved match too).
  const falling = hero.exhausted && clips[hero.id] === "exhausted" && !reduced;
  const pose = heroPose({ exhausted: hero.exhausted && !falling, hit: reduced && hitIds.includes(hero.id) });
  // The Squads are told apart by the ring under the figure: red enemy, teal ally, gold (with ticks) the Own Hero.
  const { figure, pixel } = styledHeroFigure(hero.heroClass, enemy, pose, strokeScale, { facing: facings.current.get(hero.id) ?? baseFacing(enemy), own: hero.id === ownHeroId });
  if (hero.ghost) figure.alpha = GHOST_ALPHA;
  // The Hidden clip fades the figure itself; reduced motion and every other moment show the ghost at once.
  if (hero.hidden && (clips[hero.id] !== "hidden" || reduced)) figure.alpha = 0.55;
  if (hero.ghost) token.addChild(ghostMark());
  // An enemy that just left sight fades to its Ghost; one seen again fades from the Ghost to the real figure.
  if (enemy && !reduced) fadeEnemy(inputs, build, figure, hero);
  token.addChild(figure);
  if (pose === "idle") build.animated.push({ id: hero.id, heroClass: hero.heroClass, cover: coverAt(coverGrid, hero.position), pixel });
  return pose;
}

/** The animated Shield mark of a Hero whose Shield changes in this frame (gained, or hit and absorbing), if there is one. */
function animatedShield(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero, heroMarks: HeroMarks | undefined): StatusMark | undefined {
  const { effects, strokeScale } = inputs;
  if (prefersReducedMotion() || hero.ghost) return undefined;
  const gain = effects.find((cue) => cue.kind === "shieldGain" && cue.toId === hero.id);
  const hit = effects.find((cue) => cue.kind === "shieldHit" && cue.toId === hero.id);
  if (gain?.kind !== "shieldGain" && hit?.kind !== "shieldHit") return undefined;
  const shield = shieldMark({
    held: heroMarks?.rubies ?? 0,
    ...(gain?.kind === "shieldGain" && { gain: { startMs: gain.startMs, amount: gain.amount } }),
    ...(hit?.kind === "shieldHit" && { hit: { startMs: hit.startMs, absorbed: hit.absorbed } }),
    cameraScale: strokeScale,
  });
  token.addChild(shield.container);
  build.shieldMarks.push(shield);
  return shield;
}

/** The bubble of a Shield that is not animated: it appears with an animation when it was not there before, and fades away when the Shield was used up or expired. */
function addBubble(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero, heroMarks: HeroMarks | undefined): void {
  const { strokeScale, bubbleSeen } = inputs;
  if (heroMarks?.bubble) {
    const bubble = shieldBubble(strokeScale);
    token.addChild(bubble);
    if (!bubbleSeen.current.has(hero.id)) build.cancels.push(animateAppear(clock, bubble, HERO_STYLE.marks.bubble.appearMs));
  } else if (bubbleSeen.current.has(hero.id) && !prefersReducedMotion()) {
    const bubble = shieldBubble(strokeScale);
    token.addChild(bubble);
    build.cancels.push(animateFadeOut(clock, bubble, HERO_STYLE.marks.bubble.appearMs));
  }
}

/** The Shield of a Hero: an animated mark in the frame where it changes, otherwise rubies and icons, and the bubble. */
function addShield(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero): void {
  const heroMarks = hero.ghost ? undefined : inputs.marks[hero.id];
  const shield = animatedShield(inputs, build, token, hero, heroMarks);
  if (shield !== undefined) return;
  if (heroMarks && (heroMarks.rubies > 0 || heroMarks.icons.length > 0)) token.addChild(marksFigure(heroMarks, inputs.strokeScale));
  // (The bubble of an animated Shield is part of its mark.)
  addBubble(inputs, build, token, hero, heroMarks);
}

/**
 * Marked and Slow are state: drawn whenever the Hero has them, also when the board is loaded mid-match. In the frame
 * that applies one, the effects layer draws it with its lock-on instead. A Hidden enemy that a Scout Drone area shows gets its eye and tag.
 */
function addStatusMarks(inputs: TokenInputs, build: TokenBuild, token: Container, hero: TokenHero, enemy: boolean): void {
  const { effects } = inputs;
  const locking = (kind: string) => effects.some((cue) => cue.kind === kind && "toId" in cue && cue.toId === hero.id);
  if (hero.marked && !hero.exhausted && !hero.ghost && !locking("marked")) {
    const mark = markedMark();
    token.addChild(mark.container);
    build.statusMarks.push(mark);
  }
  if (hero.slowed && !hero.exhausted && !hero.ghost && !locking("slow")) {
    const mark = slowMark();
    token.addChild(mark.container);
    build.statusMarks.push(mark);
  }
  // A Hidden enemy that a Scout Drone area shows: the figure at about 55 % (above), a cyan ring, an eye and the tag.
  if (enemy && hero.hidden && !hero.exhausted && !hero.ghost) token.addChild(hiddenSeenMark());
}

function addToken(inputs: TokenInputs, build: TokenBuild, tokens: Container, hero: TokenHero, enemy: boolean): void {
  // An enemy that goes Hidden is not drawn at all (Fog of War); only its own Squad sees the ghost.
  if (enemy && !enemyIsDrawn(inputs.clips[hero.id])) return;
  const token = startToken(inputs, build, hero, enemy);
  addTokenRings(inputs, build, token, hero, enemy);
  addFigure(inputs, build, token, hero, enemy);
  addShield(inputs, build, token, hero);
  addStatusMarks(inputs, build, token, hero, enemy);
  tokens.addChild(token);
  build.created.push(token);
}

/** The pulse of the target rings and the clip of every Hero: the active one of this frame, Idle otherwise. Reduced motion stands on the rest frame. */
function animateTokens(inputs: TokenInputs, build: TokenBuild): void {
  const { clips, clipDelays, frameClock, clipPlayers } = inputs;
  // The frame clock is reset while the board renders, before this build is replaced. The figures of the old build keep running
  // until then; if they read the live clock they would snap back to the start of their glide for a moment (a hop).
  const frameStart = frameClock.current;
  const reducedMotion = prefersReducedMotion();
  const pulseStart = clock.now();
  const pulse = (now: number) => {
    const alpha = pulseAlpha(now - pulseStart, reducedMotion);
    for (const targetRing of build.pulsingRings) targetRing.alpha = alpha;
  };
  if (build.pulsingRings.length > 0) {
    pulse(pulseStart);
    if (!reducedMotion) build.cancels.push(clock.subscribe(pulse));
  }
  const playClips = (now: number) => {
    const frameMs = (now - frameStart) * CLIP_SPEED;
    for (const mark of build.shieldMarks) mark.update(frameMs);
    for (const { token, fromX, fromY, startMs } of build.slides) {
      const left = 1 - slideProgress(frameMs - startMs);
      token.pivot.set(-fromX * left, -fromY * left);
    }
    const walked = walkProgress(now - frameStart);
    for (const { token, fromX, fromY } of build.glides) token.pivot.set(-fromX * (1 - walked), -fromY * (1 - walked));
    // Marked and Slow are past their lock-on here; the Slow field keeps breathing.
    for (const mark of build.statusMarks) mark.update(reducedMotion ? STATUS_AT_REST_MS : 300 + now - pulseStart);
    for (const { id, heroClass, cover, pixel } of build.animated) {
      // A Hero with nothing to show stands, or stands behind the Cover it is on.
      const name = clips[id] ?? restClipName(cover);
      if (reducedMotion) {
        pixel.showStill(name);
        continue;
      }
      let player = clipPlayers.current.get(id);
      if (player === undefined) {
        player = new ClipPlayer(heroClass, now);
        clipPlayers.current.set(id, player);
      }
      player.play(name, now, clipDelays[id] ?? 0, clips);
      player.update(now);
      pixel.show(player.playing, player.clipTimeMs(now));
    }
  };
  playClips(clock.now());
  if (!reducedMotion) build.cancels.push(clock.subscribe(playClips));
}

function useTokenMemory(): TokenMemory {
  return {
    // One clip player per Hero; the figures are drawn again for every frame, the players (and their cross-fades) are not.
    clipPlayers: useRef(new Map<string, ClipPlayer>()),
    bubbleSeen: useRef(new Set<string>()),
    ghostSeen: useRef(new Set<string>()),
    enemiesSeen: useRef(new Set<string>()),
    enemiesDrawn: useRef(false),
  };
}

/** The Heroes' tokens: figure, rings, Shield and status marks, drawn again whenever what they show changes. */
export function useTokens(tokens: Container | undefined, p: TokenProps, context: TokenContext): void {
  const { heroes, enemies, selectedId, ownHeroId, targetableIds, hitIds, clips, clipDelays, walks, aims, effects, shotLines, marks } = p;
  const { coverGrid, strokeScale } = context;
  const memory = useTokenMemory();
  useEffect(() => {
    if (!tokens) return;
    const inputs: TokenInputs = { ...p, ...context, ...memory };
    const { ghostSeen, enemiesSeen, enemiesDrawn, bubbleSeen } = memory;
    const build: TokenBuild = { created: [], cancels: [], pulsingRings: [], statusMarks: [], shieldMarks: [], slides: [], glides: [], animated: [] };
    addHeroLights(tokens, build.created, heroes);
    heroes.forEach((hero) => addToken(inputs, build, tokens, hero, false));
    enemies.forEach((hero) => addToken(inputs, build, tokens, hero, true));
    ghostSeen.current = new Set(enemies.filter((hero) => hero.ghost).map((hero) => hero.id));
    enemiesSeen.current = new Set(enemies.filter((hero) => !hero.ghost).map((hero) => hero.id));
    enemiesDrawn.current = true;
    // A bubble appears with an animation only when it was not there before this redraw.
    bubbleSeen.current = new Set(Object.entries(marks).flatMap(([id, heroMarks]) => (heroMarks.bubble ? [id] : [])));
    animateTokens(inputs, build);
    return () => {
      build.cancels.forEach((cancel) => cancel());
      build.created.forEach((token) => token.destroy({ children: true }));
    };
  }, [tokens, strokeScale, heroes, enemies, selectedId, ownHeroId, targetableIds, hitIds, clips, clipDelays, walks, aims, effects, shotLines, marks, coverGrid]);
}
