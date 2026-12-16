// The terrain of the board and what changes on it: the scenery, the Prime Zone and the Outposts, Scout Drone and scanned areas,
// Scrap fields, Cover, and the laser walls around the Prime Zone.
import { type Grid, NOTSTROM_MAP, positionKey, tileAt } from "game-core";
import { Container, Graphics } from "pixi.js";
import { clock } from "./board-scene";
import type { BoardDisplay } from "./board-display";
import { addAt, areaColorOf, drawLaserWalls, drawOutposts, drawScoutArea, drawScrapField, drawTerrain, drawZone, scannedMark, scoutDroneMark } from "./board-drawing";
import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { gridToWorld, TILE_HEIGHT, TILE_WIDTH } from "./board-layout";
import { coverGridOf, depthOf, floorOutline, litTiles } from "./terrain";
import { areaLift, areaRing, finished, LASER_FLICKER_MS, laserWallAlpha, TRANSITION_MS, zoneBorderAlpha, type ZoneLook, zoneRingAt } from "./vision-effects";
import { type PixelAtlas, PixelScenery } from "./pixel-terrain";
import type { SeenAreas } from "./fog-of-war";

/** The containers the terrain is drawn into. */
export interface Terrain {
  floor: Container;
  objects: Container;
  planning: Container;
  /** The tileset of the Pixel art style; absent in the Original style. */
  atlas?: PixelAtlas;
}

/** The scenery of the Pixel art style (absent in the Original style), lit where the Squad sees. */
export function useScenery(terrain: Terrain | undefined, p: Pick<BoardDisplay, "destroyedCover" | "visibleTiles" | "heroes" | "enemies">): PixelScenery | undefined {
  const { destroyedCover, visibleTiles, heroes, enemies } = p;
  const [scenery, setScenery] = useState<PixelScenery>();
  // Pixel art: the floor is baked into one texture and the Walls and Cover are sprites. They are built again only when the map's
  // own Cover changes (destroyed Cover); Placed Cover, wrecks and the fog are drawn over them by the effect below.
  const destroyedKey = destroyedCover.map(positionKey).join(";");
  useEffect(() => {
    if (!terrain?.atlas) return;
    const built = new PixelScenery(terrain.atlas, coverGridOf(destroyedCover, [], []));
    built.attach(terrain.floor, terrain.objects);
    setScenery(built);
    return () => {
      setScenery(undefined);
      built.destroy();
    };
    // `destroyedKey` stands for `destroyedCover`: the scenery is built again when the set of destroyed Cover changes, not its array.
  }, [terrain, destroyedKey]);
  useEffect(() => {
    if (!scenery) return;
    scenery.setLit(litTiles(visibleTiles, heroes.map((hero) => hero.position)));
  }, [scenery, visibleTiles, heroes]);
  useEffect(() => {
    if (!scenery) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = (now: number, reduced: boolean) => {
      scenery.tick(now, reduced);
      scenery.clear(now, reduced, terrain!.objects.children);
    };
    frame(clock.now(), reducedMotion);
    // Without motion the clearings change only when the Heroes are drawn again; the tokens are built before this effect runs.
    if (reducedMotion) return;
    return clock.subscribe((now) => frame(now, false));
  }, [scenery, terrain, heroes, enemies]);
  return scenery;
}

/** What the effects of the terrain share: what it made, what animates for 3 s, what pulses all the time, and when the effects began. */
interface TerrainFx {
  created: Container[];
  /** Run on every frame for 3 s after the redraw (a transition). */
  animated: ((now: number) => void)[];
  /** Run on every frame while the zone is on screen (the idle pulse), unlike `animated`, which ends after 3 s. */
  idle: ((now: number) => void)[];
  effectBegan: number;
  reducedMotion: boolean;
}

type TerrainLayersOf = { floor: Container; objects: Container; planning: Container };

