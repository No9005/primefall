// The planning overlay of the board: the range, the highlights and the preview tile, the markers, the Cover plan, and the planned
// lines (paths, effect paths, target lines, Crossfire rings, shots, collisions). Drawn into the planning layers of the scene.
import type { GridPosition } from "game-core";
import { Container, Graphics, Text } from "pixi.js";
import { type BoardLayers, clock } from "./board-scene";
import type { BoardDisplay } from "./board-display";
import { addAt, COVER_OWN, coverTag, dashedTileOutline } from "./board-drawing";
import { useEffect } from "react";
import { gridToWorld, TILE_HEIGHT, TILE_WIDTH } from "./board-layout";
import { floorOutline, footOffset } from "./terrain";
import { pulseAlpha } from "./vision-effects";
import { styledHeroFigure } from "../heroes/heroes";
import { HERO_STYLE } from "../heroes/hero-style";
import { chestOf, dashRuns, SegmentStyle, type ShotDrawing, shotInWorld, type ShotInWorld } from "./shot-lines";
import { finalTile, PathOwner, type PlannedPath } from "./ally-paths";
import { type CrossfireRing, type EffectPath, LineKind, LineTone, NO_COVER_PLAN, RingSegment, type TargetLine } from "./target-lines";
import { PLAN_STYLE, SHOT_STYLE } from "./terrain-style";

/** Strokes `segment` as a run of dashes: long for a clear shot, dots for the stopped part, grey after a block. */
function strokeShotSegment(graphics: Graphics, { from, to, style }: ShotInWorld["segments"][number]): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return;
  const dash = style === SegmentStyle.Stopped ? SHOT_STYLE.dot : SHOT_STYLE.dash;
  const color = SHOT_STYLE[style];
  for (let start = 0; start < length; start += dash + SHOT_STYLE.gap) {
    const end = Math.min(start + dash, length);
    graphics.moveTo(from.x + ((to.x - from.x) * start) / length, from.y + ((to.y - from.y) * start) / length);
    graphics.lineTo(from.x + ((to.x - from.x) * end) / length, from.y + ((to.y - from.y) * end) / length);
  }
  graphics.stroke({ width: SHOT_STYLE.width, color, alpha: style === SegmentStyle.Beyond ? 0.6 : 1, cap: "round" });
}

const COLLISION_COLOR = 0xe5484d;

/** A small round badge (a pill for longer text) with the Queue slot number, centred on (x, y). */
function slotBadge(text: string, x: number, y: number, color: number): Container {
  const badge = new Container();
  badge.position.set(x, y);
  const label = new Text({ text, style: { fill: PLAN_STYLE.badgeText, fontSize: 14, fontWeight: "700" } });
  label.anchor.set(0.5);
  const width = Math.max(20, label.width + 10);
  badge.addChild(new Graphics().roundRect(-width / 2, -10, width, 20, 10).fill(color), label);
  return badge;
}

/** A flat ring on a tile's floor. */
function tileRing(tile: GridPosition, color: number, fillAlpha = 0): Graphics {
  const { x, y } = gridToWorld(tile);
  const ring = new Graphics().ellipse(x, y, TILE_WIDTH * 0.3, TILE_HEIGHT * 0.3);
  if (fillAlpha > 0) ring.fill({ color, alpha: fillAlpha });
  return ring.stroke({ width: PLAN_STYLE.width, color });
}

/**
 * A planned path: a line from the Hero through its Move destinations. The player's has a ring and a numbered badge at each
 * destination and a ghost copy of the Hero on the final tile; an ally's is the bare line, very faint.
 * The line and the rings lie on the floor (`ground`); the ghost and the numbers are drawn above the props (`top`), so a
 * wall in front of the final tile never hides what the player planned.
 */
