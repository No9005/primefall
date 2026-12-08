import { findTiles, type GridPosition, type HeroClass, NOTSTROM_MAP, TileKind } from "game-core";
import { debugLog } from "../debug-log";
import { SELECTABLE_HEROES } from "../hangar/hero-select";
import { AUDIO_FOLDER, type AudioManifest, assetUrl, type EndingOutcome, type HangarSound, MAP_FOLDER, MAP_MANIFEST_URL, type MapManifest, manifestUrl, MUSIC_MANIFEST_URL, type MusicManifest, musicFileUrl, type NotstromIntroEffect, type UiSound } from "./audio-manifest";
import { distanceGain, MUSIC_DUCK, nextAmbienceGapMs, pickVariant, Priority, SfxLimiter, VoiceDirector } from "./audio-mix";
import { planMoment, type PlanContext, type SoundRequest, type Source } from "./audio-cues";
import { NOTSTROM_INTRO_SOUND } from "../intro/notstrom-intro";
import { type MusicLevel, nextBarTime } from "./music";

// The player of the game sound: it loads the Heroes' sounds, starts the sounds the cues ask for through the rules of the
// mix (`audio-mix.ts`) on two buses (voice and effects). It uses the Web Audio API of the browser,
// no library. There is no mute switch yet; it comes with the menu (issue #446). A browser lets a page make sound only after a tap, so the sound is armed on the first one (`armUnlock`).

/** A voice or effect that is cut by a more important one fades out this slowly (a short fade clicked when many sounds ran at once). */
const CUT_FADE_S = 0.25;
/** The steps are mastered hot and many land at once when a Squad walks: each is 6 dB down. */
const STEP_GAIN = 0.5;
const isStep = (assetId: string) => assetId.startsWith("sfx.step-");

/** A sound that runs on a bus: its source and the gain that fades it (a loop of the music or the ambience, the cue of the Notstrom Intro, a voice). */
interface RunningSound {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/** Starts `buffer` on `bus` at `at` (at once without it), once or as a loop; its gain stays at 1 until the caller shapes it. */
function startSound(context: AudioContext, buffer: AudioBuffer, bus: AudioNode, { loop = false, at }: { loop?: boolean; at?: number } = {}): RunningSound {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  const gain = context.createGain();
  source.connect(gain).connect(bus);
  source.start(at);
  return { source, gain };
}

/** Fades a sound in from silence to `level`, over `seconds` from `at`. */
function fadeIn(sound: RunningSound, level: number, at: number, seconds: number): void {
  sound.gain.gain.setValueAtTime(0, at);
  sound.gain.gain.linearRampToValueAtTime(level, at + seconds);
}

/** The ambience of the map while a match runs. */
interface Ambience {
  /** How loud the ambience is against the match (1): the Hero Select plays it quieter. */
  level: number;
  loops: (RunningSound & { base: number; nearPrimeZone: boolean })[];
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** The music: how loud its bus is, how long a layer takes to fade (a time constant: about three of them make the change), how long it fades out. */
const MUSIC_BUS_GAIN = 1;
/** Gain of every bus together (-6 dB), before the safety limiter. */
const MASTER_HEADROOM = 0.5;
/** Every one-shot fades in and out this fast, so a file that starts or ends mid-wave does not click. */
const DECLICK_IN_S = 0.003;
const DECLICK_OUT_S = 0.012;
const MUSIC_FADE_TIME_CONSTANT_S = 0.4;
/** A change that starts at once: a layer that comes in is quick (about three of these make it, 0.18 s); one that goes out is a little slower (0.45 s), so that drums do not stop in the middle of a hit. */
const MUSIC_NOW_IN_TIME_CONSTANT_S = 0.06;
const MUSIC_NOW_OUT_TIME_CONSTANT_S = 0.15;
const MUSIC_FADE_OUT_S = 1.5;
/**
 * The opening of a match gives way to the layers: it fades out along a cosine over its last two bars; the layers start earlier,
 * over four bars, so the first sounds of the planning are heard under the singer.
 */
const OPENING_FADE_BARS = 2;
const LAYERS_FADE_IN_BARS = 4;
const FADE_STEPS = 24;

/** Ramps a parameter from `from` to `to` along `shape` (0 to 1 in, 0 to 1 out) as short straight pieces, which a later `cancelScheduledValues` can still cut. */
function shapedRamp(param: AudioParam, { from, to, start, seconds }: { from: number; to: number; start: number; seconds: number }, shape: (t: number) => number): void {
  param.setValueAtTime(from, start);
  for (let step = 1; step <= FADE_STEPS; step++) {
    const t = step / FADE_STEPS;
    param.linearRampToValueAtTime(from + (to - from) * shape(t), start + seconds * t);
  }
}

/**
 * An old speaker, for the main-menu theme: mono, narrow (280 Hz to 3 kHz), a boxy bump around 1 kHz and a little rattle from soft clipping. The first node of the
 * chain is returned; its output goes to `destination`.
 */
function oldSpeaker(context: AudioContext, destination: AudioNode): AudioNode {
  const mono = context.createGain();
  mono.channelCount = 1;
  mono.channelCountMode = "explicit";
  mono.channelInterpretation = "speakers";
  const lowCut = context.createBiquadFilter();
  lowCut.type = "highpass";
  lowCut.frequency.value = 280;
  lowCut.Q.value = 0.8;
  const box = context.createBiquadFilter();
  box.type = "peaking";
  box.frequency.value = 1100;
  box.gain.value = 5;
  box.Q.value = 1.1;
  const rattle = context.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((2.2 * i) / 512 - 2.2) * 0.9;
  rattle.curve = curve;
  const highCut = context.createBiquadFilter();
  highCut.type = "lowpass";
  highCut.frequency.value = 3000;
  highCut.Q.value = 0.9;
  mono.connect(lowCut).connect(box).connect(rattle).connect(highCut).connect(destination);
  return mono;
}

/** The main-menu theme comes in slowly (it begins as a quiet choir chord) and leaves while the Notstrom Intro starts. */
const MENU_FADE_IN_S = 3;
const MENU_FADE_OUT_S = 1.5;
/** The menu theme crossfades this long between clean and old speaker. */
const MENU_SPEAKER_FADE_S = 0.4;
const INTRO_FADE_IN_S = 0.5;
/** The intro of the Hero Select fades in softly and out quickly (the opening of the match comes in hard). */
const INTRO_FADE_OUT_S = 0.4;
/** The music plays by default; `?music=off` in the address turns it off (`?music=on` is still accepted and changes nothing). */
const MUSIC_ON = typeof window === "undefined" || new URLSearchParams(window.location.search).get("music") !== "off";

/** The music while a match runs: all layers start together and loop in sync. */
interface Music {
  /** When the layers start (after the opening, minus the bar it fades out over). */
  startedAt: number;
  /** How long the layers take to fade in at the start. */
  fadeInSeconds: number;
  loopSeconds: number;
  layers: Record<string, RunningSound>;
  /** The opening (the bridge) that plays first and fades out under the layers; it has no level of its own. */
  opening: RunningSound | undefined;
}

/** The ambience fades in and out this slowly. */
const AMBIENCE_FADE_S = 2;
/** In the Hero Select the hum of Tilly's drone starts this long after her tap: where her select clip lets the drone go. */
const SELECT_DRONE_DELAY_S = 0.9;
/** The one-shots of the ambience are quieter than the effects of the Heroes. */
const ONE_SHOT_GAIN = 0.6;

/** The middle of the Prime Zone: the core hum is loudest near it. */
const PRIME_ZONE_CENTRE: GridPosition = (() => {
  const tiles = findTiles(NOTSTROM_MAP, TileKind.PrimeZone);
  return { col: Math.round(tiles.reduce((sum, tile) => sum + tile.col, 0) / tiles.length), row: Math.round(tiles.reduce((sum, tile) => sum + tile.row, 0) / tiles.length) };
})();

/**
 * What the player hears on a screen. A screen enters its scene when it opens (`enterScene`); the scene that follows ends it. The tap on Start enters the
 * Notstrom Intro, because its sound starts with the tap, while the start screen still flies away.
 */
export type AudioScene =
  | { name: "title" }
  | { name: "notstromIntro" }
  | { name: "heroSelect" }
  | { name: "match"; heroClasses: readonly HeroClass[] }
  | { name: "end"; outcome: EndingOutcome };

/** A part of the sound of a scene. A part the next scene plays as well runs on into it; every other one stops when the scene is left. */
type ScenePart = "menu" | "notstromIntroCue" | "heroSelectLoop" | "hangarAmbience" | "mapAmbience" | "matchMusic" | "endMusic" | "heroSelectSounds" | "matchSounds";

const SCENE_PARTS: Record<AudioScene["name"], readonly ScenePart[]> = {
  title: ["menu"],
  // The Hero Select loop is scheduled under the end of the cue: a Notstrom Intro that plays to its end lets both run on into the Hero Select.
  notstromIntro: ["notstromIntroCue", "heroSelectLoop"],
  heroSelect: ["notstromIntroCue", "heroSelectLoop", "hangarAmbience", "heroSelectSounds"],
  match: ["mapAmbience", "matchMusic", "matchSounds"],
  end: ["endMusic"],
};

/**
 * The music groups a scene plays or loads ahead for the next screen. Entering a scene frees the decoded music of every other group: decoded, the
 * music takes far more memory than its files (the menu theme alone about 60 MB), and a group that is needed again loads again.
 */
const SCENE_MUSIC: Record<AudioScene["name"], readonly MusicGroup[]> = {
  title: ["menu", "intro"],
  notstromIntro: ["intro"],
  heroSelect: ["intro", "match"],
  match: ["match", "ending"],
  end: ["ending"],
};

/** Two scenes are the same when entering the second changes nothing (React mounts a screen twice in development). */
const sceneKey = (scene: AudioScene): string => (scene.name === "end" ? `end:${scene.outcome}` : scene.name);

/** How loud the ambience of the map is in the hangar against the match (1): the music and the Heroes' sounds come first. A first guess, to be tuned by ear. */
const HANGAR_AMBIENCE_LEVEL = 0.5;
/** The sounds of the map ambience that the hangar leaves out: the hum of the plasma core makes no sense there (it is the hum of the Prime Zone of the map), and the sparks come from its own fuse boxes. */
const HANGAR_WITHOUT = ["loop.core", "sfx.spark"];

/** The groups of the music a scene can wait for (see `loadMusic`). */
const MUSIC_GROUPS = ["menu", "intro", "match", "ending"] as const;
export type MusicGroup = (typeof MUSIC_GROUPS)[number];

/** The files of one group of the music, by the name their buffer has (`music:<name>`). */
function musicFilesOf(manifest: MusicManifest, group: MusicGroup): Record<string, string> {
  const files: Record<string, string> = {};
  if (group === "menu" && manifest.menu) files.menu = manifest.menu.file;
  if (group === "intro") {
    if (manifest.notstromIntro) files.notstromIntro = manifest.notstromIntro.file;
    manifest.notstromIntro?.effects?.forEach((effect, index) => (files[`notstromIntro:effect:${index}`] = effect.file));
    if (manifest.intro) files.intro = manifest.intro.file;
  }
  if (group === "match") {
    Object.assign(files, manifest.layers);
    if (manifest.opening) files.opening = manifest.opening.file;
  }
  if (group === "ending") {
    const { draw, ...played } = manifest.ending ?? {};
    for (const [outcome, track] of Object.entries(played)) {
      files[`ending:${outcome}:jingle`] = track.jingle.file;
      files[`ending:${outcome}:loop`] = track.loop.file;
    }
    // A draw plays the loop of another outcome: it needs a file of its own only when it names another one.
    if (draw && !Object.values(files).includes(draw.loop.file)) files["ending:draw:loop"] = draw.loop.file;
  }
  return files;
}

export class GameAudio {
  /** `createContext` is for tests and for rendering the mix to a file (an `OfflineAudioContext`); the game uses the default. */
  constructor(private readonly createContext: () => AudioContext = () => new AudioContext()) {}