/** The Prime Zone tint (grey, teal, gold, amber, red) with its pulsing border; our Squad holding it sends a ring over the zone. */
function addZoneFx(
  fx: TerrainFx,
  planning: Container,
  grid: Grid,
  look: { zoneColor: ZoneLook["color"]; zoneAlpha: ZoneLook["alpha"]; zoneEmblemAlpha: ZoneLook["emblemAlpha"]; zoneRingOn: ZoneLook["ring"]; ringSeen: MutableRefObject<string> },
): void {
  const { zoneColor, zoneAlpha, zoneEmblemAlpha, zoneRingOn, ringSeen } = look;
  const zone = drawZone(planning, grid, { color: zoneColor, alpha: zoneAlpha, emblemAlpha: zoneEmblemAlpha });
  const zoneTiles = zone.tiles;
  fx.created.push(...zone.created, ...drawOutposts(planning, grid));
  if (zone.border && zone.glow) {
    const { border, glow } = zone;
    const setBorder = (now: number) => {
      const alpha = zoneBorderAlpha(now, fx.reducedMotion);
      border.alpha = alpha;
      glow.alpha = alpha * 0.25;
    };
    setBorder(0);
    if (!fx.reducedMotion) fx.idle.push(setBorder);
  }
  if (!zoneRingOn || zoneTiles.length === 0) {
    ringSeen.current = "";
    return;
  }
  const middle = gridToWorld({ col: zoneTiles.reduce((sum, tile) => sum + tile.col, 0) / zoneTiles.length, row: zoneTiles.reduce((sum, tile) => sum + tile.row, 0) / zoneTiles.length });
  const zoneRing = new Graphics().ellipse(0, 0, TILE_WIDTH * 1.4, TILE_HEIGHT * 1.4).stroke({ width: 3, color: zoneColor });
  zoneRing.position.set(middle.x, middle.y);
  planning.addChild(zoneRing);
  fx.created.push(zoneRing);
  const pulseOf = (ms: number) => {
    const { scale, alpha } = zoneRingAt(ms);
    zoneRing.scale.set(scale);
    zoneRing.alpha = alpha;
  };
  // One ring per Resolution held: it plays when the hold level (the tint) is new, not on every redraw.
  const ringKey = `${zoneColor}-${zoneAlpha}`;
  if (fx.reducedMotion || ringSeen.current === ringKey) zoneRing.visible = false;
  else fx.animated.push((now) => pulseOf(now));
  ringSeen.current = ringKey;
}

/**
 * Scout Drone areas: the tiles lift from the middle outwards in cyan, two pips count the Resolutions left. An area that was already
 * there before this redraw stands lifted; only a new one plays. Returns the areas seen now.
 */
function addScoutAreas(fx: TerrainFx, layers: TerrainLayersOf, grid: Grid, revealedAreas: BoardDisplay["revealedAreas"], areaSeen: SeenAreas): SeenAreas {
  const { planning, objects } = layers;
  const seenNow: SeenAreas = new Map();
  for (const { center, size, remaining } of revealedAreas) {
    const key = `${positionKey(center)},${size}`;
    seenNow.set(key, { center, size });
    const plays = !fx.reducedMotion && !areaSeen.has(key);
    const area = drawScoutArea(planning, grid, { center, size, remaining }, (tile) => areaRing(center, tile));
    fx.created.push(...area.created);
    // The drone circles over the area and scans; it hangs still with reduced motion.
    const drone = scoutDroneMark(center, size, fx.reducedMotion);
    drone.container.zIndex = depthOf(center) + size;
    objects.addChild(drone.container);
    fx.created.push(drone.container);
    drone.update(0);
    if (!fx.reducedMotion) fx.idle.push((now) => drone.update(now - fx.effectBegan));
    if (!plays) continue;
    for (const { tint, ring } of area.tints) {
      tint.alpha = 0;
      fx.animated.push((now) => {
        tint.alpha = areaLift(now, ring);
      });
    }
  }
  return seenNow;
}

/** Areas the enemy scans: a dashed amber outline with a sweep and the Resolutions left. */
function addScannedAreas(fx: TerrainFx, objects: Container, scannedAreas: BoardDisplay["scannedAreas"]): void {
  for (const { center, size, remaining } of scannedAreas) {
    const mark = scannedMark(center, size, remaining, fx.reducedMotion);
    mark.container.zIndex = depthOf(center) + size;
    objects.addChild(mark.container);
    fx.created.push(mark.container);
    mark.update(0);
    if (!fx.reducedMotion) fx.idle.push((now) => mark.update(now - fx.effectBegan));
  }
}

/** An area that ran out: the fog closes again from the outside inwards instead of cutting. */
function addClosingAreas(fx: TerrainFx, planning: Container, grid: Grid, areaSeen: SeenAreas, seenNow: SeenAreas): void {
  if (fx.reducedMotion) return;
  for (const [key, { center, size }] of areaSeen) {
    if (seenNow.has(key)) continue;
    const reach = Math.floor(size / 2);
    for (let row = center.row - reach; row <= center.row + reach; row++) {
      for (let col = center.col - reach; col <= center.col + reach; col++) {
        if (tileAt(grid, { col, row }) === undefined) continue;
        const tint = new Graphics().poly(floorOutline()).fill({ color: areaColorOf(), alpha: 0.28 });
        addAt(planning, fx.created, tint, { col, row });
        const outward = reach - areaRing(center, { col, row });
        fx.animated.push((now) => {
          tint.alpha = 1 - areaLift(now, outward);
        });
      }
    }
  }
}

