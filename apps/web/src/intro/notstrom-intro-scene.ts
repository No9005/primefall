import { Container, Graphics, Sprite } from "pixi.js";
import { debugLog } from "../debug-log";
import { notstromIntroVideoUrls } from "./notstrom-intro";
import type { Scene, SceneEnv, VideoClip } from "../stage/stage";
import type { FillView } from "../stage/stage-fit";

// The Notstrom Intro as a scene on the stage (ADR 0026; design: docs/design/notstrom-intro/README.md). The film is a video on a sprite, the one
// film of the app (rule 3), shown whole in the window: as large as fits, dark around it, never cropped or stretched. The film's own end event
// ends the scene, which is the one place where the stage ticker is not the clock. The music stays with the audio clock (`audio.ts`); the effects that follow its pictures take their time from the film (`clock`).

export const NOTSTROM_INTRO_SCENE_NAME = "notstrom-intro";

const BACKDROP = 0x04060f;

export interface NotstromIntroScene extends Scene {
  /** The screen asks for the outcome: `onDone(true)` when the film ran to its end, `onDone(false)` when it was skipped or could not play. `undefined` stops. */
  watch(onDone: ((playedToEnd: boolean) => void) | undefined): void;
  /** Called on every tick while the film plays with how far the film itself is, in ms: the sounds that follow its pictures take their time from here. */
  clock: ((filmMs: number) => void) | undefined;
  /** Ends the film at once (a tap). */
  skip(): void;
}

/** The film as large as fits the view, in its middle. */
function fitFilm(sprite: Sprite, view: FillView): void {
  const { width, height } = sprite.texture;
  if (width <= 1 || height <= 1) return;
  const scale = Math.min(view.width / width, view.height / height);
  sprite.scale.set(scale);
  sprite.position.set((view.width - width * scale) / 2, (view.height - height * scale) / 2);
}

/** The scene's root: the dark backdrop and, when the film loaded, the sprite that shows it. */
function buildFilmRoot(clip: VideoClip | undefined): { root: Container; sprite?: Sprite } {
  const root = new Container();
  root.addChild(new Graphics().rect(-3000, -3000, 9000, 9000).fill(BACKDROP));
  if (!clip) return { root };
  clip.texture.source.scaleMode = "nearest";
  const sprite = new Sprite(clip.texture);
  root.addChild(sprite);
  return { root, sprite };
}

/** Plays the film; a browser that refuses to play it ends the intro (`onRefused`). */
function playFilm(clip: VideoClip | undefined, onRefused: (reason: string) => void): Promise<void> | undefined {
  return clip?.play().catch((error: unknown) => onRefused(`play() refused: ${error instanceof Error ? error.name : String(error)}`));
}

/** @internal Exported for its test. */
export function createNotstromIntroScene(urls: () => string[] = notstromIntroVideoUrls): NotstromIntroScene {
  let clip: VideoClip | undefined;
  let sprite: Sprite | undefined;
  let view: FillView | undefined;
  let outcome: boolean | undefined;
  let onDone: ((playedToEnd: boolean) => void) | undefined;
  let stopListening = () => {};
  let hidden = false;
  let drawn = false;
  let started = false; // whether the film was asked to play: only then can it have reached its end
  /** Where the film goes on after the scene was rebuilt (a lost WebGL context) while the screen is still there. */
  let resumeAt = 0;

  const layout = () => sprite && view && fitFilm(sprite, view);

  function finish(playedToEnd: boolean, reason: string) {
    if (outcome !== undefined) return;
    debugLog(`intro ends (${playedToEnd ? "played to the end" : "not played to the end"}): ${reason}`);
    outcome = playedToEnd;
    clip?.pause();
    onDone?.(playedToEnd);
  }

  const play = () => ((started = true), playFilm(clip, (reason) => finish(false, reason)));

  const scene: NotstromIntroScene = {
    name: NOTSTROM_INTRO_SCENE_NAME,
    fit: "fill",
    assets: [],
    get videos() { return [urls()]; },
    create(env: SceneEnv) {
      clip = env.video(0);
      drawn = false;
      started = false;
      const built = buildFilmRoot(clip);
      sprite = built.sprite;
      layout();
      return built.root;
    },
    enter() {
      // The film could not be loaded: the intro is over, as if it was skipped.
      if (!clip) return finish(false, "the film did not load");
      stopListening = clip.listen({ ended: () => finish(true, "the film ended"), failed: () => finish(false, "the video reported an error") });
      debugLog(`intro scene enters: film at ${clip.currentTime.toFixed(2)} s`);
      if (outcome === undefined) {
        // Always from a known place: a film that was loaded ahead may have run on (or ended) while the start screen was shown.
        clip.currentTime = resumeAt;
        if (!hidden) play();
      }
      scene.update(0);
    },
    leave() {
      // Left while the screen still waits for the film (context loss): the rebuilt scene goes on from here.
      resumeAt = outcome === undefined && onDone && clip ? clip.currentTime : 0;
      stopListening();
      stopListening = () => {};
      clip = undefined;
      sprite = undefined;
      drawn = false;
      started = false;
    },
    clock: undefined,
    update() {
      drawn = clip?.hasFrame() ?? false;
      if (clip && started && outcome === undefined && clip.reachedEnd()) return finish(true, "the film reached its end (no ended event came)");
      if (clip && drawn && outcome === undefined) scene.clock?.(clip.currentTime * 1000);
    },
    ready: () => drawn,
    animating: () => clip !== undefined && outcome === undefined && !hidden,
    viewChanged(next) {
      view = next;
      layout();
    },
    hiddenChanged(value) {
      hidden = value;
      if (!clip || outcome !== undefined) return;
      if (hidden) clip.pause();
      else play();
    },
    watch(next) {
      onDone = next;
      if (next && outcome !== undefined) return next(outcome);
      if (!next) [outcome, resumeAt] = [undefined, 0];
    },
    skip: () => finish(false, "tap on the screen"),
  };
  return scene;
}

export const notstromIntroScene = createNotstromIntroScene();