function pathGraphics(path: PlannedPath, scale: number): { ground: Container; top: Container } {
  const { owner, from, stops } = path;
  const own = owner === PathOwner.Player;
  const color = own ? PLAN_STYLE.own : PLAN_STYLE.ally;
  const container = new Container();
  const top = new Container();
  const line = new Graphics();
  const start = chestOf(from);
  line.moveTo(start.x, start.y);
  for (const { tile } of stops) {
    const point = chestOf(tile);
    line.lineTo(point.x, point.y);
  }
  line.stroke({ width: PLAN_STYLE.width, color, cap: "round", join: "round" });
  container.addChild(line);
  if (!own) {
    container.alpha = PLAN_STYLE.allyAlpha;
    return { ground: container, top };
  }
  const ghost = styledHeroFigure(path.heroClass, false, "idle", scale).figure;
  const foot = gridToWorld(finalTile(path));
  ghost.position.set(foot.x, foot.y + footOffset());
  ghost.alpha = PLAN_STYLE.ghostAlpha;
  top.addChild(ghost);
  for (const { tile, tick } of stops) {
    const { x, y } = gridToWorld(tile);
    container.addChild(tileRing(tile, color, PLAN_STYLE.ringFillAlpha));
    top.addChild(slotBadge(String(tick), x + TILE_WIDTH * 0.42, y, color));
  }
  return { ground: container, top };
}

const EFFECT_PATH_COLOR = 0x2ec4b6;

const COVER_AMBER = 0xffb347;

const F = HERO_STYLE.figureScale;

/**
 * The path of a queued Pull or Charge (docs/design/role-visuals/380/pull.png and charge.png): every tile teal with a
 * chevron that points the way it is travelled, and the tag over the Bruiser or the target. Pulls point to the Bruiser.
 */
function effectPathGraphics(path: EffectPath, scale: number): { ground: Container; top: Container } {
  const ground = new Container();
  const top = new Container();
  const diamond = floorOutline();
  for (const { tile, direction } of path.tiles) {
    const { x, y } = gridToWorld(tile);
    const floor = new Graphics().poly(diamond).fill({ color: EFFECT_PATH_COLOR, alpha: 0.22 }).stroke({ width: 1.5 / scale, color: EFFECT_PATH_COLOR, alpha: 0.8 });
    floor.position.set(x, y);
    ground.addChild(floor);
    // The chevron points along the screen direction of the step.
    const next = gridToWorld({ col: tile.col + direction.col, row: tile.row + direction.row });
    const dx = next.x - x;
    const dy = next.y - y;
    const length = Math.hypot(dx, dy) || 1;
    const along = { x: dx / length, y: dy / length };
    const across = { x: -along.y, y: along.x };
    const at = (forward: number, side: number) => ({ x: x + along.x * forward + across.x * side, y: y + along.y * forward + across.y * side });
    const chevron = new Graphics();
    const [a, b, c] = [at(-5 * F, 5.5 * F), at(3 * F, 0), at(-5 * F, -5.5 * F)];
    chevron.moveTo(a.x, a.y).lineTo(b.x, b.y).lineTo(c.x, c.y).stroke({ width: 2.5 / scale, color: EFFECT_PATH_COLOR, cap: "round", join: "round" });
    ground.addChild(chevron);
  }
  const { x, y } = gridToWorld(path.tagTile);
  const tag = new Text({ text: path.tag, style: { fontFamily: "IBM Plex Mono", fontSize: 9 * F, fontWeight: "700", fill: EFFECT_PATH_COLOR, stroke: { color: 0x0b1016, width: 3 } } });
  tag.anchor.set(0.5, 1);
  tag.position.set(x, y - TILE_HEIGHT * 1.9);
  top.addChild(tag);
  return { ground, top };
}

/** The red cross on the destination of a Move that will fail through another Hero of the Squad. */
function collisionCross(tile: GridPosition): Graphics {
  const { x, y } = chestOf(tile);
  const size = 12;
  return new Graphics()
    .moveTo(x - size, y - size)
    .lineTo(x + size, y + size)
    .moveTo(x + size, y - size)
    .lineTo(x - size, y + size)
    .stroke({ width: 6, color: COLLISION_COLOR, cap: "round" });
}

const RING_GAP = 0.12;

/** A badge scaled about its own centre: the planning camera is zoomed out, so the ring's numbers must stay readable. */
function enlarged(badge: Container): Container {
  badge.scale.set(1.8);
  return badge;
}

/**
 * The Tick ring under an enemy a plan attacks: four 90° arcs on the floor, Tick 1 at the top and clockwise. An attacked Tick
 * is a thick teal arc (orange when it may be a Crossfire) with its number outside the ring; a free Tick is thin and steel.
 * A chip "+1 ?" above the target says a Crossfire may happen (the Attacks can still miss).
 */