/** Runs the animated and idle effects on the clock: a transition ends within 3 s, the idle pulse never ends. Returns what stops it. */
function runTerrainFx(fx: TerrainFx): (() => void) | undefined {
  const { animated, idle, reducedMotion } = fx;
  const effectStart = clock.now();
  let stopEffects: (() => void) | undefined;
  const runEffects = (now: number) => {
    for (const update of animated) update(now - effectStart);
    for (const update of idle) update(now);
    // Every transition (the longest: a ring of the zone or an area of up to 5 rings) is over within 3 s; the idle pulse never ends.
    const transitioning = animated.length > 0 && !finished(now - effectStart, TRANSITION_MS);
    if (reducedMotion || (idle.length === 0 && !transitioning)) stopEffects?.();
  };
  runEffects(effectStart);
  if (!reducedMotion && (idle.length > 0 || animated.length > 0)) stopEffects = clock.subscribe(runEffects);
  return stopEffects;
}

/** The terrain with its zones and areas: the Prime Zone tint, the Outposts, Scout Drone and scanned areas, and the Scrap Fields. */
export function useTerrain(
  terrain: Terrain | undefined,
  p: Pick<BoardDisplay, "destroyedCover" | "placedCover" | "ownPlacedCover" | "wreckCover" | "revealedAreas" | "scannedAreas" | "scrapFields" | "visibleTiles" | "heroes" | "zoneTint" | "shotLines">,
  { coverGrid, strokeScale }: { coverGrid: Grid; strokeScale: number },
): void {
  const { destroyedCover, placedCover, ownPlacedCover, wreckCover, revealedAreas, scannedAreas, scrapFields, visibleTiles, heroes } = p;
  const { color: zoneColor, alpha: zoneAlpha, emblemAlpha: zoneEmblemAlpha, ring: zoneRingOn } = p.zoneTint;
  // Aiming an Attack is the state that draws lines of fire.
  const aiming = p.shotLines.length > 0;
  const areaSeen = useRef<SeenAreas>(new Map());
  const ringSeen = useRef("");
  // The terrain is drawn again when Cover the Squad has seen destroyed changes.
  useEffect(() => {
    if (!terrain) return;
    const { floor, objects, planning } = terrain;
    const grid = coverGrid;
    const lit = litTiles(visibleTiles, heroes.map((hero) => hero.position));
    const created: Container[] = drawTerrain({ floor, objects, planning }, { grid, strokeScale, lit, placedCover, ownPlacedCover, destroyedCover });
    const fx: TerrainFx = { created, animated: [], idle: [], effectBegan: clock.now(), reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches };
    addZoneFx(fx, planning, grid, { zoneColor, zoneAlpha, zoneEmblemAlpha, zoneRingOn, ringSeen });
    const seenNow = addScoutAreas(fx, { floor, objects, planning }, grid, revealedAreas, areaSeen.current);
    // Scrap Fields: violet tiles with scrap and wire.
    for (const field of scrapFields) created.push(...drawScrapField(planning, grid, field));
    addScannedAreas(fx, objects, scannedAreas);
    addClosingAreas(fx, planning, grid, areaSeen.current, seenNow);
    areaSeen.current = seenNow;
    const stopEffects = runTerrainFx(fx);
    return () => {
      stopEffects?.();
      created.forEach((child) => child.destroy({ children: true }));
    };
  }, [terrain, strokeScale, aiming, destroyedCover, placedCover, ownPlacedCover, wreckCover, revealedAreas, scannedAreas, scrapFields, visibleTiles, heroes, zoneColor, zoneAlpha, zoneEmblemAlpha, zoneRingOn]);
}

/** The laser walls of the Prime Zone: closed while it is inactive (they show through the fog), a short flicker when it opens. */
export function usePrimeWalls(terrain: Terrain | undefined, primeWalls: boolean): void {
  const wallsWereUp = useRef(false);
  useEffect(() => {
    if (!terrain) return;
    // The walls stand among the props and the Heroes (sorted by depth), so a Hero in front of the zone is drawn over its wall and
    // the core inside it over the posts at the back.
    const drawn = drawLaserWalls(terrain.objects, NOTSTROM_MAP);
    const flicker = wallsWereUp.current && !primeWalls && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    wallsWereUp.current = primeWalls;
    if (!primeWalls && !flicker) {
      drawn.created.forEach((child) => child.destroy({ children: true }));
      return;
    }
    let stopFlicker: (() => void) | undefined;
    const began = clock.now();
    const run = (now: number) => {
      const ms = now - began;
      drawn.panels.forEach((panel, index) => {
        panel.alpha = flicker ? laserWallAlpha(ms, index) : 1;
      });
      drawn.posts.forEach((post) => {
        post.alpha = flicker ? laserWallAlpha(ms, 1000) : 1;
      });
      if (!flicker || ms >= LASER_FLICKER_MS) stopFlicker?.();
    };
    run(began);
    if (flicker) stopFlicker = clock.subscribe(run);
    return () => {
      stopFlicker?.();
      drawn.created.forEach((child) => child.destroy({ children: true }));
    };
  }, [terrain, primeWalls]);
}
