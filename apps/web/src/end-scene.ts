import { Container, Assets, Graphics, Sprite, type Texture } from "pixi.js";
import { HeroClass } from "game-core";
import { type EndPose, loadPixelHeroes, PixelHero, pixelHeroSheetUrls, resetPixelHeroes } from "./heroes";
import type { Scene } from "./stage";

// The end screens (Victory, Defeat, Draw) as a scene on the stage (ADR 0026; the reference is docs/design/end-screen, the pictures are made by its
// tools/make-end-art.py): a hall seen from the front with the Prime Zone on the floor and the core over it, the title in the Primefall letters, and the
// Squad's three Heroes in front, the Player Hero in the middle. The hall and the title are pictures; the Heroes play their pose loops (cheer, kneel,
// shrug: atlas clips made from the rigs); sparks, embers and smoke drift over them. The menu rows are HTML over the picture (EndScreen.tsx).
// The picture is drawn on a 320 x 148 grid and shown 3 times as large in the 960 x 444 frame, so one pixel of the hall is 3 design pixels.

export const END_SCENE_NAME = "end";
export type EndOutcome = "victory" | "defeat" | "draw";

const ART = `${import.meta.env.BASE_URL}assets/end/`;
/** Scene grid to design pixels. */
const U = 3;
const CENTRE_X = 160 * U;
const FEET_Y = 134 * U;
const HERO_GAP = 54 * U;
/** The Player Hero stands 3 scene pixels lower than its partners. */
const PLAYER_DROP = 3 * U;
/** The cheer is two hops in 880 ms; the Heroes start it a little apart so they do not hop in step. */
const PHASE_MS = [0, 330, 540] as const;

const POSE: Record<EndOutcome, EndPose> = { victory: "cheer", defeat: "kneel", draw: "shrug" };

const hallUrl = (outcome: EndOutcome): string => `${ART}hall-${outcome}.png`;
const titleUrl = (outcome: EndOutcome): string => `${ART}title-${outcome}.png`;

export interface EndLineup {
  outcome: EndOutcome;
  /** The Heroes of the player's Squad from the left; the Player Hero is the middle one. */
  heroes: readonly [HeroClass, HeroClass, HeroClass];
}

export interface EndScene extends Scene {
  /** Sets what the next `create` shows. */
  show(lineup: EndLineup): void;
}

function picture(url: string): Sprite {
  const texture = Assets.get<Texture>(url);
  texture.source.scaleMode = "nearest";
  return new Sprite(texture);
}

/** A small deterministic sequence: the same run looks the same. */
function hash(index: number): number {
  let value = Math.imul(index + 1, 2654435761) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 2246822519) >>> 0;
  return ((value ^ (value >>> 13)) >>> 0) / 0x100000000;
}

const SPARK_COLOURS = [0xfff4c8, 0xffd070, 0xffb040] as const;

const dot = (g: Graphics, x: number, y: number, colour: number, alpha: number): void => {
  g.rect(Math.round(x / U) * U, Math.round(y / U) * U, U, U).fill({ color: colour, alpha });
};

/** What drifts over the hall: golden sparks rise from the core (Victory), embers fall from its cable and smoke climbs (Defeat), cold motes hang in the air (Draw). */
export function paintDrift(g: Graphics, outcome: EndOutcome, timeMs: number): void {
  g.clear();
  if (outcome === "victory") {
    for (let spark = 0; spark < 28; spark++) {
      const age = (timeMs / 2600 + hash(spark)) % 1;
      const x = CENTRE_X + (hash(spark + 50) - 0.5) * (120 + age * 560);
      dot(g, x, 124 * U - age * 96 * U, SPARK_COLOURS[spark % 3]!, 1 - age);
    }
  } else if (outcome === "defeat") {
    for (let ember = 0; ember < 20; ember++) {
      const age = (timeMs / 3200 + hash(ember)) % 1;
      const x = CENTRE_X + (hash(ember + 50) - 0.5) * 22 * U + Math.sin(age * 6 + ember) * 5 * U;
      dot(g, x, 48 * U + age * 72 * U, ember % 2 === 0 ? 0xff8a2a : 0xffd070, 1 - age * 0.6);
    }
    for (let puff = 0; puff < 7; puff++) {
      const age = (timeMs / 9000 + hash(puff + 100)) % 1;
      const x = 80 * U + hash(puff + 150) * 160 * U + age * 10 * U;
      const y = 112 * U - age * 52 * U;
      const width = (16 + hash(puff + 200) * 22) * U;
      g.rect(x, y, width, 5 * U).fill({ color: 0x3c2832, alpha: 0.2 * (1 - age) });
      g.rect(x + 3 * U, y - 2 * U, width - 6 * U, 3 * U).fill({ color: 0x462e38, alpha: 0.16 * (1 - age) });
    }
  } else {
    for (let mote = 0; mote < 24; mote++) {
      const age = (timeMs / 7000 + hash(mote)) % 1;
      dot(g, 20 * U + hash(mote + 50) * 280 * U + Math.sin(age * 6.28) * 4 * U, 14 * U + hash(mote + 100) * 120 * U - age * 8 * U, mote % 2 === 0 ? 0xc4d4ff : 0x8aa0d4, 0.8 * Math.sin(age * Math.PI));
    }
  }
}

interface Built {
  root: Container;
  drift: Graphics;
  figures: { hero: PixelHero; phaseMs: number }[];
}

function build({ outcome, heroes }: EndLineup): Built {
  const root = new Container();
  const hall = picture(hallUrl(outcome));
  hall.scale.set(U);
  const figures = heroes.map((heroClass, index) => {
    const hero = new PixelHero(heroClass, false, 1, index === 2 ? "left" : "right", { figureScale: 1, pixelScale: U, marks: false });
    hero.container.position.set(CENTRE_X + (index - 1) * HERO_GAP, FEET_Y + (index === 1 ? PLAYER_DROP : 0));
    return { hero, phaseMs: PHASE_MS[index] ?? 0 };
  });
  const drift = new Graphics();
  root.addChild(hall, ...figures.map((figure) => figure.hero.container), drift, picture(titleUrl(outcome)));
  return { root, drift, figures };
}

function createEndScene(): EndScene {
  let lineup: EndLineup = { outcome: "victory", heroes: [HeroClass.Controller, HeroClass.Bruiser, HeroClass.Assassin] };
  let urls: readonly string[] = [];
  let built: Built | undefined;
  let clock = 0;
  let reduced = false;
  let drawnOnce = false;

  const scene: EndScene = {
    name: END_SCENE_NAME,
    fit: "height",
    get assets() {
      return urls;
    },
    show(next) {
      lineup = next;
    },
    async prepare() {
      await loadPixelHeroes();
      urls = [hallUrl(lineup.outcome), titleUrl(lineup.outcome), ...pixelHeroSheetUrls()];
    },
    create() {
      built = build(lineup);
      clock = 0;
      drawnOnce = false;
      return built.root;
    },
    enter() {
      this.update(0);
    },
    leave() {
      built = undefined;
      resetPixelHeroes();
    },
    update(deltaMs) {
      if (!built) return;
      clock += deltaMs;
      for (const figure of built.figures) figure.hero.showEnd(POSE[lineup.outcome], clock + figure.phaseMs, reduced);
      if (reduced) built.drift.clear();
      else paintDrift(built.drift, lineup.outcome, clock);
      drawnOnce = true;
    },
    ready: () => drawnOnce,
    animating: () => !reduced,
    reducedMotionChanged(next) {
      reduced = next;
    },
  };
  return scene;
}

export const endScene = createEndScene();