function crossfireRingGraphics(ring: CrossfireRing): { ground: Container; top: Container } {
  const ground = new Container();
  const top = new Container();
  const centre = gridToWorld(ring.position);
  // Under the Hero's feet, not under the middle of the tile.
  const x = centre.x;
  const y = centre.y + footOffset();
  const rx = TILE_WIDTH * 0.62;
  const ry = TILE_HEIGHT * 0.62;
  const at = (theta: number, scale = 1) => ({ x: x + Math.cos(theta) * rx * scale, y: y + Math.sin(theta) * ry * scale });
  const arcs = new Graphics();
  const labels: Container[] = [];
  ring.segments.forEach((segment, index) => {
    const start = -Math.PI / 2 + (index * Math.PI) / 2 + RING_GAP;
    const end = start + Math.PI / 2 - 2 * RING_GAP;
    const active = segment !== RingSegment.Empty;
    const plainColor = active ? PLAN_STYLE.own : PLAN_STYLE.steel;
    const color = segment === RingSegment.Crossfire ? PLAN_STYLE.crossfire : plainColor;
    const first = at(start);
    arcs.moveTo(first.x, first.y);
    for (let step = 1; step <= 8; step++) {
      const point = at(start + ((end - start) * step) / 8);
      arcs.lineTo(point.x, point.y);
    }
    arcs.stroke({ width: active ? 7 : 4, color, alpha: active ? 1 : 0.7, cap: "round" });
    if (!active) return;
    const label = at((start + end) / 2, 1.3);
    labels.push(enlarged(slotBadge(String(index + 1), label.x, label.y, color)));
  });
  ground.addChild(arcs);
  top.addChild(...labels);
  if (ring.segments.includes(RingSegment.Crossfire)) top.addChild(enlarged(slotBadge("+1 ?", x, y - TILE_HEIGHT * 2.1, PLAN_STYLE.crossfire)));
  return { ground, top };
}

type Chest = ReturnType<typeof chestOf>;

/** An ally's plan: the bare line in yellow, no badge, no ring. */
function allyTargetLine(container: Container, line: TargetLine, from: Chest, to: Chest): Container {
  const dashed = line.kind === LineKind.Attack;
  const graphics = new Graphics();
  for (const run of dashed ? dashRuns(from, to, PLAN_STYLE.dash, PLAN_STYLE.dashGap) : [{ from, to }]) graphics.moveTo(run.from.x, run.from.y).lineTo(run.to.x, run.to.y);
  container.addChild(graphics.stroke({ width: PLAN_STYLE.width, color: PLAN_STYLE.ally, cap: "round" }));
  container.alpha = PLAN_STYLE.allyAlpha;
  return container;
}

/** The player's Attack: dashed teal from chest to chest; red and dotted with "!" when the target cannot be reached. */
function plannedAttackLine(container: Container, line: TargetLine, from: Chest, to: Chest): Container {
  const color = line.unreachable ? PLAN_STYLE.danger : PLAN_STYLE.own;
  const graphics = new Graphics();
  const [dash, gap] = line.unreachable ? [PLAN_STYLE.dot, PLAN_STYLE.dotGap] : [PLAN_STYLE.dash, PLAN_STYLE.dashGap];
  for (const run of dashRuns(from, to, dash, gap)) graphics.moveTo(run.from.x, run.from.y).lineTo(run.to.x, run.to.y);
  container.addChild(graphics.stroke({ width: PLAN_STYLE.width, color, cap: "round" }), tileRing(line.to, PLAN_STYLE.danger));
  container.addChild(slotBadge(`${line.tick}${line.unreachable ? "!" : ""}`, (from.x + to.x) / 2, (from.y + to.y) / 2, color));
  return container;
}

