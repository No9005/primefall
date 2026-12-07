import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { buffersOf, fakeContext, sourcesOf, stubAudioFiles } from "./audio-fake-context";

// The end music: a win or a defeat plays its jingle and cross-fades into the quiet loop; a draw plays the Defeat's loop by itself, fading in. A fake Web Audio context records what starts.

describe("the end music", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;
  let requested: string[];
  const endMusic = () => sourcesOf(audio, fake.sources, "music:ending");

  beforeEach(async () => {
    fake = fakeContext();
    requested = stubAudioFiles();
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
    // The match loads the end music ahead.
    await audio.enterScene({ name: "match", heroClasses: [] });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads the Defeat's loop once, though a draw plays it too", () => {
    expect(requested.filter((url) => url.includes("defeat-loop.m4a"))).toHaveLength(1);
  });

  it("starts the jingle and the loop of a defeat", async () => {
    await audio.enterScene({ name: "end", outcome: "defeat" });
    expect(endMusic()).toHaveLength(2);
  });

  it("starts only the Defeat's loop for a draw, at once and looping", async () => {
    await audio.enterScene({ name: "end", outcome: "draw" });
    expect(endMusic()).toHaveLength(1);
    const [source] = endMusic();
    expect(source!.buffer).toBe(buffersOf(audio).get("music:ending:defeat:loop"));
    expect(source!.loop).toBe(true);
    expect(source!.startedAt).toBeCloseTo(10.05, 5);
  });

  it("starts no second end music when the end screen is entered again (React mounts a screen twice in development)", async () => {
    await audio.enterScene({ name: "end", outcome: "draw" });
    await audio.enterScene({ name: "end", outcome: "draw" });
    expect(endMusic()).toHaveLength(1);
  });
});
