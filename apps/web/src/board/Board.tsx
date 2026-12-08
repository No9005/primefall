import type { Grid, GridPosition } from "game-core";
import { Container } from "pixi.js";
import { BOARD_SCENE_NAME, type BoardLayers, boardScene, clock } from "./board-scene";
import { StageLayer } from "../stage/StageLayer";
import { type BoardDisplay, type BoardHandlers, NO_WALKS } from "./board-display";
import { type MutableRefObject, useEffect, useMemo, useRef, useState } from "react";
import { gridToWorld } from "./board-layout";
import { coverGridOf, coverLook, footOffset } from "./terrain";
import { EffectsLayer, type EffectsWorld } from "./effects-layer";
import { type Facing, turnHeroes } from "../heroes/facing";
import { PixelScenery } from "./pixel-terrain";
import { usePlanningOverlay } from "./planned-overlay";
import { useTokens } from "./hero-tokens";
import { useFogOfWar } from "./fog-of-war";
import { type Terrain, usePrimeWalls, useScenery, useTerrain } from "./terrain-effects";
import { type CameraControl, type CameraHost, type CameraInputs, type LatestInputs, useBoardCamera, useLatestInputs, useMoveFraming } from "./board-camera";

interface BoardProps {
  /** What the board draws (`board-display.ts`); the planning screen derives it. */
  display: BoardDisplay;
  on: BoardHandlers;
  /** Filled with a function that tells what the board has under a viewport point, for dropping a dragged card. */
  pickRef: CameraHost["pickRef"];
  /** Filled with a function that tells where a Hero is on screen (viewport pixels), to place the card sheet beside it. */
  heroScreenRef: CameraHost["heroScreenRef"];
  /** The part of the view that no HUD element covers, with the whole HUD or while a target is picked; the camera frames inside it. */
  freeArea: CameraInputs["freeArea"];
}

/** The containers of the board scene; they are new after a lost WebGL context, and everything below is drawn into them again. */
function useBoardLayers() {
  const [layers, setLayers] = useState<BoardLayers>();
  useEffect(() => boardScene.watchLayers(setLayers), []);
  // The layer of the attack effects (above the Heroes) and the world it shakes.
  const effectsHost = useMemo(() => layers && { layer: layers.effects, world: layers.world }, [layers]);
  const terrain = useMemo<Terrain | undefined>(() => layers && { floor: layers.floor, objects: layers.objects, planning: layers.planning, atlas: layers.atlas }, [layers]);
  return { layers, effectsHost, terrain };
}

/** The Cover of the board as the Squad knows it. */
function useCoverGrid({ destroyedCover, placedCover, wreckCover }: Pick<BoardDisplay, "destroyedCover" | "placedCover" | "wreckCover">): Grid {
  return useMemo(() => coverGridOf(destroyedCover, placedCover, wreckCover), [destroyedCover, placedCover, wreckCover]);
}

/**
 * When the playback frame being shown started (a new `effects` array is a new frame). The Shield and the Knockback slide of the
 * Heroes follow it, so a redraw of the figures in the middle of a frame (Cover that changes) does not start them again.
 */
function useFrameClock(effects: BoardDisplay["effects"]): MutableRefObject<number> {
  const frameClock = useRef(clock.now());
  const frameOfEffects = useRef(effects);
  if (frameOfEffects.current !== effects) {
    frameOfEffects.current = effects;
    frameClock.current = clock.now();
  }
  return frameClock;
}

/**
 * The way each Hero that has walked faces (presentation only). A Step turns it at once; it lasts until the next Step and is dropped
 * when the playback ends, so the next planning phase shows the base facing. Figures are rebuilt every frame, so it is kept here.
 */
function useHeroFacings({ heroes, enemies, walks, aims }: Pick<BoardDisplay, "heroes" | "enemies" | "walks" | "aims">): MutableRefObject<Map<string, Facing>> {
  const facings = useRef(new Map<string, Facing>());
  const turnsOfFrame = useRef({ walks, aims });
  if (turnsOfFrame.current.walks !== walks || turnsOfFrame.current.aims !== aims) {
    turnsOfFrame.current = { walks, aims };
    if (walks === NO_WALKS) facings.current.clear();
    turnHeroes(facings.current, { walks, aims }, (id) => {
      const enemy = enemies.some((hero) => hero.id === id);
      const position = (enemy ? enemies : heroes).find((hero) => hero.id === id)?.position;
      return position && { position, enemy };
    });
  }
  return facings;
}

