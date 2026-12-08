// The Fog of War on the board: the cloud layer over the tiles the Squad does not see, how it follows a walk, and how a Scout
// Drone area clears and closes again.
import { type Grid, type GridPosition, positionKey, tileAt } from "game-core";
import { Container } from "pixi.js";
import { clock, runFor } from "./board-scene";
import type { BoardDisplay } from "./board-display";
import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { FogClouds, fogDuringWalk, fogShape, type FogWalker } from "./fog-clouds";
import { walkProgress } from "./playback";
import { areaContains, areaLift, areaRing, finished, TRANSITION_MS } from "./vision-effects";

/** The cloud layer over the unseen tiles (fog-clouds.ts). Made once per board; it turns with the view and drifts on its own. */
function useFogClouds(fogLayer: Container | undefined, coverGrid: Grid): FogClouds | undefined {
  const [fogClouds, setFogClouds] = useState<FogClouds>();
  useEffect(() => {
    if (!fogLayer) return;
    const clouds = new FogClouds(coverGrid, window.matchMedia("(prefers-reduced-motion: reduce)").matches, clock);
    fogLayer.addChild(clouds.container);
    setFogClouds(clouds);
    return () => {
      setFogClouds(undefined);
      clouds.destroy();
    };
  }, [fogLayer, coverGrid.width, coverGrid.height]);
  return fogClouds;
}

type FogGrid = Grid;

export type SeenAreas = Map<string, { center: GridPosition; size: number }>;

/** Tiles whose fog changes over time: the fog they have without the area, and how far the area has lifted. */
interface FadingTile {
  index: number;
  fog: number;
  lift: (ms: number) => number;
}

/** The tiles of the square area around `center`, each with its ring (0 in the middle). */
function fogAreaTiles(grid: FogGrid, center: GridPosition, size: number): { tile: GridPosition; ring: number }[] {
  const reach = Math.floor(size / 2);
  const tiles: { tile: GridPosition; ring: number }[] = [];
  for (let row = center.row - reach; row <= center.row + reach; row++) {
    for (let col = center.col - reach; col <= center.col + reach; col++) {
      if (tileAt(grid, { col, row }) !== undefined) tiles.push({ tile: { col, row }, ring: areaRing(center, { col, row }) });
    }
  }
  return tiles;
}

/** The tiles of the Scout Drone areas that fade the fog out (a new area) or back in (an area that ended); with reduced motion nothing fades. */
function fadingAreaTiles(
  inputs: { coverGrid: FogGrid; visibleTiles: Parameters<typeof fogShape>[1]; revealedAreas: BoardDisplay["revealedAreas"]; own: GridPosition[]; reduced: boolean },
  seen: SeenAreas,
): { fading: FadingTile[]; seenNow: SeenAreas } {
  const { coverGrid, visibleTiles, revealedAreas, own, reduced } = inputs;
  const seenNow: SeenAreas = new Map();
  const fading: FadingTile[] = [];
  const withoutAreas = fogShape(coverGrid, visibleTiles.filter((tile) => !revealedAreas.some((area) => areaContains(area.center, area.size, tile))), own);
  for (const { center, size } of revealedAreas) {
    const key = `${positionKey(center)},${size}`;
    seenNow.set(key, { center, size });
    if (reduced || seen.has(key)) continue;
    for (const { tile, ring } of fogAreaTiles(coverGrid, center, size)) {
      const index = tile.row * coverGrid.width + tile.col;
      fading.push({ index, fog: withoutAreas[index]!, lift: (ms) => 1 - areaLift(ms, ring) });
    }
  }
  if (reduced) return { fading, seenNow };
  for (const [key, { center, size }] of seen) {
    if (seenNow.has(key)) continue;
    const reach = Math.floor(size / 2);
    for (const { tile, ring } of fogAreaTiles(coverGrid, center, size)) {
      const index = tile.row * coverGrid.width + tile.col;
      fading.push({ index, fog: 0, lift: (ms) => 1 - areaLift(ms, reach - ring) });
    }
  }
  return { fading, seenNow };
}

