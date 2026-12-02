import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { fakeContext } from "./audio-fake-context";
import type { MusicManifest } from "./audio-manifest";

// The end music: a win or a defeat plays its jingle and cross-fades into the quiet loop; a draw plays the Defeat's loop by itself, fading in. A fake Web Audio context records what starts.

const MUSIC = JSON.parse(readFileSync(path.resolve(__dirname, "../public/assets/audio/music/manifest.json"), "utf8")) as MusicManifest;

describe("the end music", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;
  let requested: string[];

  beforeEach(async () => {
    fake = fakeContext();
    requested = [];
    vi.stubGlobal("AudioContext", class {});
    vi.stubGlobal("fetch", (url: string) => {
      requested.push(String(url));
      return Promise.resolve({ json: () => Promise.resolve(MUSIC), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
    });
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
    await audio.loadMusic("ending");
    const buffers = (audio as unknown as { buffers: Map<string, unknown> }).buffers;
    for (const key of buffers.keys()) buffers.set(key, { key, duration: 26 });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads the Defeat's loop once, though a draw plays it too", () => {
    expect(requested.filter((url) => url.includes("defeat-loop.m4a"))).toHaveLength(1);
  });

  it("starts the jingle and the loop of a defeat", () => {
    audio.startEnding("defeat");
    expect(fake.sources).toHaveLength(2);
  });

  it("starts only the Defeat's loop for a draw, at once and looping", () => {
    audio.startEnding("draw");
    expect(fake.sources).toHaveLength(1);
    const [source] = fake.sources as unknown as { buffer: { key: string }; loop: boolean; startedAt: number }[];
    expect(source!.buffer.key).toBe("music:ending:defeat:loop");
    expect(source!.loop).toBe(true);
    expect(source!.startedAt).toBeCloseTo(10.05, 5);
  });

  it("starts no second end music while one runs", () => {
    audio.startEnding("draw");
    audio.startEnding("defeat");
    expect(fake.sources).toHaveLength(1);
  });
});