  private context: AudioContext | undefined;
  private voiceBus: GainNode | undefined;
  private sfxBus: GainNode | undefined;
  private readonly manifests = new Map<HeroClass, AudioManifest>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loading = new Map<HeroClass, Promise<void>>();
  private readonly playing = new Map<string, RunningSound>();
  private readonly director = new VoiceDirector();
  private readonly limiter = new SfxLimiter();
  private readonly lastPick = new Map<string, string>();
  private mapManifest: MapManifest | undefined;
  private mapLoading: Promise<void> | undefined;
  private ambience: Ambience | undefined;
  private musicManifest: MusicManifest | undefined;
  private musicLoading: Partial<Record<MusicGroup, Promise<void>>> = {};
  private musicManifestLoading: Promise<MusicManifest> | undefined;
  private music: Music | undefined;
  private musicBus: GainNode | undefined;
  /** The sound of the Notstrom Intro after a tap on Start: it plays once. The Hero Select loop is scheduled under its end (`intro`, from `introAt`). */
  private introAt: number | undefined;
  private notstromIntroCue: RunningSound | undefined;
  /** The effects that follow the film's pictures: how many have started, and the ones that run (to fade out when the film is skipped). */
  private notstromIntroEffects: { next: number; playing: RunningSound[] } | undefined;
  /** The main-menu theme of the start screen: a loop that runs until the player leaves the screen. */
  private menu: RunningSound | undefined;
  /** The clean and the old-speaker path of the menu theme, and whether the old speaker is heard now. */
  private menuPaths: { dry: GainNode; wet: GainNode } | undefined;
  private menuSpeaker = false;
  /** The intro of the Hero Select: a loop that runs until the player leaves the screen. */
  private intro: RunningSound | undefined;
  /** The music of the end screen: a jingle that gives way to a quiet loop. */
  private ending: RunningSound[] | undefined;
  /** The music steps back under the voices and the heavy effects (`MUSIC_DUCK`). */
  private duckNode: GainNode | undefined;
  private duckedUntilS = 0;
  private musicLevel: MusicLevel = 0;
  /** The laser barrier: wanted while the Prime Zone is inactive, heard while the ambience runs. */
  private barrierWanted = false;
  private barrier: RunningSound | undefined;
  /** The middles of the Scout Drone areas the player's Squad has out: the drone hums while there is one. */
  private scoutDroneAreas: readonly GridPosition[] = [];
  private scoutDrone: RunningSound | undefined;
  /** The hum of Tilly's drone in the Hero Select: it runs while she is the chosen Hero. */
  private selectDrone: RunningSound | undefined;
  /** The hum of the tube of the Contract Terminal. */
  private terminalHum: RunningSound | undefined;
  private listener: GridPosition | undefined;
  /** The scene the player is in, and the promise of its start (see `enterScene`). */
  private scene: AudioScene | undefined;
  private sceneStarted: Promise<void> = Promise.resolve();