/** A target line: the shot drawing for an Attack, an arrow to an allied Hero, a ring on a tile; the Tick sits in the middle. */
function targetLineGraphics(line: TargetLine): Container {
  const container = new Container();
  const from = chestOf(line.from);
  const to = chestOf(line.to);
  if (line.planned && line.faint) return allyTargetLine(container, line, from, to);
  if (line.planned && line.kind === LineKind.Attack) return plannedAttackLine(container, line, from, to);
  const color = line.tone === LineTone.Clear ? SHOT_STYLE.clear : SHOT_STYLE.stopped;
  if (line.kind === LineKind.Attack && line.shot) {
    // An enemy's shot is always red, whatever the segment says.
    const shot = line.own ? line.shot : { ...line.shot, segments: line.shot.segments.map((segment) => ({ ...segment, style: SegmentStyle.Stopped })) };
    container.addChild(shotGraphics(shot));
  } else {
    const graphics = new Graphics().moveTo(from.x, from.y).lineTo(to.x, to.y).stroke({ width: SHOT_STYLE.width, color, cap: "round" });
    container.addChild(graphics);
  }
  if (line.tone === LineTone.Clear || line.kind === LineKind.Tile) {
    const { x, y } = gridToWorld(line.to);
    const ring = new Graphics().poly(floorOutline().map((value, index) => value + (index % 2 === 0 ? x : y))).stroke({ width: 4, color });
    container.addChild(ring);
  }
  container.addChild(slotBadge(String(line.tick), (from.x + to.x) / 2, (from.y + to.y) / 2, color));
  return container;
}

function shotGraphics(drawing: ShotDrawing): Graphics {
  const { segments, cross } = shotInWorld(drawing);
  const graphics = new Graphics();
  if (drawing.coverTile) {
    const { x, y } = gridToWorld(drawing.coverTile);
    graphics.poly(floorOutline().map((value, index) => value + (index % 2 === 0 ? x : y))).stroke({ width: 5, color: SHOT_STYLE.cover });
  }
  segments.forEach((segment) => strokeShotSegment(graphics, segment));
  if (cross) {
    const size = 12;
    graphics.moveTo(cross.x - size, cross.y - size).lineTo(cross.x + size, cross.y + size);
    graphics.moveTo(cross.x + size, cross.y - size).lineTo(cross.x - size, cross.y + size);
    graphics.stroke({ width: 6, color: SHOT_STYLE.stopped, cap: "round" });
  }
  return graphics;
}

const RANGE_COLOR = 0xe5484d;

const RANGE_BLOCKED_COLOR = 0x8a99a8;

const RANGE_ALPHA = 0.27;

/** The tint of the Range area of the card being aimed. */
function drawRange(overlay: Container, created: Container[], rangeArea: readonly { position: GridPosition; blocked: boolean }[]): void {
  const diamond = floorOutline();
  for (const { position, blocked } of rangeArea) {
    addAt(overlay, created, new Graphics().poly(diamond).fill({ color: blocked ? RANGE_BLOCKED_COLOR : RANGE_COLOR, alpha: RANGE_ALPHA }), position);
  }
}

