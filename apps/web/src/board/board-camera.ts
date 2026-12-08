// The camera of the board and the gestures on it: the start framing, the framing of an armed Move, zoom and pan, and the picking of
// Heroes and tiles under a tap or a dragged card.
import { findTiles, type GridPosition, NOTSTROM_MAP, TileKind } from "game-core";
import { Container } from "pixi.js";
import { type BoardLayers, boardScene, clock, runFor } from "./board-scene";
import { attachBoardInput, BoardGestures } from "./board-gestures";
import type { BoardDisplay, BoardHandlers, TokenHero } from "./board-display";
import { type MutableRefObject, useEffect, useRef } from "react";
import { beginMoveFraming, type BoardPicker, type Camera, type CameraView, endMoveFraming, fitCamera, frameMoveCamera, frameSquadCamera, gridToWorld, isZoomed, type MoveFraming, pickTileAt, type Point, type Rect, resolveTap, takeOverFraming, viewToWorld, zoomOnPoint } from "./board-layout";
import { lineScale } from "./terrain";
import { useLatest } from "../use-latest";

/** The middle of the Prime Zone tiles (the zone is drawn faintly even in the fog, so using it reveals nothing). */
function zoneCentre(): GridPosition | undefined {
  const tiles = findTiles(NOTSTROM_MAP, TileKind.PrimeZone);
  if (tiles.length === 0) return undefined;
  return { col: tiles.reduce((sum, t) => sum + t.col, 0) / tiles.length, row: tiles.reduce((sum, t) => sum + t.row, 0) / tiles.length };
}

/** Length of the camera ease when a Move is armed, placed or cancelled. */
const FRAME_MS = 250;

/** The latest props that the gestures and the effects read when they run, so the pixi sprites and handlers need not be rebuilt for them. */
export interface LatestInputs {
  onSelectRef: MutableRefObject<BoardHandlers["select"]>;
  onTargetTapRef: MutableRefObject<BoardHandlers["tapTarget"]>;
  onTileTapRef: MutableRefObject<BoardHandlers["tapTile"]>;
  onInspectRef: MutableRefObject<BoardHandlers["inspect"]>;
  /** One tap handler on the stage picks in isometric space; it reads the latest candidates from here. */
  candidatesRef: MutableRefObject<{ heroes: TokenHero[]; targetableIds: readonly string[]; highlights: readonly GridPosition[] }>;
  ownPositionsRef: MutableRefObject<GridPosition[]>;
  enemyIdsRef: MutableRefObject<Set<string>>;
  selectedIdRef: MutableRefObject<string>;
}

export function useLatestInputs(
  { heroes, enemies, selectedId, targetableIds, highlights }: Pick<BoardDisplay, "heroes" | "enemies" | "selectedId" | "targetableIds" | "highlights">,
  on: BoardHandlers,
): LatestInputs {
  return {
    onSelectRef: useLatest(on.select),
    onTargetTapRef: useLatest(on.tapTarget),
    onTileTapRef: useLatest(on.tapTile),
    onInspectRef: useLatest(on.inspect),
    candidatesRef: useLatest({ heroes: [...heroes, ...enemies], targetableIds, highlights }),
    ownPositionsRef: useLatest(heroes.map((hero) => hero.position)),
    enemyIdsRef: useLatest(new Set(enemies.map((hero) => hero.id))),
    selectedIdRef: useLatest(selectedId),
  };
}

/** What the screen asks of the camera: toggle between the whole board and the selected Hero, frame an armed Move, release it. */
export interface CameraControl {
  toggle: () => void;
  frame: (hero: GridPosition) => void;
  release: () => void;
}

/** Arming a Move frames the Hero and its highlights; placing or cancelling it returns to the previous view. */
export function useMoveFraming(cameraControl: MutableRefObject<CameraControl | undefined>, moveFrameHero: GridPosition | undefined): void {
  const frameCol = moveFrameHero?.col;
  const frameRow = moveFrameHero?.row;
  useEffect(() => {
    if (frameCol === undefined || frameRow === undefined) return;
    cameraControl.current?.frame({ col: frameCol, row: frameRow });
    return () => cameraControl.current?.release();
  }, [frameCol, frameRow]);
}

