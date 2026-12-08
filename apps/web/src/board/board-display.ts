// What the board draws, the input of the Board component, and what its taps report. The planning screen derives the display
// (planning/planning-display.ts); the board only reads it.

import type { GridPosition, HeroClass, RangeTile, RevealedArea, ScrapFieldView } from "game-core";
import type { ClipName } from "../heroes/hero-clips";
import type { PlannedPath } from "./ally-paths";
import type { HeroMarks } from "./shield-marks";
import type { ShotDrawing } from "./shot-lines";
import type { CoverPlan, CrossfireRing, EffectPath, TargetLine } from "./target-lines";
import type { ZoneLook } from "./vision-effects";
import type { EffectCue } from "./weapon-effects";

/** A Hero on the board. */
export interface TokenHero {
  id: string;
  heroClass: HeroClass;
  position: GridPosition;
  exhausted: boolean;
  /** Slowed Heroes show a Slow indicator; only Visible and own Heroes ever carry it. */
  slowed?: boolean;
  /** A Hidden Hero of the player's Squad is drawn translucent. */
  hidden?: boolean;
  /** A Ghost: drawn faded at its last known position and not selectable as a target. */
  ghost?: boolean;
  /** Marked: the enemy Squad sees this Hero; drawn with a marker above the token. */
  marked?: boolean;
}

/** A numbered marker on a tile: the destination of a planned action. */
export interface BoardMarker {
  position: GridPosition;
  label: string;
}

/** What the board draws. */
export interface BoardDisplay {
  /** Cover tiles the Squad has seen destroyed; the board draws them as open floor. */
  destroyedCover: readonly GridPosition[];
  /** Placed Cover the Squad knows of (it stays until destroyed): drawn as Half Cover with a cyan outline. */
  placedCover: readonly GridPosition[];
  /** The tiles of `placedCover` that belong to the player's Squad, oldest first (the rest is the enemy's). */
  ownPlacedCover: readonly GridPosition[];
  /** Planning only: the oldest Placed Cover that goes when the planned placements are made, and the tiles the new ones will stand on. */
  coverPlan: CoverPlan;
  /** Half Cover left by Exhausted Heroes the Squad knows of: a low slab under the downed figure. */
  wreckCover: readonly GridPosition[];
  /** Areas a Scout Drone reveals: tinted yellow. */
  revealedAreas: readonly RevealedArea[];
  /** Scrap Fields the Squad knows: violet tiles with scrap and wire, and the Resolutions left. */
  scrapFields: readonly ScrapFieldView[];
  /** Areas the enemy's Scout Drones scan: a red outline, nothing about what is in them. */
  scannedAreas: readonly Pick<RevealedArea, "center" | "size" | "remaining">[];
  /** Tiles the Squad sees; every other tile is drawn dark. */
  visibleTiles: readonly GridPosition[];
  heroes: readonly TokenHero[];
  enemies: readonly TokenHero[];
  selectedId: string;
  /** The Hero of the human's Seat: its ring is gold. */
  ownHeroId: string;
  /** Heroes (enemies for an Attack, this or allied Heroes for a Utility card) the player may pick as target right now. */
  targetableIds: readonly string[];
  /** Heroes shown as hit (during the playback frame in which they took an Attack). */
  hitIds: readonly string[];
  /** The clip each Hero plays during the playback frame being shown (a Step walks, a Wait waits); Heroes not listed idle. */
  clips: Readonly<Record<string, ClipName>>;
  /** Milliseconds after the start of the frame at which a Hero's clip starts (a target reacts at the impact beat). */
  clipDelays: Readonly<Record<string, number>>;
  /** The tile each walking Hero comes from in the playback frame being shown: its figure glides from there to its tile. */
  walks: Readonly<Record<string, GridPosition>>;
  /**
   * During a Resolution: where the Heroes of the Squad stand at the start and at the end of the Round and what the Squad sees at
   * the end (`visibleTiles` is the start). The fog lifts and closes as the Heroes walk between the two (`fogDuringWalk`); it ends
   * as the Squad View of the next Round.
   */
  sightAfter:
    | {
        visibleTiles: readonly GridPosition[];
        startPositions: Readonly<Record<string, GridPosition>>;
        endPositions: Readonly<Record<string, GridPosition>>;
      }
    | undefined;
  /** The target of each attacker with one aimed target in the playback frame being shown: the attacker turns towards it. */
  aims: Readonly<Record<string, string>>;
  /** The effects of the attacks of the playback frame being shown (flash, projectile, impact, numbers, Marked and Slow). */
  effects: readonly EffectCue[];
  /** Tiles the player may tap right now. */
  highlights: readonly GridPosition[];
  markers: readonly BoardMarker[];
  /** Position of the Hero whose Move (or tile pick) is armed: while set, the camera eases to it and its highlights, inside the free area. */
  moveFrameHero: GridPosition | undefined;
  /** A faint tint over the Prime Zone tiles: teal while the own Squad holds it, amber while contested, steel otherwise. */
  zoneTint: ZoneLook;
  /** The Prime Zone is not active yet: red laser walls stand around it, above the fog. They flicker and drop when it becomes active. */
  primeWalls: boolean;
  /** While a target is picked: the Range of the used card under the acting Hero, red; Walls and Full Cover grey. */
  rangeArea: readonly RangeTile[];
  /** While aiming an Attack: the lines of fire to Visible enemies. A target whose shot cannot hit is not ringed. */
  shotLines: readonly ShotDrawing[];
  /** Planning only: the queued Moves of the player's Hero (teal) and the AI allies (yellow). */
  paths: readonly PlannedPath[];
  /** Who targets whom: queued actions while planning, the actions of the current Tick during the replay. */
  targetLines: readonly TargetLine[];
  /** Planning only: the Tick rings under the enemies the own plans attack. */
  crossfireRings: readonly CrossfireRing[];
  /** Planning only: the tiles a queued Pull or Charge would carry a Hero over, with chevrons and a tag. */
  effectPaths: readonly EffectPath[];
  /** Shield rubies, bubble and planned icons above the Heroes the Squad may see. */
  marks: Readonly<Record<string, HeroMarks>>;
  /** Planning only: the tiles where planned Moves of the Squad collide. */
  collisionTiles: readonly GridPosition[];
}

/** The walks while no Resolution plays: the board drops the facings of the last playback when it sees this one. */
export const NO_WALKS: Readonly<Record<string, GridPosition>> = {};

/** What the board's taps report. */
export interface BoardHandlers {
  select: (heroId: string) => void;
  tapTarget: (heroId: string) => void;
  tapTile: (tile: GridPosition) => void;
  /** Any Hero was tapped (own, ally or enemy), besides what the tap selects or targets. */
  inspect: (heroId: string) => void;
}
