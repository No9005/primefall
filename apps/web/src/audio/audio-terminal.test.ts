import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { buffersOf, fakeContext, MAP_MANIFEST, MUSIC, sourcesOf, stubAudioFiles } from "./audio-fake-context";
import type { TerminalSound } from "./audio-manifest";

// The sounds of the Contract Terminal: every sound of the manifest has its file, the one file of the rise plays faster for the sink, the tube hums while it is lit,
// and the main-menu theme goes through an old speaker.

const TERMINAL_SOUNDS: TerminalSound[] = [
  "terminalIncoming",
  "terminalPing",
  "terminalRise",
  "terminalPowerOn",
  "terminalLoad",
  "terminalRoll",
  "terminalKey",
  "terminalClick",
  "terminalBell",
  "terminalDenied",
  "terminalPowerOff",
  "terminalSink",
];
const audioFolder = path.resolve(__dirname, "../../public/assets/audio/map");

describe("the sounds of the Contract Terminal", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;

  beforeEach(async () => {
    fake = fakeContext();
    stubAudioFiles();
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
    await audio.enterScene({ name: "title" });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("has an entry in the map manifest for each sound, and each entry plays a file that is there", () => {
    for (const name of TERMINAL_SOUNDS) {
      const entry = MAP_MANIFEST.ui[name];
      expect(entry.play.length, name).toBeGreaterThan(0);
      for (const id of entry.play) expect(existsSync(path.join(audioFolder, MAP_MANIFEST.assets[id]?.file ?? "missing")), `${name}: ${id}`).toBe(true);
    }
    expect(existsSync(path.join(audioFolder, MAP_MANIFEST.assets[MAP_MANIFEST.ambience.terminalHum.loop]?.file ?? "missing"))).toBe(true);
  });

  it("plays a sound at the gain and the speed of its entry: the sink is the slide of the rise, faster", () => {
    expect(MAP_MANIFEST.ui.terminalSink.play).toEqual(MAP_MANIFEST.ui.terminalRise.play);
    audio.playUi("terminalRise");
    audio.playUi("terminalSink");
    const slides = sourcesOf(audio, fake.sources, `map:${MAP_MANIFEST.ui.terminalRise.play[0]}`);
    expect(slides.map((slide) => slide.playbackRate.value)).toEqual([1, MAP_MANIFEST.ui.terminalSink.rate]);
    expect(slides.every((slide) => slide.startedAt !== undefined)).toBe(true);
  });

  it("plays nothing until the sounds of the map are loaded, and never breaks", async () => {
    const early = new GameAudio(() => fake.context as unknown as AudioContext);
    expect(() => early.playUi("terminalKey")).not.toThrow();
    expect(() => early.setTerminalHum(true)).not.toThrow();
    expect(buffersOf(early).size).toBe(0);
  });

  it("hums while the tube is lit: one loop that fades in, and out and stops when the tube goes", () => {
    const { loop, fadeOutS } = MAP_MANIFEST.ambience.terminalHum;
    audio.setTerminalHum(true);
    audio.setTerminalHum(true);
    const hums = sourcesOf(audio, fake.sources, `map:${loop}`);
    expect(hums).toHaveLength(1);
    expect(hums[0]?.loop).toBe(true);
    audio.setTerminalHum(false);
    expect(hums[0]?.stoppedAt).toBeCloseTo(fake.context.currentTime + fadeOutS + 0.05);
    audio.setTerminalHum(true);
    expect(sourcesOf(audio, fake.sources, `map:${loop}`)).toHaveLength(2);
  });

  it("plays the main-menu theme through an old speaker, quiet", () => {
    expect(MUSIC.menu?.oldSpeaker).toBe(true);
    expect(MUSIC.menu?.gain).toBeLessThan(0.3);
    expect(fake.filters).toEqual(expect.arrayContaining(["biquad", "waveshaper"]));
    expect(sourcesOf(audio, fake.sources, "music:menu")).toHaveLength(1);
  });

  it("lets the menu theme sound clean until the terminal runs, and clean again when it is gone", () => {
    const before = fake.ramps.length;
    audio.setTerminalHum(true);
    audio.setTerminalHum(false);
    // Each switch crossfades both paths (the clean one and the old speaker).
    expect(fake.ramps.length).toBeGreaterThanOrEqual(before + 4);
  });
});