  /** Arms the sound on the first tap or key press of the page. Returns the function that takes it back. */
  armUnlock(): () => void {
    const unlock = () => {
      void this.ensureContext()?.resume().catch(() => undefined);
    };
    // iOS counts only the end of a touch (and a click, a key) as the tap that may start sound, not its start (`pointerdown`): a context that is resumed
    // there stays suspended, and the music the page started waits for ever.
    const events = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
    for (const name of events) window.addEventListener(name, unlock);
    return () => {
      for (const name of events) window.removeEventListener(name, unlock);
    };
  }

  /**
   * Switches the sound to the scene of a screen: what the scene that is left plays and this one does not fades out (`SCENE_PARTS`), and this one's
   * sound starts once it is loaded, together with what the next screen needs loaded ahead. Entering the scene that runs changes nothing.
   * Resolves when the scene's sound has started and what it loads ahead is loaded; a sound that loads after its scene was left does not start.
   */
  enterScene(scene: AudioScene): Promise<void> {
    const left = this.scene;
    if (left && sceneKey(left) === sceneKey(scene)) return this.sceneStarted;
    const kept = SCENE_PARTS[scene.name];
    for (const part of left ? SCENE_PARTS[left.name] : []) if (!kept.includes(part)) this.stopPart(part);
    this.scene = scene;
    for (const group of MUSIC_GROUPS) if (!SCENE_MUSIC[scene.name].includes(group)) this.releaseMusic(group);
    this.sceneStarted = this.startScene(scene, () => this.scene === scene);
    return this.sceneStarted;
  }

  private stopPart(part: ScenePart): void {
    if (part === "menu") this.stopMenu();
    else if (part === "notstromIntroCue") this.skipNotstromIntro();
    else if (part === "heroSelectLoop") this.stopIntro();
    else if (part === "hangarAmbience" || part === "mapAmbience") this.stopAmbience();
    else if (part === "matchMusic") this.stopMusic();
    else if (part === "endMusic") this.stopEnding();
    else this.stopAll();
  }

  /** Starts the sound of a scene when it has loaded, if the scene still runs (`current`), and loads ahead what the next screen needs. */
  private async startScene(scene: AudioScene, current: () => boolean): Promise<void> {
    switch (scene.name) {
      case "title":
        await this.loadMusic("menu");
        if (current()) this.startMenu();
        // The sound of the Notstrom Intro and the Hero Select loop are small; they load behind the menu theme, and the sounds of the Heroes (3 MB in 160 files) and of the map
        // behind them, so that the first clips of the hangar have theirs: it is on show from the end of the Notstrom Intro, when the player looks at the Heroes.
        await this.loadMusic("intro");
        await Promise.all([this.load(SELECTABLE_HEROES), this.loadMap()]);
        return;
      case "notstromIntro":
        // The Notstrom Intro is 9 s long from the tap on Start, and its sound with it.
        await this.loadMusic("intro");
        if (current()) this.startNotstromIntroCue();
        return;
      case "heroSelect":
        // The Heroes' lines load while the player looks at them; the intro of the music plays, and the ambience of the map (the hangar is part of the hauler) quietly under it.
        // The music of the match loads while the Hero is picked.
        await Promise.all([
          this.load(SELECTABLE_HEROES),
          this.loadMap().then(() => current() && this.startAmbience(HANGAR_AMBIENCE_LEVEL, HANGAR_WITHOUT)),
          this.loadMusic("intro").then(() => {
            if (current()) this.startIntro();
            return this.loadMusic("match");
          }),
        ]);
        return;
      case "match":
        // The sounds of the Heroes of the match load while the player plans; the ambience of the map runs, and the music in layers (its level follows the phase of
        // the Round, `setMusicLevel`). The end music loads behind it.
        await Promise.all([
          this.load(scene.heroClasses),
          this.loadMap().then(() => current() && this.startAmbience()),
          this.loadMusic("match").then(() => {
            if (current()) this.startMusic();
            return this.loadMusic("ending");
          }),
        ]);
        return;
      case "end":
        await this.loadMusic("ending");
        if (current()) this.startEnding(scene.outcome);
    }
  }

  private ensureContext(): AudioContext | undefined {
    if (this.context) return this.context;
    if (typeof AudioContext === "undefined") return undefined;
    const context = this.createContext();
    this.voiceBus = context.createGain();
    this.sfxBus = context.createGain();
    // Everything ends in one limiter: the sum of the music, the voices and the effects must not clip.
    // The files are mastered hot (many reach 0 dBFS), so the buses first make headroom: the limiter then only catches the rare sum of many loud sounds.
    const master = context.createGain();
    master.gain.value = MASTER_HEADROOM;
    const safety = context.createDynamicsCompressor();
    // A soft knee and a gentle ratio: the hard one (knee 0, ratio 20, attack 1 ms) pumped and crackled when many steps summed up.
    safety.threshold.value = -6;
    safety.knee.value = 12;
    safety.ratio.value = 6;
    safety.attack.value = 0.005;
    safety.release.value = 0.3;
    master.connect(safety).connect(context.destination);
    this.voiceBus.connect(master);
    this.sfxBus.connect(master);
    // The music has a bus of its own, with a limiter: the sum of the layers must not clip.
    this.musicBus = context.createGain();
    this.musicBus.gain.value = MUSIC_BUS_GAIN;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    this.duckNode = context.createGain();
    this.musicBus.connect(this.duckNode).connect(limiter).connect(master);
    this.context = context;
    debugLog(`audio context created: ${context.state}`);
    if (typeof context.addEventListener === "function") context.addEventListener("statechange", () => debugLog(`audio context is ${context.state}`));
    return context;
  }

  /** Loads and decodes the sounds of these Hero classes, once. The sounds of a class that is not loaded yet are skipped. */
  private load(heroClasses: readonly HeroClass[]): Promise<void> {
    return Promise.all(heroClasses.map((heroClass) => this.loadClass(heroClass))).then(() => undefined);
  }

  private loadClass(heroClass: HeroClass): Promise<void> {
    const started = this.loading.get(heroClass);
    if (started) return started;
    const loaded = this.fetchClass(heroClass).catch(() => {
      // A missing sound must never break the game; try again at the next load.
      this.loading.delete(heroClass);
    });
    this.loading.set(heroClass, loaded);
    return loaded;
  }

  private async fetchClass(heroClass: HeroClass): Promise<void> {
    const context = this.ensureContext();
    if (!context) return;
    const manifest = (await (await fetch(manifestUrl(heroClass))).json()) as AudioManifest;
    await Promise.all(
      Object.entries(manifest.assets).map(async ([id, asset]) => {
        const data = await (await fetch(assetUrl(AUDIO_FOLDER[heroClass], asset))).arrayBuffer();
        this.buffers.set(`${AUDIO_FOLDER[heroClass]}:${id}`, await context.decodeAudioData(data));
      }),
    );
    this.manifests.set(heroClass, manifest);
    debugLog(`sounds of ${heroClass} loaded`);
  }

