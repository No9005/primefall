import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameAudio } from "./audio";
import { buffersOf, fakeContext, MAP_MANIFEST, sourcesOf, stubAudioFiles } from "./audio-fake-context";

// The hum of the player's own Scout Drone runs while the Squad has a Site Survey area out. These tests play it through a fake Web Audio
// context that records the sources it is asked to start and stop.

describe("the hum of the Scout Drone", () => {
  let fake: ReturnType<typeof fakeContext>;
  let audio: GameAudio;
  const drones = () => sourcesOf(audio, fake.sources, `map:${MAP_MANIFEST.ambience.scoutDrone.loop}`);
  const mapSources = () => sourcesOf(audio, fake.sources, "map:");

  beforeEach(() => {
    fake = fakeContext();
    stubAudioFiles();
    audio = new GameAudio(() => fake.context as unknown as AudioContext);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("starts when the Squad has an area out, as a loop, and fades out and stops when the last area is gone", async () => {
    await audio.enterScene({ name: "match", heroClasses: [] });
    expect(drones()).toHaveLength(0);
    audio.setScoutDrones([{ col: 8, row: 8 }]);
    const [drone] = drones();
    expect(drone?.loop).toBe(true);
    expect(drone?.startedAt).toBeDefined();
    // A second area, or the same one again, does not start a second hum.
    audio.setScoutDrones([{ col: 8, row: 8 }, { col: 3, row: 3 }]);
    expect(drones()).toHaveLength(1);
    audio.setScoutDrones([]);
    expect(drone?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
    // A new area later hums again.
    audio.setScoutDrones([{ col: 2, row: 2 }]);
    expect(drones()).toHaveLength(2);
  });

  it("waits for the ambience when the area is there first, and stops with it", async () => {
    audio.setScoutDrones([{ col: 8, row: 8 }]);
    expect(drones()).toHaveLength(0);
    await audio.enterScene({ name: "match", heroClasses: [] });
    const [drone] = drones();
    expect(drone?.startedAt).toBeDefined();
    await audio.enterScene({ name: "end", outcome: "victory" });
    expect(drone?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
  });

  it("hums in the Hero Select from a moment after Tilly is chosen until another Hero is chosen, the choice is taken back or the screen goes", async () => {
    await audio.enterScene({ name: "heroSelect" });
    audio.setSelectDrone(true);
    const [hum] = drones();
    expect(hum?.loop).toBe(true);
    expect(hum?.startedAt).toBeGreaterThan(fake.context.currentTime);
    audio.setSelectDrone(true);
    expect(drones()).toHaveLength(1);
    audio.setSelectDrone(false);
    expect(hum?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
    audio.setSelectDrone(true);
    const [, second] = drones();
    audio.stopAll();
    expect(second?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
    audio.setSelectDrone(true);
    const [, , third] = drones();
    await audio.enterScene({ name: "match", heroClasses: [] });
    expect(third?.stoppedAt).toBeGreaterThan(fake.context.currentTime);
  });

  it("plays a spark of the hangar at the level of the map manifest", async () => {
    await audio.enterScene({ name: "heroSelect" });
    const sparks = () => sourcesOf(audio, fake.sources, `map:${MAP_MANIFEST.ambience.hangar.spark!.play[0]}`);
    const before = fake.sources.length;
    audio.playHangarSound("spark");
    expect(sparks()[0]?.startedAt).toBeDefined();
    audio.playHangarSound("flicker");
    expect(fake.sources).toHaveLength(before + 2);
  });

  it("leaves out the loops the Hero Select does not want in the ambience (the hangar has no plasma core)", async () => {
    await audio.enterScene({ name: "heroSelect" });
    const played = mapSources().map((source) => source.buffer);
    expect(played).toContain(buffersOf(audio).get("map:loop.bed"));
    expect(played).not.toContain(buffersOf(audio).get("map:loop.core"));
    expect(mapSources().filter((source) => source.loop)).toHaveLength(1);
  });

  it("leaves out the quiet sounds the Hero Select does not want as well (the hangar has its own sparks)", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5); // the third of the quiet sounds is the spark; every gap is the middle of its range
    const firstQuietSound = async (scene: "match" | "heroSelect") => {
      const from = fake.sources.length;
      (audio as unknown as { lastPick: Map<string, string> }).lastPick.clear(); // the same sound is not picked twice in a row, also not across two starts
      await audio.enterScene(scene === "match" ? { name: "match", heroClasses: [] } : { name: "heroSelect" });
      vi.advanceTimersByTime(25_000);
      await audio.enterScene({ name: "title" });
      return sourcesOf(audio, fake.sources.slice(from), "map:").find((source) => !source.loop)?.buffer;
    };
    try {
      const inTheMatch = await firstQuietSound("match");
      const spark = buffersOf(audio).get("map:sfx.spark");
      expect(inTheMatch).toBe(spark);
      expect(await firstQuietSound("heroSelect")).not.toBe(spark);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});
