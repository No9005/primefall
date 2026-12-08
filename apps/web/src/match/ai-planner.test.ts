import { type HeroPlan, HeroClass, SquadId } from "game-core";
import { aiStyleFor, planSquad } from "game-core/ai";
import { createLocalSeatMatch } from "game-core/local-host";
import { buildSquadView, createMatch, startRound } from "game-core/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiPlanner, answerPlanRequest, createWorkerPlanner, WORKER_TIMEOUT_MS } from "./ai-planner";

/** The Squad View at the start of a match. */
const startingView = (seed: number, squad: SquadId) => buildSquadView(startRound(createMatch(seed)), squad);
const wait = (heroId: string): HeroPlan => ({ heroId, queue: [], pitched: [] });

describe("AI planner", () => {
  it("the Worker's answer is the plan planSquad gives for the same Squad View and seed", async () => {
    for (const seed of [1, 7, 42, 1234]) {
      const view = startingView(seed, SquadId.Right);
      const style = aiStyleFor(seed, SquadId.Right);
      const response = answerPlanRequest({ id: 3, view, heroIds: undefined, style, seed });
      expect(response.id).toBe(3);
      expect(response.plan).toEqual(planSquad(view, undefined, style, seed));
    }
  });

  it("without Workers the app planner plans on the main thread with the same result", async () => {
    const view = startingView(5, SquadId.Left);
    const style = aiStyleFor(5, SquadId.Left);
    expect(await aiPlanner(view, undefined, style, 5)).toEqual(planSquad(view, undefined, style, 5));
  });

  it("a failing planner makes submitPlan reject and leaves the Round open, so Commit can be tried again", async () => {
    let fail = true;
    const match = createLocalSeatMatch(11, HeroClass.Bruiser, async (view, heroIds, style, seed) => {
      if (fail) throw new Error("The AI Worker failed.");
      return planSquad(view, heroIds, style, seed);
    });
    const plan = wait((await match.getSeatView()).ownHero.id);
    const before = match.snapshot();
    await expect(match.submitPlan(plan)).rejects.toThrow("The AI Worker failed.");
    expect(match.snapshot()).toBe(before);
    fail = false;
    await expect(match.submitPlan(plan)).resolves.toBeDefined();
  });

  it("a second Commit while the AI is still planning does not resolve the Round twice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const match = createLocalSeatMatch(12, HeroClass.Bruiser, async (view, heroIds, style, seed) => {
      await gate;
      return planSquad(view, heroIds, style, seed);
    });
    const plan = wait((await match.getSeatView()).ownHero.id);
    const first = match.submitPlan(plan);
    const second = match.submitPlan(plan);
    release();
    await Promise.allSettled([first, second]);
    expect((await match.getSeatView()).round).toBe(2);
  });

  it("measures the time from Commit to the Resolution on the default planner", async () => {
    const timings: number[] = [];
    for (const seed of [1, 7, 42, 1234]) {
      const match = createLocalSeatMatch(seed, HeroClass.Bruiser);
      const plan = wait((await match.getSeatView()).ownHero.id);
      const start = performance.now();
      await match.submitPlan(plan);
      timings.push(Math.round(performance.now() - start));
    }
    // Measured: 83, 68, 77, 71 ms per Round for seeds 1, 7, 42, 1234 (default planner, main thread).
    expect(timings.every((ms) => ms < 5000)).toBe(true);
  });

  it("a local host that plans through the app planner gives the same Resolution as the default", async () => {
    const direct = createLocalSeatMatch(9, HeroClass.Bruiser);
    const viaPlanner = createLocalSeatMatch(9, HeroClass.Bruiser, aiPlanner);
    const plan = wait((await direct.getSeatView()).ownHero.id);
    const a = await direct.submitPlan(plan);
    const b = await viaPlanner.submitPlan(plan);
    expect(b).toEqual(a);
  });
});

describe("the Worker planner when the Worker fails", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** A Worker whose behaviour a test chooses: it breaks on start, or never answers. */
  const stubWorker = (behaviour: "error" | "silent") => {
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onmessageerror: (() => void) | null = null;
      constructor() {
        if (behaviour === "error") queueMicrotask(() => this.onerror?.());
      }
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
  };

  it("plans on the main thread when the Worker errors, with the plan planSquad gives", async () => {
    stubWorker("error");
    const view = startingView(5, SquadId.Left);
    const style = aiStyleFor(5, SquadId.Left);
    expect(await createWorkerPlanner()(view, undefined, style, 5)).toEqual(planSquad(view, undefined, style, 5));
  });

  it("plans on the main thread when the Worker does not answer, so Commit never waits for ever", async () => {
    stubWorker("silent");
    vi.useFakeTimers();
    const view = startingView(6, SquadId.Left);
    const style = aiStyleFor(6, SquadId.Left);
    const planned = createWorkerPlanner()(view, undefined, style, 6);
    await vi.advanceTimersByTimeAsync(WORKER_TIMEOUT_MS + 1);
    expect(await planned).toEqual(planSquad(view, undefined, style, 6));
  });
});