  /** Loads the sounds of the map and of the cards, once. */
  private loadMap(): Promise<void> {
    this.mapLoading ??= this.fetchMap().catch(() => {
      // A missing sound must never break the game; try again at the next load.
      this.mapLoading = undefined;
    });
    return this.mapLoading;
  }

  private async fetchMap(): Promise<void> {
    const context = this.ensureContext();
    if (!context) return;
    const manifest = (await (await fetch(MAP_MANIFEST_URL)).json()) as MapManifest;
    await Promise.all(
      Object.entries(manifest.assets).map(async ([id, asset]) => {
        const data = await (await fetch(assetUrl(MAP_FOLDER, asset))).arrayBuffer();
        this.buffers.set(`${MAP_FOLDER}:${id}`, await context.decodeAudioData(data));
      }),
    );
    this.mapManifest = manifest;
  }

  /** Where the player's Hero stands: the core hum of the map follows it. */
  setListener(tile: GridPosition): void {
    this.listener = tile;
    const context = this.context;
    if (!this.ambience || !context) return;
    for (const loop of this.ambience.loops) {
      if (loop.nearPrimeZone) loop.gain.gain.setTargetAtTime(loop.base * distanceGain(tile, PRIME_ZONE_CENTRE), context.currentTime, 0.5);
    }
    if (this.barrier && this.mapManifest) this.barrier.gain.gain.setTargetAtTime(this.mapManifest.ambience.barrier.gain * distanceGain(tile, PRIME_ZONE_CENTRE), context.currentTime, 0.5);
    if (this.scoutDrone && this.mapManifest) this.scoutDrone.gain.gain.setTargetAtTime(this.mapManifest.ambience.scoutDrone.gain * this.scoutDroneDistance(), context.currentTime, 0.5);
  }

  /**
   * The laser barrier around the Prime Zone: it hums while the walls stand (`on`), and the sound of its dissolving plays when
   * it goes while the ambience runs. The hum is louder the nearer the player's Hero is to the Prime Zone.
   */
  setBarrier(on: boolean): void {
    const wasOn = this.barrierWanted;
    this.barrierWanted = on;
    this.applyBarrier(wasOn && !on);
  }

  private applyBarrier(dissolve: boolean): void {
    const context = this.context;
    const manifest = this.mapManifest;
    if (!context || !manifest || !this.ambience || !this.sfxBus) return;
    if (this.barrierWanted && !this.barrier) {
      const buffer = this.buffers.get(`${MAP_FOLDER}:${manifest.ambience.barrier.loop}`);
      if (!buffer) return;
      const level = manifest.ambience.barrier.gain * (this.listener ? distanceGain(this.listener, PRIME_ZONE_CENTRE) : 1);
      this.barrier = startSound(context, buffer, this.sfxBus, { loop: true });
      fadeIn(this.barrier, level, context.currentTime, AMBIENCE_FADE_S / 2);
    } else if (!this.barrierWanted && this.barrier) {
      this.fadeOutBarrier();
      if (dissolve) this.playUi("laserOff");
    }
  }

  private fadeOutBarrier(): void {
    const barrier = this.barrier;
    this.barrier = undefined;
    this.fadeOut(barrier, AMBIENCE_FADE_S / 2);
  }

  /** Fades a running sound out from where it is now, over `seconds`, and stops it then. */
  private fadeOut(sound: RunningSound | undefined, seconds: number): void {
    const context = this.context;
    if (!sound || !context) return;
    const now = context.currentTime;
    sound.gain.gain.cancelScheduledValues(now);
    sound.gain.gain.setValueAtTime(sound.gain.gain.value, now);
    sound.gain.gain.linearRampToValueAtTime(0, now + seconds);
    try {
      sound.source.stop(now + seconds + 0.05);
    } catch {
      // It has ended already.
    }
  }

  /**
   * The hum of the player's own Scout Drone: it runs while the Squad has a Site Survey area out (`centres` are the middles of the areas, none
   * when there is no area) and is quieter the further the player's Hero is from the nearest one. Only the own Squad's areas are passed, so it
   * gives nothing away about the enemy (Fog of War).
   */
  setScoutDrones(centres: readonly GridPosition[]): void {
    this.scoutDroneAreas = centres;
    this.applyScoutDrone();
  }

  /** 1 near the nearest area, less with distance (`distanceGain`); 1 while the player's Hero is not known. */
  private scoutDroneDistance(): number {
    const listener = this.listener;
    if (!listener || this.scoutDroneAreas.length === 0) return 1;
    return Math.max(...this.scoutDroneAreas.map((centre) => distanceGain(listener, centre)));
  }

  /** The hum of the Scout Drone as a loop that fades in from `delayS` on; undefined while its sound is not loaded. */
  private startDroneLoop(level: number, delayS = 0): RunningSound | undefined {
    const context = this.context;
    const manifest = this.mapManifest;
    const buffer = manifest && this.buffers.get(`${MAP_FOLDER}:${manifest.ambience.scoutDrone.loop}`);
    if (!context || !buffer || !this.sfxBus) return undefined;
    const begin = context.currentTime + delayS;
    const drone = startSound(context, buffer, this.sfxBus, { loop: true, at: begin });
    fadeIn(drone, level, begin, AMBIENCE_FADE_S / 2);
    return drone;
  }

  /**
   * The hum of Tilly's Scout Drone in the Hero Select: it starts under her select clip, where she lets the drone go, and runs while she stays
   * the chosen Hero (`on`); another Hero, taking the choice back or leaving the scene fades it out.
   */
  setSelectDrone(on: boolean): void {
    const running = this.selectDrone;
    if (on && !running) {
      this.selectDrone = this.startDroneLoop(this.mapManifest?.ambience.scoutDrone.gain ?? 0, SELECT_DRONE_DELAY_S);
    } else if (!on && running) {
      this.selectDrone = undefined;
      this.fadeOut(running, AMBIENCE_FADE_S / 2);
    }
  }

  private applyScoutDrone(): void {
    const context = this.context;
    const manifest = this.mapManifest;
    if (!context || !manifest || !this.ambience || !this.sfxBus) return;
    const wanted = this.scoutDroneAreas.length > 0;
    if (wanted && !this.scoutDrone) {
      this.scoutDrone = this.startDroneLoop(manifest.ambience.scoutDrone.gain * this.scoutDroneDistance());
    } else if (!wanted && this.scoutDrone) {
      const drone = this.scoutDrone;
      this.scoutDrone = undefined;
      this.fadeOut(drone, AMBIENCE_FADE_S / 2);
    } else if (this.scoutDrone) {
      this.scoutDrone.gain.gain.setTargetAtTime(manifest.ambience.scoutDrone.gain * this.scoutDroneDistance(), context.currentTime, 0.5);
    }
  }