/** What the camera of the board reads from the board: the latest candidates and callbacks (in refs), and where it reports the pressed tile and the stroke scale. */
export type CameraInputs = LatestInputs & {
  freeArea: (view: { width: number; height: number }, picking: boolean) => Rect;
  setPressed: (tile: GridPosition | undefined) => void;
  setStrokeScale: (scale: number) => void;
};

/** The camera of the board: where it is, how it eases, the automatic framing of an armed Move, and the picking in the world it sees. */
class BoardCameraDirector {
  private camera: Camera;
  private stopAnimation: (() => void) | undefined;
  /** The camera of an armed Move; a manual camera change ends the automatic framing for that Move. */
  private framing: MoveFraming | undefined;

  constructor(
    private readonly world: Container,
    private readonly element: HTMLElement,
    private readonly inputs: CameraInputs,
    private readonly cameraRef: { current: Camera | undefined },
  ) {
    this.camera = cameraRef.current ?? this.startFraming();
  }

  /** Pixel art zooms in whole steps. */
  readonly size = (): CameraView => {
    const view = boardScene.view();
    return { width: view.width, height: view.height, pixel: true };
  };

  /** The start framing: the own Squad and the Prime Zone, never an enemy (Fog of War). */
  readonly startFraming = (): Camera => {
    const view = this.size();
    const zone = zoneCentre();
    return zone ? frameSquadCamera(this.inputs.ownPositionsRef.current, zone, view, this.inputs.freeArea(view, false)) : fitCamera(view);
  };

  readonly currentCamera = (): Camera => this.camera;

  readonly setCamera = (next: Camera): void => {
    this.camera = next;
    this.cameraRef.current = next;
    this.world.scale.set(next.scale);
    this.world.position.set(next.x, next.y);
    this.inputs.setStrokeScale(lineScale(next.scale));
    boardScene.touch();
  };

  /** Eases to a camera in FRAME_MS on the scene clock; jumps when the player prefers reduced motion. */
  private animateTo(target: Camera): void {
    this.stopAnimation?.();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return this.setCamera(target);
    const from = this.camera;
    this.stopAnimation = runFor(clock, (elapsed) => {
      const t = Math.min(elapsed / FRAME_MS, 1);
      const eased = 1 - (1 - t) ** 3;
      this.setCamera({
        scale: from.scale + (target.scale - from.scale) * eased,
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
      });
      return t >= 1;
    });
  }

  readonly setCameraByHand = (next: Camera): void => {
    this.stopAnimation?.();
    this.framing = takeOverFraming(this.framing);
    this.setCamera(next);
  };

  /** What the screen asks of the camera: toggle between the whole board and the selected Hero, frame an armed Move, release it. */
  readonly control: CameraControl = {
    toggle: () => {
      const { candidatesRef, selectedIdRef } = this.inputs;
      const hero = candidatesRef.current.heroes.find((h) => h.id === selectedIdRef.current);
      if (isZoomed(this.camera, this.size()) || !hero) this.setCameraByHand(fitCamera(this.size()));
      else this.setCameraByHand(zoomOnPoint(gridToWorld(hero.position), this.size()));
    },
    frame: (hero: GridPosition) => {
      this.framing ??= beginMoveFraming(this.camera);
      if (this.framing.automatic) this.animateTo(frameMoveCamera(hero, this.inputs.candidatesRef.current.highlights, this.size(), this.inputs.freeArea(this.size(), true)));
    },
    release: () => {
      if (this.framing?.automatic) this.animateTo(endMoveFraming(this.framing, this.camera));
      this.framing = undefined;
    },
  };

