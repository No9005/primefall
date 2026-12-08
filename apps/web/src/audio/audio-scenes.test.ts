import { HeroClass } from "game-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { buffersOf, type FakeSource, fakeContext, sourcesOf, stubAudioFiles } from "./audio-fake-context";
import { MAP_MANIFEST_URL, manifestUrl } from "./audio-manifest";
import { SELECTABLE_HEROES } from "../hangar/hero-select";
import { NOTSTROM_INTRO_SOUND } from "../intro/notstrom-intro";

// Each screen enters its scene (`enterScene`); the scene knows what plays, what stops when it is left, and what it loads ahead for the next screen.
// These tests walk the scene changes the screens make through a fake Web Audio context.

describe("the sound of the scenes", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;
  let requested: string[];
  const now = () => fake.context.currentTime;
  const playing = (prefix: string) => sourcesOf(audio, fake.sources, prefix).filter((source) => source.stoppedAt === undefined);
  const stopped = (sources: FakeSource[]) => sources.length > 0 && sources.every((source) => source.stoppedAt !== undefined && source.stoppedAt > now());
  const loaded = (key: string) => buffersOf(audio).has(key);

  beforeEach(() => {
    fake = fakeContext();
    requested = stubAudioFiles();
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("plays the menu theme on the start screen and loads the Notstrom Intro, the Hero Select loop and the sounds of the Heroes and the map ahead", async () => {
    await audio.enterScene({ name: "title" });
    expect(playing("music:menu")).toHaveLength(1);
    expect(loaded("music:notstromIntro")).toBe(true);
    expect(loaded("music:intro")).toBe(true);
    expect(loaded("music:drone")).toBe(false);
    for (const heroClass of SELECTABLE_HEROES) expect(requested).toContain(manifestUrl(heroClass));
    expect(requested).toContain(MAP_MANIFEST_URL);
  });

  it("from the start screen to the Notstrom Intro: the menu theme fades out, the cue starts and the Hero Select loop is scheduled under its end", async () => {
    await audio.enterScene({ name: "title" });
    const menu = playing("music:menu");
    await audio.enterScene({ name: "notstromIntro" });
    expect(stopped(menu)).toBe(true);
    expect(playing("music:notstromIntro")).toHaveLength(1);
    const [loop] = playing("music:intro");
    expect(loop?.startedAt).toBeCloseTo(now() + NOTSTROM_INTRO_SOUND.loopStartsAtSeconds, 5);
  });

  it("from a Notstrom Intro that played to its end to the Hero Select: the cue and the scheduled loop run on, the hangar ambience starts and the match music loads", async () => {
    await audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "notstromIntro" });
    const [cue] = playing("music:notstromIntro");
    await audio.enterScene({ name: "heroSelect" });
    expect(cue?.stoppedAt).toBeUndefined();
    expect(sourcesOf(audio, fake.sources, "music:intro")).toHaveLength(1);
    expect(playing("map:loop.bed")).toHaveLength(1);
    expect(playing("map:loop.core")).toHaveLength(0);
    expect(loaded("music:drone")).toBe(true);
  });

  it("from a skipped Notstrom Intro to the Hero Select: the cue fades out, and the loop starts at once in place of the scheduled one", async () => {
    await audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "notstromIntro" });
    const cue = playing("music:notstromIntro");
    const scheduled = playing("music:intro");
    audio.skipNotstromIntro();
    await audio.enterScene({ name: "heroSelect" });
    expect(stopped(cue)).toBe(true);
    expect(scheduled[0]?.stoppedAt).toBeDefined();
    const [loop] = playing("music:intro");
    expect(loop).not.toBe(scheduled[0]);
    expect(loop?.startedAt).toBeLessThanOrEqual(now());
  });

  it("from the Hero Select to the match: the loop, the hangar ambience and the select drone stop; the map ambience and the music start; the Heroes of the match and the end music load", async () => {
    await audio.enterScene({ name: "heroSelect" });
    audio.setSelectDrone(true);
    const hangar = [...playing("music:intro"), ...playing("map:")];
    await audio.enterScene({ name: "match", heroClasses: [HeroClass.Bruiser, HeroClass.Assassin, HeroClass.Bruiser] });
    expect(stopped(hangar)).toBe(true);
    expect(playing("map:loop.core")).toHaveLength(1);
    expect(playing("music:drone")).toHaveLength(1);
    expect(playing("music:opening")).toHaveLength(1);
    expect(requested.filter((url) => url === manifestUrl(HeroClass.Bruiser))).toHaveLength(1);
    expect(loaded("music:ending:victory:jingle")).toBe(true);
  });

  it("from the match to the end screen: the music and the ambience fade out, the end music of the outcome starts", async () => {
    await audio.enterScene({ name: "match", heroClasses: [] });
    audio.setBarrier(true);
    const match = [...playing("music:"), ...playing("map:")];
    await audio.enterScene({ name: "end", outcome: "victory" });
    expect(stopped(match)).toBe(true);
    expect(playing("music:ending:victory")).toHaveLength(2);
  });

  it("from the end screen back to the start screen: the end music fades out and the menu theme starts", async () => {
    await audio.enterScene({ name: "end", outcome: "defeat" });
    const ending = playing("music:ending");
    await audio.enterScene({ name: "title" });
    expect(stopped(ending)).toBe(true);
    expect(playing("music:menu")).toHaveLength(1);
  });

  it("frees the decoded music a scene neither plays nor loads ahead, and loads it again when a later scene needs it", async () => {
    await audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "heroSelect" });
    expect(loaded("music:menu")).toBe(false);
    expect(loaded("music:intro")).toBe(true);
    await audio.enterScene({ name: "match", heroClasses: [] });
    expect(loaded("music:intro")).toBe(false);
    expect(loaded("music:drone")).toBe(true);
    await audio.enterScene({ name: "end", outcome: "victory" });
    expect(loaded("music:drone")).toBe(false);
    await audio.enterScene({ name: "title" });
    expect(loaded("music:ending:victory:loop")).toBe(false);
    expect(playing("music:menu")).toHaveLength(1);
  });

  it("does not start a sound that loads after its scene was left", async () => {
    const title = audio.enterScene({ name: "title" });
    await audio.enterScene({ name: "notstromIntro" });
    await title;
    expect(sourcesOf(audio, fake.sources, "music:menu")).toHaveLength(0);
    expect(playing("music:notstromIntro")).toHaveLength(1);
  });
});