/** The attack effects of the frame being shown, on their own layer above the Heroes; they shake the world. */
function useAttackEffects(
  effectsHost: { layer: Container; world: Container } | undefined,
  effects: BoardDisplay["effects"],
  { candidatesRef, enemyIdsRef }: Pick<LatestInputs, "candidatesRef" | "enemyIdsRef">,
  frameClock: MutableRefObject<number>,
): void {
  // The effects of the attacks of the frame being shown. They read the latest Heroes from refs, so a redraw of
  // the tokens does not restart them; a new frame (a new `effects` array) does.
  const effectsLayer = useRef<EffectsLayer | undefined>(undefined);
  useEffect(() => {
    if (!effectsHost) return;
    const layer = new EffectsLayer(effectsHost.layer);
    effectsLayer.current = layer;
    return () => {
      effectsLayer.current = undefined;
      layer.container.destroy({ children: true });
    };
  }, [effectsHost]);
  useEffect(() => {
    const layer = effectsLayer.current;
    if (!layer || !effectsHost) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tile = (position: GridPosition) => {
      const { x, y } = gridToWorld(position);
      return { x, y: y + footOffset() };
    };
    const world: EffectsWorld = {
      place: (id) => {
        const hero = candidatesRef.current.heroes.find((candidate) => candidate.id === id);
        return hero && tile(hero.position);
      },
      tile,
      builtCover: (position, grow) => coverLook(position, "half", true, grow),
      own: (id) => !enemyIdsRef.current.has(id),
    };
    layer.play(effects, frameClock.current, world, reduced);
    const step = (now: number) => {
      const shake = layer.update(now);
      effectsHost.world.pivot.set(shake.x, shake.y);
    };
    step(clock.now());
    const stop = effects.length > 0 ? clock.subscribe(step) : undefined;
    return () => {
      stop?.();
      effectsHost.world.pivot.set(0, 0);
    };
  }, [effects, effectsHost]);
}

function useBoardReady(scenery: PixelScenery | undefined): void {
  // The first frame that shows the tiles and the Heroes is the one the scene reports as ready (the seam of ADR 0026, rule 10).
  useEffect(() => {
    if (scenery) boardScene.markDrawn();
  }, [scenery]);
  // Whatever the effects above changed is drawn in one more frame; a board that changes nothing runs no frames.
  useEffect(() => boardScene.touch());
}

export function Board({ display: p, on, pickRef, heroScreenRef, freeArea }: BoardProps) {
  const input = useRef<HTMLDivElement>(null);
  const { layers, effectsHost, terrain } = useBoardLayers();
  const coverGrid = useCoverGrid(p);
  const latest = useLatestInputs(p, on);
  const frameClock = useFrameClock(p.effects);
  const facings = useHeroFacings(p);
  const [pressed, setPressed] = useState<GridPosition>();
  // The camera scale in steps; outlines are drawn in world pixels of `1 / strokeScale` so they keep their width on screen.
  const [strokeScale, setStrokeScale] = useState(1);
  const cameraControl = useRef<CameraControl | undefined>(undefined);
  // React runs the effects of the hooks below in the order they are called here.
  useMoveFraming(cameraControl, p.moveFrameHero);
  usePlanningOverlay(layers, p, { pressed, strokeScale });
  useTokens(layers?.objects, p, { coverGrid, strokeScale, frameClock, facings });
  useAttackEffects(effectsHost, p.effects, latest, frameClock);
  useFogOfWar(layers?.fog, p, { coverGrid, frameClock });
  const scenery = useScenery(terrain, p);
  useTerrain(terrain, p, { coverGrid, strokeScale });
  usePrimeWalls(terrain, p.primeWalls);
  useBoardCamera({ input, layers, cameraControl, pickRef, heroScreenRef }, { ...latest, freeArea, setPressed, setStrokeScale });
  useBoardReady(scenery);
  return (
    <div className="board" role="img" aria-label="Notstrom Map">
      <StageLayer scene={BOARD_SCENE_NAME} />
      <div ref={input} className="board-input" />
    </div>
  );
}