  /** Starts the ambience of the map: the loops fade in, and a quiet sound now and then. Runs until the scene is left. `level` is how loud it is (1 in the match); `without` are sounds of the map ambience (loops and the quiet sounds now and then) that are left out (the hangar has no plasma core, and its own sparks). */
  private startAmbience(level = 1, without: readonly string[] = []): void {
    const context = this.context;
    const manifest = this.mapManifest;
    if (this.ambience || !context || !manifest) return;
    const loops = manifest.ambience.loops.flatMap(({ play, gain: base, nearPrimeZone }) => {
      if (without.includes(play)) return [];
      const buffer = this.buffers.get(`${MAP_FOLDER}:${play}`);
      if (!buffer || !this.sfxBus) return [];
      const loudness = nearPrimeZone && this.listener ? base * level * distanceGain(this.listener, PRIME_ZONE_CENTRE) : base * level;
      const loop = startSound(context, buffer, this.sfxBus, { loop: true });
      fadeIn(loop, loudness, context.currentTime, AMBIENCE_FADE_S);
      return [{ ...loop, base: base * level, nearPrimeZone: nearPrimeZone === true }];
    });
    this.ambience = { level, loops, timer: undefined };
    this.scheduleOneShot({ ...manifest.ambience.oneShots, play: manifest.ambience.oneShots.play.filter((id) => !without.includes(id)) });
    this.applyBarrier(false);
    this.applyScoutDrone();
  }

  private scheduleOneShot(oneShots: MapManifest["ambience"]["oneShots"]): void {
    const [min, max] = oneShots.everyMs;
    const timer = setTimeout(() => {
      if (!this.ambience) return;
      const id = pickVariant(oneShots.play, this.lastPick.get("ambience"), Math.random);
      const context = this.context;
      const buffer = id === undefined ? undefined : this.buffers.get(`${MAP_FOLDER}:${id}`);
      if (id !== undefined && context && buffer && this.sfxBus) {
        this.lastPick.set("ambience", id);
        const decision = this.limiter.request({ assetId: `${MAP_FOLDER}:${id}`, startMs: context.currentTime * 1000, durationMs: buffer.duration * 1000, priority: Priority.Background });
        if (decision.play) this.startBuffer(context, buffer, this.sfxBus, { level: ONE_SHOT_GAIN * (this.ambience?.level ?? 1), panner: context.createStereoPanner?.() });
      }
      this.scheduleOneShot(oneShots);
    }, nextAmbienceGapMs(Math.random, { min, max }));
    if (this.ambience) this.ambience.timer = timer;
  }

  /**
   * Loads one group of the music, once. A screen waits only for what it plays: the start screen for the menu theme (the biggest file), the Notstrom Intro for
   * its sound and the Hero Select loop, a match for its opening and layers, the end screen for its jingles. Other groups can be loaded ahead in the background.
   */
  private loadMusic(group: MusicGroup): Promise<void> {
    this.musicLoading[group] ??= this.fetchMusic(group).catch(() => {
      // A missing sound must never break the game; try again at the next load.
      delete this.musicLoading[group];
    });
    return this.musicLoading[group] as Promise<void>;
  }

  /** Drops the decoded music of a group; a sound that still plays it keeps its buffer until it ends. */
  private releaseMusic(group: MusicGroup): void {
    if (!this.musicManifest) return;
    for (const name of Object.keys(musicFilesOf(this.musicManifest, group))) this.buffers.delete(`music:${name}`);
    delete this.musicLoading[group];
  }