  /** Where a Hero is on the screen, for the cards that are dropped on a Hero. */
  readonly heroScreenPoint = (heroId: string) => {
    const hero = this.inputs.candidatesRef.current.heroes.find((h) => h.id === heroId);
    if (!hero) return undefined;
    const at = gridToWorld(hero.position);
    const rect = this.element.getBoundingClientRect();
    return { x: rect.left + at.x * this.camera.scale + this.camera.x, y: rect.top + at.y * this.camera.scale + this.camera.y };
  };

  readonly pick = (viewX: number, viewY: number) => {
    const { width, height } = this.size();
    const { x, y } = viewToWorld(viewX, viewY, width, height, undefined, this.camera);
    return { x, y, target: resolveTap(x, y, this.inputs.candidatesRef.current, undefined, this.camera.scale) };
  };

  /** Picks at a point in client pixels: what stands there and which tile it is on. */
  readonly pickClient = ({ x: clientX, y: clientY }: { x: number; y: number }) => {
    const rect = this.element.getBoundingClientRect();
    const { x, y, target } = this.pick(clientX - rect.left, clientY - rect.top);
    return { target, ground: pickTileAt(x, y, undefined) };
  };

  /** The gestures on the transparent element over the canvas: camera moves, presses and taps. */
  gestures(): BoardGestures {
    const { setPressed, onTileTapRef, onTargetTapRef, onSelectRef, onInspectRef, candidatesRef, enemyIdsRef } = this.inputs;
    return new BoardGestures({
      camera: () => this.camera,
      view: this.size,
      setCameraByHand: this.setCameraByHand,
      press: (point) => {
        if (!point) return setPressed(undefined);
        const { x, y, target } = this.pick(point.x, point.y);
        setPressed(target.kind === "tile" ? target.tile : pickTileAt(x, y, undefined));
      },
      tap: (point) => {
        const { target } = this.pick(point.x, point.y);
        if (target.kind === "tile") onTileTapRef.current(target.tile);
        else if (target.kind === "hero") {
          onInspectRef.current?.(target.id);
          const targetable = candidatesRef.current.targetableIds.includes(target.id);
          if (enemyIdsRef.current.has(target.id) || targetable) onTargetTapRef.current(target.id);
          else onSelectRef.current(target.id);
        }
      },
    });
  }

  stopAnimating(): void {
    this.stopAnimation?.();
  }
}

/** Where the camera hooks into the board: the element that takes the pointer events, the layers, and the refs it fills for the screen. */
export interface CameraHost {
  input: MutableRefObject<HTMLDivElement | null>;
  layers: BoardLayers | undefined;
  cameraControl: MutableRefObject<CameraControl | undefined>;
  pickRef: MutableRefObject<BoardPicker | undefined>;
  heroScreenRef: MutableRefObject<((heroId: string) => Point | undefined) | undefined>;
}

/** The camera of the board and the gestures on it. It lives here, not in the scene: a scene rebuilt after a lost WebGL context gets the camera where the player left it. */
export function useBoardCamera({ input, layers, cameraControl, pickRef, heroScreenRef }: CameraHost, inputs: CameraInputs): void {
  const cameraRef = useRef<Camera | undefined>(undefined);
  useEffect(() => {
    const element = input.current;
    if (!layers || !element) return;
    const director = new BoardCameraDirector(layers.world, element, inputs, cameraRef);
    cameraControl.current = director.control;
    heroScreenRef.current = director.heroScreenPoint;
    pickRef.current = director.pickClient;
    // One transparent element over the canvas takes the pointer events; the gestures turn them into camera moves, presses and taps.
    const detach = attachBoardInput(element, director.gestures());
    // After a resize or rotation the view starts framed on the own Squad again.
    director.setCamera(director.currentCamera());
    const stopWatchingView = boardScene.watchView(() => director.setCameraByHand(director.startFraming()));
    return () => {
      stopWatchingView();
      detach();
      director.stopAnimating();
      cameraControl.current = undefined;
      pickRef.current = undefined;
      heroScreenRef.current = undefined;
    };
  }, [layers]);
}
