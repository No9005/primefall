import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { buffersOf, fakeContext, MUSIC, sourcesOf, stubAudioFiles } from "./audio-fake-context";

// The sounds that follow the pictures of the Notstrom Intro start from the film's own clock. These tests drive them through a fake Web Audio context.

describe("the sounds that follow the Notstrom Intro film", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;
  const effectSources = () => sourcesOf(audio, fake.sources, "music:notstromIntro:effect");
  const cues = () => fake.sources.filter((source) => source.buffer === buffersOf(audio).get("music:notstromIntro"));

  beforeEach(async () => {
    fake = fakeContext();
    stubAudioFiles();
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
    await audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "notstromIntro" });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("starts each effect once, when the film's clock reaches it, and none before", () => {
    audio.followNotstromIntro(0);
    expect(effectSources()).toHaveLength(0);
    audio.followNotstromIntro(300);
    expect(effectSources()).toHaveLength(1);
    audio.followNotstromIntro(310);
    expect(effectSources()).toHaveLength(1);
    // A film that starts late, or a tick that skips a stretch, still plays what was passed.
    audio.followNotstromIntro(6000);
    expect(effectSources()).toHaveLength(2);
    audio.followNotstromIntro(7000);
    expect(effectSources()).toHaveLength(2);
  });

  it("opens the sound of the intro louder and lets it sink to its level", () => {
    const { gain, settle } = MUSIC.notstromIntro ?? { gain: 1 };
    expect(settle?.startGain).toBeGreaterThan(gain);
    expect(fake.ramps).toContainEqual([gain, fake.context.currentTime + (settle?.seconds ?? 0)]);
  });

  it("plays the sound of the intro again on the next tap on Start once it has played out", async () => {
    expect(cues()).toHaveLength(1);
    // Still playing: entering the scene again (React mounts a screen twice in development) does nothing.
    await audio.enterScene({ name: "notstromIntro" });
    expect(cues()).toHaveLength(1);
    // It played to its end (the intro was not skipped), the player came back to the start screen and taps Start again.
    cues()[0]?.onended?.();
    await audio.enterScene({ name: "heroSelect" });
    await audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "notstromIntro" });
    expect(cues()).toHaveLength(2);
    audio.followNotstromIntro(300);
    expect(effectSources()).toHaveLength(1);
  });

  it("fades the running effects out with the sound when the film is skipped, and plays no more", () => {
    audio.followNotstromIntro(300);
    const [ship] = effectSources();
    audio.skipNotstromIntro();
    expect(ship?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
    audio.followNotstromIntro(3000);
    expect(effectSources()).toHaveLength(1);
  });
});

describe("loading the music in groups", () => {
  function loadingAudio(failing: string[] = []) {
    const fake = fakeContext();
    const fetched = stubAudioFiles(failing);
    const audio = new GameAudio(() => fake.context as unknown as AudioContext);
    const buffers = () => [...buffersOf(audio).keys()];
    return { audio, fetched, buffers, fake };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("fetches only the files of the groups a scene asks for, and each file once", async () => {
    const { audio, fetched, buffers } = loadingAudio();
    await audio.enterScene({ name: "title" });
    expect(buffers()).toContain("music:menu");
    expect(buffers()).toContain("music:notstromIntro");
    expect(buffers()).toContain("music:intro");
    expect(buffers()).not.toContain("music:drone");
    await audio.enterScene({ name: "notstromIntro" });
    await audio.enterScene({ name: "heroSelect" });
    expect(fetched.filter((url) => url.includes("menu.m4a"))).toHaveLength(1);
    expect(fetched.filter((url) => url.endsWith(`/${MUSIC.intro?.file}`))).toHaveLength(1);
  });

  it("keeps the other files of a group when one cannot be decoded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { audio, buffers, fake } = loadingAudio(["menu.m4a"]);
    await audio.enterScene({ name: "title" });
    expect(buffers()).not.toContain("music:menu");
    expect(fake.sources).toHaveLength(0);
    await audio.enterScene({ name: "match", heroClasses: [] });
    expect(buffers()).toContain("music:drone");
    vi.restoreAllMocks();
  });
});