/** Resolution: the fog follows the walking Heroes between the sight at the start and at the end of the Round. Returns what stops it. */
function followWalkFog(
  fogClouds: FogClouds,
  inputs: Pick<BoardDisplay, "visibleTiles" | "heroes" | "walks"> & { coverGrid: FogGrid; frameClock: MutableRefObject<number>; sightAfter: NonNullable<BoardDisplay["sightAfter"]>; reduced: boolean },
  fading: readonly FadingTile[],
): () => void {
  const { coverGrid, visibleTiles, heroes, walks, frameClock, sightAfter, reduced } = inputs;
  const ids = heroes.map((hero) => hero.id).filter((id) => sightAfter.startPositions[id] && sightAfter.endPositions[id]);
  const startFog = fogShape(coverGrid, visibleTiles, Object.values(sightAfter.startPositions));
  const endFog = fogShape(coverGrid, sightAfter.visibleTiles, Object.values(sightAfter.endPositions));
  const walkers: FogWalker[] = ids.map((id) => ({ from: sightAfter.startPositions[id]!, to: sightAfter.endPositions[id]!, at: { col: 0, row: 0 } }));
  const frame = new Float32Array(startFog.length);
  const startedAt = clock.now();
  // The frame start of this build (the live clock is already reset for the next frame while this fog still runs).
  const frameStart = frameClock.current;
  const step = (now: number) => {
    const progress = reduced ? 1 : walkProgress(now - frameStart);
    ids.forEach((id, index) => {
      const to = heroes.find((hero) => hero.id === id)!.position;
      const from = walks[id] ?? to;
      walkers[index]!.at.col = from.col + (to.col - from.col) * progress;
      walkers[index]!.at.row = from.row + (to.row - from.row) * progress;
    });
    fogDuringWalk(frame, startFog, endFog, coverGrid.width, walkers);
    // A Scout Drone area still lifts or closes over its own timing, on top of the walk.
    const ms = now - startedAt;
    for (const { index, fog, lift } of fading) frame[index] = (fog - frame[index]!) * lift(ms) + frame[index]!;
    fogClouds.setFog(frame);
  };
  step(startedAt);
  return clock.subscribe(step);
}

/** Planning: the fog as the Squad sees now, with the Scout Drone areas lifting or closing over their own timing. Returns what stops it, if anything runs. */
function settleFog(fogClouds: FogClouds, coverGrid: FogGrid, visibleTiles: Parameters<typeof fogShape>[1], own: GridPosition[], fading: readonly FadingTile[]): (() => void) | undefined {
  const finalFog = fogShape(coverGrid, visibleTiles, own);
  fogClouds.setFog(finalFog);
  if (fading.length === 0) return undefined;
  const frame = new Float32Array(finalFog);
  const step = (ms: number): boolean => {
    for (const { index, fog, lift } of fading) frame[index] = (fog - finalFog[index]!) * lift(ms) + finalFog[index]!;
    fogClouds.setFog(frame);
    const done = finished(ms, TRANSITION_MS);
    if (done) fogClouds.setFog(finalFog);
    return done;
  };
  step(0);
  return runFor(clock, step);
}

/**
 * The Fog of War: clouds over every tile the Squad does not see. The fog is the Squad's own sight only; it follows the walking
 * Heroes during a Resolution, and a Scout Drone area fades it out (or back in when it ends) over the area's own timing.
 */
export function useFogOfWar(
  fogLayer: Container | undefined,
  p: Pick<BoardDisplay, "revealedAreas" | "visibleTiles" | "heroes" | "walks" | "sightAfter">,
  { coverGrid, frameClock }: { coverGrid: Grid; frameClock: MutableRefObject<number> },
): void {
  const { revealedAreas, visibleTiles, heroes, walks, sightAfter } = p;
  const fogClouds = useFogClouds(fogLayer, coverGrid);
  const fogAreaSeen = useRef<SeenAreas>(new Map());
  useEffect(() => {
    if (!fogClouds) return;
    const own = heroes.map((hero) => hero.position);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { fading, seenNow } = fadingAreaTiles({ coverGrid, visibleTiles, revealedAreas, own, reduced }, fogAreaSeen.current);
    fogAreaSeen.current = seenNow;
    if (sightAfter) return followWalkFog(fogClouds, { coverGrid, visibleTiles, heroes, walks, frameClock, sightAfter, reduced }, fading);
    return settleFog(fogClouds, coverGrid, visibleTiles, own, fading);
  }, [fogClouds, coverGrid, visibleTiles, heroes, revealedAreas, sightAfter, walks]);
}