/** The lit tiles, which pulse slowly (issue 208); with reduced motion they stand still. Returns what stops the pulse. */
function drawHighlights(overlay: Container, created: Container[], highlights: readonly GridPosition[]): (() => void) | undefined {
  const diamond = floorOutline();
  const lit: Graphics[] = [];
  for (const tile of highlights) {
    const highlight = new Graphics().poly(diamond).fill({ color: 0x2ec4b6 }).stroke({ width: 4, color: 0x2ec4b6 });
    addAt(overlay, created, highlight, tile);
    lit.push(highlight);
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pulseStart = clock.now();
  const pulse = (now: number) => {
    const alpha = pulseAlpha(now - pulseStart, reducedMotion);
    for (const highlight of lit) highlight.alpha = alpha;
  };
  if (lit.length === 0) return undefined;
  pulse(pulseStart);
  return reducedMotion ? undefined : clock.subscribe(pulse);
}

/** The tile under the finger, drawn larger than the tile so the finger does not hide it. */
function drawPreviewTile(overlay: Container, created: Container[], previewTile: GridPosition | undefined): void {
  if (!previewTile) return;
  const preview = new Graphics().poly(floorOutline()).fill({ color: 0xffffff, alpha: 0.3 }).stroke({ width: 6, color: 0xffffff });
  preview.scale.set(1.15);
  addAt(overlay, created, preview, previewTile);
}

/** The numbers of the planned Moves. */
function drawMarkers(overlay: Container, created: Container[], markers: readonly { position: GridPosition; label: string }[]): void {
  for (const { position, label } of markers) {
    const marker = new Container();
    marker.addChild(new Graphics().circle(0, 0, 16).fill(0xff8a3d).stroke({ width: 2, color: 0x12161c }));
    const text = new Text({ text: label, style: { fill: 0x12161c, fontSize: 20, fontWeight: "700" } });
    text.anchor.set(0.5);
    marker.addChild(text);
    addAt(overlay, created, marker, position);
  }
}

/** The oldest Placed Cover that goes gets a dashed amber outline, the tile of the new one a dashed teal one. */
function drawCoverPlan(overlayTop: Container, created: Container[], coverPlan: typeof NO_COVER_PLAN, strokeScale: number): void {
  for (const [tiles, color, text] of [[coverPlan.oldest, COVER_AMBER, "OLDEST · GOES"], [coverPlan.fresh, COVER_OWN, "NEW COVER HERE"]] as const) {
    for (const tile of tiles) {
      const dashed = dashedTileOutline(tile, color, strokeScale);
      const tag = coverTag(text, color, tile);
      // Above the Cover, so the outline of the oldest piece is not hidden behind its own bars.
      overlayTop.addChild(dashed, tag);
      created.push(dashed, tag);
    }
  }
}

/** A graphic with a part on the ground and a part above the props and Heroes. */
interface TwoLayers {
  ground: Container;
  top: Container;
}

function addTwoLayers({ overlay, overlayTop }: { overlay: Container; overlayTop: Container }, created: Container[], drawn: TwoLayers): void {
  overlay.addChild(drawn.ground);
  overlayTop.addChild(drawn.top);
  created.push(drawn.ground, drawn.top);
}

/** The lines and paths of the plan and of the aim: effect paths, Tick rings, target lines, shots, planned paths and the crosses of collisions. */
function drawPlannedLines(
  layers: { overlay: Container; overlayTop: Container },
  created: Container[],
  lines: Pick<BoardDisplay, "effectPaths" | "targetLines" | "shotLines" | "paths" | "collisionTiles" | "crossfireRings">,
  strokeScale: number,
): void {
  const { overlay } = layers;
  const { effectPaths, crossfireRings } = lines;
  for (const effectPath of effectPaths) addTwoLayers(layers, created, effectPathGraphics(effectPath, strokeScale));
  for (const ring of crossfireRings) addTwoLayers(layers, created, crossfireRingGraphics(ring));
  for (const targetLine of lines.targetLines) {
    const drawn = targetLineGraphics(targetLine);
    overlay.addChild(drawn);
    created.push(drawn);
  }
  for (const shot of lines.shotLines) {
    const line = shotGraphics(shot);
    overlay.addChild(line);
    created.push(line);
  }
  for (const path of lines.paths) addTwoLayers(layers, created, pathGraphics(path, strokeScale));
  for (const tile of lines.collisionTiles) {
    const cross = collisionCross(tile);
    overlay.addChild(cross);
    created.push(cross);
  }
}

/** The marks of planning and aiming on the floor and above the Heroes; drawn again whenever one of them changes. */
export function usePlanningOverlay(
  layers: BoardLayers | undefined,
  p: Pick<BoardDisplay, "coverPlan" | "highlights" | "markers" | "rangeArea" | "shotLines" | "targetLines" | "crossfireRings" | "effectPaths" | "paths" | "collisionTiles">,
  { pressed, strokeScale }: { pressed: GridPosition | undefined; strokeScale: number },
): void {
  const { coverPlan, highlights, markers, rangeArea, shotLines, targetLines, crossfireRings, effectPaths, paths, collisionTiles } = p;
  const overlay = layers?.planning;
  /** Above the props and the Heroes, below the effects: the ghost and the numbers of the planned paths. */
  const overlayTop = layers?.planningTop;
  useEffect(() => {
    if (!overlay || !overlayTop) return;
    const created: Container[] = [];
    drawRange(overlay, created, rangeArea);
    const stopPulse = drawHighlights(overlay, created, highlights);
    drawPreviewTile(overlay, created, pressed);
    drawMarkers(overlay, created, markers);
    drawCoverPlan(overlayTop, created, coverPlan, strokeScale);
    drawPlannedLines({ overlay, overlayTop }, created, { effectPaths, crossfireRings, targetLines, shotLines, paths, collisionTiles }, strokeScale);
    return () => {
      stopPulse?.();
      created.forEach((child) => child.destroy({ children: true }));
    };
  }, [overlay, overlayTop, highlights, markers, pressed, rangeArea, shotLines, targetLines, crossfireRings, effectPaths, coverPlan, paths, collisionTiles, strokeScale]);
}