  private async fetchMusic(group: MusicGroup): Promise<void> {
    const context = this.ensureContext();
    if (!context) return;
    this.musicManifestLoading ??= fetch(MUSIC_MANIFEST_URL).then((response) => response.json() as Promise<MusicManifest>);
    try {
      this.musicManifest = await this.musicManifestLoading;
    } catch (error) {
      this.musicManifestLoading = undefined;
      throw error;
    }
    debugLog(`music "${group}" loads`);
    // Each file on its own: one that a browser cannot fetch or decode (Safari on iOS is stricter than Chrome) must not take the whole music with it.
    // Everything that plays checks for its buffer, so a missing one is silent while the rest still plays.
    await Promise.all(
      Object.entries(musicFilesOf(this.musicManifest, group)).map(async ([name, file]) => {
        if (this.buffers.has(`music:${name}`)) return;
        try {
          const data = await (await fetch(musicFileUrl(file))).arrayBuffer();
          this.buffers.set(`music:${name}`, await context.decodeAudioData(data));
        } catch (error) {
          console.warn(`Music file ${file} could not be loaded`, error);
          debugLog(`music file ${file} FAILED: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
    );
    debugLog(`music "${group}" loaded`);
  }

  /** The main-menu theme of the start screen: it loops until the scene is left. It starts when the browser lets the page make sound (the first tap). */
  private startMenu(): void {
    const context = this.context;
    const manifest = this.musicManifest;
    const buffer = this.buffers.get("music:menu");
    if (!MUSIC_ON || this.menu || !context || !manifest?.menu || !buffer || !this.musicBus) return;
    let destination: AudioNode = this.musicBus;
    if (manifest.menu.oldSpeaker) {
      // Two paths side by side: the clean theme and the old speaker. Only one of them is heard at a time (see `setMenuSpeaker`).
      const input = context.createGain();
      const dry = context.createGain();
      const wet = context.createGain();
      input.connect(dry).connect(this.musicBus);
      input.connect(oldSpeaker(context, wet));
      wet.connect(this.musicBus);
      this.menuPaths = { dry, wet };
      this.applyMenuSpeaker(false);
      destination = input;
    }
    this.menu = startSound(context, buffer, destination, { loop: true });
    fadeIn(this.menu, manifest.menu.gain, context.currentTime, MENU_FADE_IN_S);
    debugLog(`menu theme starts (context ${context.state})`);
  }

  /** Crossfades the menu theme between its clean sound and the old speaker; the old speaker belongs to the time the Contract Terminal runs. */
  private applyMenuSpeaker(smooth: boolean): void {
    const context = this.context;
    const paths = this.menuPaths;
    if (!context || !paths) return;
    const now = context.currentTime;
    const seconds = smooth ? MENU_SPEAKER_FADE_S : 0;
    for (const [node, level] of [[paths.dry, this.menuSpeaker ? 0 : 1], [paths.wet, this.menuSpeaker ? 1 : 0]] as const) {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(node.gain.value, now);
      node.gain.linearRampToValueAtTime(level, now + seconds);
    }
  }

  /** Fades the main-menu theme out (leaving the start screen). */
  private stopMenu(): void {
    const menu = this.menu;
    this.menu = undefined;
    this.menuPaths = undefined;
    this.fadeOut(menu, MENU_FADE_OUT_S);
  }

  /** The sound of the Notstrom Intro (8.9 s from the tap on Start): it plays once and fades out by itself over its last 0.4 s. */
  private startNotstromIntroCue(): void {
    const context = this.context;
    const manifest = this.musicManifest;
    const buffer = this.buffers.get("music:notstromIntro");
    if (!MUSIC_ON || this.notstromIntroCue || !context || !manifest?.notstromIntro || !buffer || !this.musicBus) return;
    const cue = startSound(context, buffer, this.musicBus);
    const { source, gain } = cue;
    const { gain: level, settle } = manifest.notstromIntro;
    if (settle) {
      gain.gain.setValueAtTime(settle.startGain, context.currentTime);
      gain.gain.linearRampToValueAtTime(level, context.currentTime + settle.seconds);
    } else gain.gain.value = level;
    debugLog(`intro sound starts (context ${context.state})`);
    this.notstromIntroCue = cue;
    // Once it has played out, the next tap on Start (the player came back to the start screen) must be able to start it again.
    source.onended = () => {
      if (this.notstromIntroCue?.source === source) this.notstromIntroCue = undefined;
    };
    this.notstromIntroEffects = { next: 0, playing: [] };
    this.scheduleLoopUnderNotstromIntro(context, manifest.intro, this.buffers.get("music:intro"));
  }

  /**
   * The sounds that follow the pictures of the Notstrom Intro: the film tells how far it is (`filmMs`, its own clock), and every effect of the manifest whose
   * `atMs` has been reached starts once. The film can start late on a slow device; the sounds then stay with the pictures, which the music does not.
   */
  followNotstromIntro(filmMs: number): void {
    const state = this.notstromIntroEffects;
    const context = this.context;
    const effects = this.musicManifest?.notstromIntro?.effects;
    if (!state || !context || !effects || !this.sfxBus) return;
    while (state.next < effects.length && (effects[state.next] as NotstromIntroEffect).atMs <= filmMs) {
      const index = state.next++;
      const effect = effects[index] as NotstromIntroEffect;
      const buffer = this.buffers.get(`music:notstromIntro:effect:${index}`);
      if (!buffer) continue;
      const sound = startSound(context, buffer, this.sfxBus);
      sound.gain.gain.value = effect.gain;
      debugLog(`intro effect ${index} starts at film ${Math.round(filmMs)} ms`);
      state.playing.push(sound);
    }
  }

  /** The Hero Select loop starts under the end of the sound of the Notstrom Intro, timed on the audio clock (`NOTSTROM_INTRO_SOUND`). */
  private scheduleLoopUnderNotstromIntro(context: AudioContext, track: { gain: number } | undefined, buffer: AudioBuffer | undefined): void {
    if (this.intro || !track || !buffer || !this.musicBus) return;
    const at = context.currentTime + NOTSTROM_INTRO_SOUND.loopStartsAtSeconds;
    this.intro = startSound(context, buffer, this.musicBus, { loop: true, at });
    fadeIn(this.intro, track.gain, at, NOTSTROM_INTRO_SOUND.loopFadeInSeconds);
    this.introAt = at;
  }

  /** Fades the sound of the Notstrom Intro and its effects out: the player skipped the Notstrom Intro (or the scene after it is left while it still sounds). */
  skipNotstromIntro(): void {
    const cue = this.notstromIntroCue;
    const context = this.context;
    const effects = this.notstromIntroEffects;
    this.notstromIntroCue = undefined;
    this.notstromIntroEffects = undefined;
    if (!cue || !context) return;
    for (const effect of effects?.playing ?? []) this.fadeOut(effect, INTRO_FADE_OUT_S);
    // A loop that has not begun yet is cancelled: the Hero Select starts its own.
    if (this.intro && this.introAt !== undefined && context.currentTime < this.introAt) {
      this.intro.source.stop();
      this.intro = undefined;
    }
    this.fadeOut(cue, INTRO_FADE_OUT_S);
  }

  /** The intro of the Hero Select: it loops until the scene is left. The Notstrom Intro starts it early, under its end, with a longer fade. */
  private startIntro(): void {
    const context = this.context;
    const manifest = this.musicManifest;
    const buffer = this.buffers.get("music:intro");
    if (!MUSIC_ON || this.intro || !context || !manifest?.intro || !buffer || !this.musicBus) return;
    this.intro = startSound(context, buffer, this.musicBus, { loop: true });
    fadeIn(this.intro, manifest.intro.gain, context.currentTime, INTRO_FADE_IN_S);
  }

  /** Fades the intro out quickly, so the opening of the match can come in hard. */
  private stopIntro(): void {
    const intro = this.intro;
    this.intro = undefined;
    this.fadeOut(intro, INTRO_FADE_OUT_S);
  }

  /**
   * The music of the end screen: the jingle plays once, and over its last `crossfadeSeconds` a quiet loop takes over and runs
   * until the end screen is left. A draw has no jingle: its loop fades in at once. A voice line ducks it (`MUSIC_DUCK.endingVoice`).
   */
  private startEnding(outcome: EndingOutcome): void {
    if (outcome === "draw") return this.startEndingLoop();
    const context = this.context;
    const track = this.musicManifest?.ending?.[outcome];
    const jingle = this.buffers.get(`music:ending:${outcome}:jingle`);
    const loop = this.buffers.get(`music:ending:${outcome}:loop`);
    if (!MUSIC_ON || this.ending || !context || !track || !jingle || !loop || !this.musicBus) return;
    const start = context.currentTime + 0.05;
    const fadeSeconds = track.crossfadeSeconds;
    const fadeFrom = start + Math.max(0, jingle.duration - fadeSeconds);
    const jingleSound = startSound(context, jingle, this.musicBus, { at: start });
    jingleSound.gain.gain.setValueAtTime(track.jingle.gain, start);
    shapedRamp(jingleSound.gain.gain, { from: track.jingle.gain, to: 0, start: fadeFrom, seconds: fadeSeconds }, (t) => 1 - Math.cos((t * Math.PI) / 2));
    const loopSound = startSound(context, loop, this.musicBus, { loop: true, at: fadeFrom });
    loopSound.gain.gain.setValueAtTime(0, start);
    shapedRamp(loopSound.gain.gain, { from: 0, to: track.loop.gain, start: fadeFrom, seconds: fadeSeconds }, (t) => Math.sin((t * Math.PI) / 2));
    this.ending = [jingleSound, loopSound];
  }

  /** The end music of a draw: the quiet loop (the file the manifest names, usually the Defeat's) fades in by itself and runs until the end screen is left. */
  private startEndingLoop(): void {
    const context = this.context;
    const ending = this.musicManifest?.ending;
    const track = ending?.draw;
    const loop =
      this.buffers.get("music:ending:draw:loop") ?? (["victory", "defeat"] as const).map((outcome) => (ending?.[outcome].loop.file === track?.loop.file ? this.buffers.get(`music:ending:${outcome}:loop`) : undefined)).find(Boolean);
    if (!MUSIC_ON || this.ending || !context || !track || !loop || !this.musicBus) return;
    const start = context.currentTime + 0.05;
    const sound = startSound(context, loop, this.musicBus, { loop: true, at: start });
    sound.gain.gain.setValueAtTime(0, start);
    shapedRamp(sound.gain.gain, { from: 0, to: track.loop.gain, start, seconds: track.fadeInSeconds }, (t) => Math.sin((t * Math.PI) / 2));
    this.ending = [sound];
  }

  /** Fades the end music out (leaving the end screen). */
  private stopEnding(): void {
    const ending = this.ending;
    this.ending = undefined;
    for (const sound of ending ?? []) this.fadeOut(sound, INTRO_FADE_OUT_S);
  }

  /**
   * Starts the music of a match. The opening (a bridge of six bars) plays first, hard from its first beat; its last two bars fade
   * out along a cosine; the layers start four bars before its end, whole bars early so their bar lines stay on the bar lines of the opening. Then the layers loop in
   * sync, at the gains of the level that is wanted now. Without an opening the layers start at once.
   */
  private startMusic(): void {
    const context = this.context;
    const manifest = this.musicManifest;
    if (!MUSIC_ON || this.music || !context || !manifest || !this.musicBus) return;
    const now = context.currentTime + 0.1;
    const barSeconds = (60 / manifest.bpm) * 4;
    const opening = this.startOpening(context, manifest, now, barSeconds);
    const layersFadeInSeconds = barSeconds * LAYERS_FADE_IN_BARS;
    const timing = {
      now,
      startedAt: opening ? opening.layersStart : now,
      fadeInSeconds: opening ? layersFadeInSeconds : MUSIC_FADE_OUT_S,
    };
    const layers = this.startLayers(context, manifest, timing, opening !== undefined);
    if (opening || Object.keys(layers.sounds).length > 0) {
      this.music = { startedAt: timing.startedAt, fadeInSeconds: timing.fadeInSeconds, loopSeconds: layers.loopSeconds, layers: layers.sounds, opening: opening?.sound };
    }
  }

  /** The opening of the match music, if the manifest has one and it is loaded: it plays hard from its first beat and fades out along a cosine. `layersStart` is when the layers come in. */
  private startOpening(context: AudioContext, manifest: MusicManifest, now: number, barSeconds: number): { sound: RunningSound; layersStart: number } | undefined {
    const buffer = manifest.opening ? this.buffers.get("music:opening") : undefined;
    if (!manifest.opening || !buffer || !this.musicBus) return undefined;
    const fadeSeconds = barSeconds * OPENING_FADE_BARS;
    const sound = startSound(context, buffer, this.musicBus, { at: now });
    const fadeFrom = now + Math.max(0, buffer.duration - fadeSeconds);
    sound.gain.gain.setValueAtTime(manifest.opening.gain, now);
    shapedRamp(sound.gain.gain, { from: manifest.opening.gain, to: 0, start: fadeFrom, seconds: fadeSeconds }, (t) => 1 - Math.cos((t * Math.PI) / 2));
    return { sound, layersStart: now + Math.max(0, buffer.duration - barSeconds * LAYERS_FADE_IN_BARS) };
  }

  /** The looping layers, all started on the same bar line at the gains of the level that is wanted now; they fade in under the opening, or from silence without one. */
  private startLayers(
    context: AudioContext,
    manifest: MusicManifest,
    { now, startedAt, fadeInSeconds }: { now: number; startedAt: number; fadeInSeconds: number },
    underOpening: boolean,
  ): { sounds: Record<string, RunningSound>; loopSeconds: number } {
    const sounds: Record<string, RunningSound> = {};
    let loopSeconds = 0;
    for (const layer of Object.keys(manifest.layers)) {
      const buffer = this.buffers.get(`music:${layer}`);
      if (!buffer || !this.musicBus) continue;
      loopSeconds = buffer.duration;
      const sound = startSound(context, buffer, this.musicBus, { loop: true, at: startedAt });
      sound.gain.gain.setValueAtTime(0, now);
      const target = manifest.levels[this.musicLevel]?.gains[layer] ?? 0;
      if (underOpening) shapedRamp(sound.gain.gain, { from: 0, to: target, start: startedAt, seconds: fadeInSeconds }, (t) => t ** 2);
      else fadeIn(sound, target, startedAt, fadeInSeconds);
      sounds[layer] = sound;
    }
    return { sounds, loopSeconds };
  }

  /**
   * The level the game wants. The layers fade to its gains starting on the next bar line, so a change lands on the beat; `now` starts it
   * at once (see `levelChangeAt`).
   * Before the music runs, the level is only remembered.
   */
  setMusicLevel(level: MusicLevel, at: "now" | "bar" = "bar"): void {
    this.musicLevel = level;
    const context = this.context;
    const manifest = this.musicManifest;
    const music = this.music;
    if (!context || !manifest || !music) return;
    const gains = manifest.levels[level]?.gains ?? {};
    if (context.currentTime < music.startedAt + music.fadeInSeconds) {
      // The layers are still fading in under the opening: they fade in to the new level instead.
      for (const [layer, { gain }] of Object.entries(music.layers)) {
        gain.gain.cancelScheduledValues(context.currentTime);
        gain.gain.setValueAtTime(gain.gain.value, context.currentTime);
        gain.gain.linearRampToValueAtTime(gains[layer] ?? 0, music.startedAt + music.fadeInSeconds);
      }
      return;
    }
    const from = at === "now" ? context.currentTime : nextBarTime(context.currentTime, music.startedAt, music.loopSeconds, manifest.bars);
    for (const [layer, { gain }] of Object.entries(music.layers)) {
      const target = gains[layer] ?? 0;
      const quietening = target < gain.gain.value;
      const nowConstant = quietening ? MUSIC_NOW_OUT_TIME_CONSTANT_S : MUSIC_NOW_IN_TIME_CONSTANT_S;
      gain.gain.cancelScheduledValues(context.currentTime);
      gain.gain.setTargetAtTime(target, from, at === "now" ? nowConstant : MUSIC_FADE_TIME_CONSTANT_S);
    }
  }

  /** Fades the music out (the end of the match, leaving the screen). */
  private stopMusic(): void {
    const music = this.music;
    this.music = undefined;
    for (const sound of music ? [...Object.values(music.layers), ...(music.opening ? [music.opening] : [])] : []) this.fadeOut(sound, MUSIC_FADE_OUT_S);
  }

  /** Fades the ambience out (the end of the match, leaving the screen). */
  private stopAmbience(): void {
    const ambience = this.ambience;
    this.ambience = undefined;
    if (!ambience) return;
    clearTimeout(ambience.timer);
    this.fadeOutBarrier();
    const drone = this.scoutDrone;
    this.scoutDrone = undefined;
    this.fadeOut(drone, AMBIENCE_FADE_S / 2);
    for (const loop of ambience.loops) this.fadeOut(loop, AMBIENCE_FADE_S / 2);
  }

  /** A sound of the player's own action or of a moment of the match: a card goes in, a zone is taken, a number counts down. */
  /** A detail of the hangar of the Hero Select that sounds (a spark at a fuse box): at the level the map manifest gives it, never the same variant twice in a row. */
  playHangarSound(sound: HangarSound): void {
    const entry = this.mapManifest?.ambience.hangar[sound];
    const context = this.context;
    if (!entry || !context || context.state === "closed" || !this.sfxBus) return;
    const id = pickVariant(entry.play, this.lastPick.get(`hangar:${sound}`), Math.random);
    const buffer = id === undefined ? undefined : this.buffers.get(`${MAP_FOLDER}:${id}`);
    if (id === undefined || !buffer) return;
    this.lastPick.set(`hangar:${sound}`, id);
    this.startBuffer(context, buffer, this.sfxBus, { level: entry.gain });
  }

  playUi(name: UiSound, delayMs = 0): void {
    const manifest = this.mapManifest;
    const context = this.context;
    if (!manifest || !context || context.state === "closed" || !this.sfxBus) return;
    const id = pickVariant(manifest.ui[name].play, this.lastPick.get(name), Math.random);
    const buffer = id === undefined ? undefined : this.buffers.get(`${MAP_FOLDER}:${id}`);
    if (id === undefined || !buffer) return;
    this.lastPick.set(name, id);
    const { gain, rate } = manifest.ui[name];
    this.startBuffer(context, buffer, this.sfxBus, { delayS: delayMs / 1000, level: gain, rate });
  }

  /**
   * The hum of the tube of the Contract Terminal: it fades in while the tube is lit (`on`) and out when it goes. It is not part of a scene: the terminal asks for it
   * and takes it back when it is gone. Nothing plays while the sounds of the map are not loaded yet.
   */
  setTerminalHum(on: boolean): void {
    // The menu theme sounds like it comes from an old speaker exactly while the terminal runs.
    this.menuSpeaker = on;
    this.applyMenuSpeaker(true);
    const context = this.context;
    const hum = this.mapManifest?.ambience.terminalHum;
    if (!on) {
      const running = this.terminalHum;
      this.terminalHum = undefined;
      this.fadeOut(running, hum?.fadeOutS ?? 0.4);
      return;
    }
    const buffer = hum && this.buffers.get(`${MAP_FOLDER}:${hum.loop}`);
    if (this.terminalHum || !context || !hum || !buffer || !this.sfxBus) return;
    this.terminalHum = startSound(context, buffer, this.sfxBus, { loop: true });
    fadeIn(this.terminalHum, hum.gain, context.currentTime, hum.fadeInS);
  }

  /** The two riffles of the shuffle animation. */
  playShuffle(): void {
    const manifest = this.mapManifest;
    const context = this.context;
    const buffer = manifest && this.buffers.get(`${MAP_FOLDER}:${manifest.ui.shuffle.play[0]}`);
    if (!manifest || !context || !buffer || !this.sfxBus) return;
    for (const atMs of manifest.ui.shuffle.atMs) this.startBuffer(context, buffer, this.sfxBus, { delayS: atMs / 1000 });
  }

  /** A node that fades a one-shot in and out at its edges; `source` is connected to the returned node. */
  private declick(context: AudioContext, source: AudioBufferSourceNode, startS: number, durationS: number): GainNode {
    const envelope = context.createGain();
    const fadeOut = Math.min(DECLICK_OUT_S, durationS / 2);
    envelope.gain.setValueAtTime(0, startS);
    envelope.gain.linearRampToValueAtTime(1, startS + DECLICK_IN_S);
    envelope.gain.setValueAtTime(1, startS + durationS - fadeOut);
    envelope.gain.linearRampToValueAtTime(0, startS + durationS);
    source.connect(envelope);
    return envelope;
  }

  private startBuffer(context: AudioContext, buffer: AudioBuffer, bus: GainNode, { level = 1, delayS = 0, rate = 1, panner }: { level?: number; delayS?: number; rate?: number; panner?: StereoPannerNode } = {}): void {
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (rate !== 1) source.playbackRate.value = rate;
    const gain = context.createGain();
    gain.gain.value = level;
    const startS = context.currentTime + delayS;
    this.declick(context, source, startS, buffer.duration / rate).connect(gain);
    if (panner) {
      panner.pan.value = Math.random() * 1.2 - 0.6;
      gain.connect(panner).connect(bus);
    } else gain.connect(bus);
    source.start(startS);
  }

  /** The context the cue planner needs; `parts` is what only the screen knows. */
  contextFor(parts: Pick<PlanContext, "classOf" | "isOwn" | "isHeard" | "tileOf"> & { immediate?: boolean }): PlanContext {
    return { ...parts, manifestOf: (heroClass) => this.manifests.get(heroClass), random: Math.random, lastPick: this.lastPick };
  }

  /** Plays the sounds of a frame of the Resolution; `listener` is where the player's Hero stands, which sets how loud far sounds are. */
  play(requests: readonly SoundRequest[], listener?: GridPosition): void {
    const context = this.context;
    // A context that is not running yet (the first tap is still arming it) queues the sounds and plays them once it runs.
    if (!context || context.state === "closed") return;
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    const nowMs = context.currentTime * 1000;
    for (const request of requests) this.start(context, request, nowMs, listener);
  }

  private start(context: AudioContext, request: SoundRequest, nowMs: number, listener: GridPosition | undefined): void {
    const buffer = this.buffers.get(`${AUDIO_FOLDER[request.heroClass]}:${request.assetId}`);
    const bus = request.kind === "voice" ? this.voiceBus : this.sfxBus;
    if (!buffer || !bus) return;
    const startMs = nowMs + request.startMs;
    const durationMs = buffer.duration * 1000;
    const decision =
      request.kind === "voice"
        ? this.director.request({ heroId: request.heroId, startMs, durationMs, priority: request.priority })
        : this.limiter.request({ assetId: `${request.heroClass}:${request.assetId}`, startMs, durationMs, priority: request.priority });
    if (!decision.play || decision.id === undefined) return;
    for (const id of decision.cut) this.cut(`${request.kind}${id}`, startMs / 1000);

    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = (listener && request.tile ? distanceGain(listener, request.tile) : 1) * (isStep(request.assetId) ? STEP_GAIN : 1);
    const playAt = Math.max(context.currentTime, startMs / 1000);
    this.declick(context, source, playAt, buffer.duration).connect(gain);
    gain.connect(bus);
    this.duckMusicFor(request, startMs / 1000, durationMs / 1000);
    const key = `${request.kind}${decision.id}`;
    this.playing.set(key, { source, gain });
    source.onended = () => this.playing.delete(key);
    source.start(playAt);
  }

  /** The music steps back while a voice speaks or a heavy effect hits, and comes back slowly. */
  private duckMusicFor(request: SoundRequest, startS: number, durationS: number): void {
    const gain = this.duckNode?.gain;
    if (!gain) return;
    const heavySfx = request.kind === "sfx" && request.priority >= MUSIC_DUCK.minSfxPriority;
    if (request.kind === "sfx" && !heavySfx) return;
    const voiceDuck = this.ending ? MUSIC_DUCK.endingVoice : MUSIC_DUCK.voice;
    const duck = heavySfx ? MUSIC_DUCK.sfx : voiceDuck;
    const from = Math.max(startS, this.context?.currentTime ?? 0);
    const until = from + Math.min(durationS, duck.maxS);
    if (until <= this.duckedUntilS) return;
    if (from < this.duckedUntilS) gain.cancelScheduledValues(this.duckedUntilS);
    else gain.setTargetAtTime(duck.gain, from, MUSIC_DUCK.attackS);
    gain.setTargetAtTime(1, until, "releaseS" in duck ? duck.releaseS : MUSIC_DUCK.releaseS);
    this.duckedUntilS = until;
  }

  /** Fades a voice or effect that a more important one cuts out from `atSeconds` on. */
  private cut(key: string, atSeconds: number): void {
    const sound = this.playing.get(key);
    const context = this.context;
    if (!sound || !context) return;
    const at = Math.max(context.currentTime, atSeconds);
    sound.gain.gain.setValueAtTime(sound.gain.gain.value, at);
    sound.gain.gain.linearRampToValueAtTime(0, at + CUT_FADE_S);
    sound.source.stop(at + CUT_FADE_S + 0.02);
  }

  /** Silences everything that plays or waits to play (a Hero Select tap, the end of the screen). */
  stopAll(): void {
    for (const { source } of this.playing.values()) {
      try {
        source.stop();
      } catch {
        // It had not started or had ended already.
      }
    }
    this.playing.clear();
    this.director.clear();
    this.limiter.clear();
    this.setSelectDrone(false);
  }

  /** A moment of the game that is not a frame of the Resolution: the Hero Select, a Pitch, the end of the match. */
  playMoment(on: "heroSelected" | "hangarClip" | "cardPitched" | "matchEnd", who: Source, won?: boolean | "draw", clip?: string): void {
    const ctx = this.contextFor({ classOf: () => who.heroClass, isOwn: () => true, isHeard: () => true, tileOf: () => who.tile });
    this.play(planMoment(on, who, ctx, won, clip), who.tile);
  }
}

export const gameAudio = new GameAudio();
