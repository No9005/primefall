import { ESLint } from "eslint";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeFit, DESIGN_HEIGHT, DESIGN_WIDTH, MAX_CANVAS_SIDE } from "./stage-fit";
import { createProofScene, createStage, PROOF_SPEED, type AssetSource, type Scene, type StageEnvironment, type StageHost } from "./stage";

function setup(extraScenes: Scene[] = []) {
  const attributes: Record<string, string> = {};
  const state = { now: 0, hidden: false, reduced: false, requests: 0, renders: 0, loads: [] as string[], unloads: [] as string[] };
  let pending: (() => void) | undefined;
  let lost = () => {};
  let restored = () => {};
  const changeListeners: (() => void)[] = [];
  const motionListeners: (() => void)[] = [];
  const host: StageHost = {
    root: { setAttribute: (name, value) => void (attributes[name] = value) },
    show: () => {},
    hide: () => {},
    applyFit: () => {},
    applyFill: () => {},
    render: () => void state.renders++,
    onContextLost: (cb) => void (lost = cb),
    onContextRestored: (cb) => void (restored = cb),
    destroy: () => {},
  };
  const assets: AssetSource = {
    load: async (urls) => void state.loads.push(...urls),
    unload: async (urls) => void state.unloads.push(...urls),
  };
  const environment: StageEnvironment = {
    window: { width: 844, height: 390, devicePixelRatio: 3 },
    isHidden: () => state.hidden,
    reducedMotion: { matches: () => state.reduced, subscribe: (cb) => (motionListeners.push(cb), () => {}) },
    onChange: (cb) => (changeListeners.push(cb), () => {}),
  };
  const clock = {
    request: (cb: () => void) => {
      state.requests++;
      pending = cb;
      return 1;
    },
    cancel: () => void (pending = undefined),
    now: () => state.now,
  };
  const proof = createProofScene();
  const stage = createStage({ host, assets, clock, environment, scenes: [proof, ...extraScenes] });
  return {
    stage, proof, attributes, state,
    hasPendingFrame: () => pending !== undefined,
    runFrame: () => { const cb = pending; pending = undefined; cb?.(); },
    loseContext: () => lost(),
    restoreContext: () => restored(),
    pageChanged: () => changeListeners.forEach((cb) => cb()),
    motionChanged: () => motionListeners.forEach((cb) => cb()),
  };
}

/** A scene that needs two images and takes no time of its own. */
function imageScene(name: string, assets: string[]): Scene {
  const proof = createProofScene();
  return { ...proof, name, assets, create: (env) => proof.create(env) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("stage fit", () => {
  it.each([
    ["phone landscape", 844, 390],
    ["4:3", 1024, 768],
    ["21:9", 2560, 1080],
  ])("puts the frame fully inside a %s window", (_name, width, height) => {
    const fit = computeFit(width, height, 1);
    expect(fit.offsetX).toBeGreaterThanOrEqual(0);
    expect(fit.offsetY).toBeGreaterThanOrEqual(0);
    expect(fit.offsetX + DESIGN_WIDTH * fit.scale).toBeLessThanOrEqual(width + 1e-9);
    expect(fit.offsetY + DESIGN_HEIGHT * fit.scale).toBeLessThanOrEqual(height + 1e-9);
    expect(fit.visible.left * fit.scale).toBeCloseTo(fit.offsetX);
    expect(DESIGN_WIDTH + fit.visible.left + fit.visible.right).toBeCloseTo(width / fit.scale);
    expect(DESIGN_HEIGHT + fit.visible.top + fit.visible.bottom).toBeCloseTo(height / fit.scale);
  });

  it("exposes extra visible area on the sides in a wide window and above and below in a tall one", () => {
    expect(computeFit(2560, 1080, 1).visible.left).toBeGreaterThan(0);
    expect(computeFit(1024, 768, 1).visible.top).toBeGreaterThan(0);
  });

  it("caps the canvas resolution", () => {
    const fit = computeFit(2560, 1440, 3);
    expect(2560 * fit.resolution).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    expect(computeFit(844, 390, 2).resolution).toBe(2);
  });
});

describe("stage scenes", () => {
  it("sets the seam attributes only once the scene is loaded, and clears them on leave", async () => {
    const t = setup();
    const shown = t.stage.showScene("proof");
    expect(t.attributes["data-scene"]).toBe("proof");
    expect(t.attributes["data-scene-ready"]).toBe("false");
    await shown;
    expect(t.attributes["data-scene-ready"]).toBe("true");
    await t.stage.leaveScene();
    expect(t.attributes["data-scene"]).toBe("");
    expect(t.attributes["data-scene-ready"]).toBe("false");
  });

  it("destroys the textures of a scene when it is left", async () => {
    const t = setup();
    await t.stage.showScene("proof");
    expect(t.state.loads).toEqual(["proof.png"]);
    expect(t.state.unloads).toEqual([]);
    await t.stage.showScene("proof");
    expect(t.state.unloads).toEqual(["proof.png"]);
  });

  it("steps the proof scene deterministically", async () => {
    const t = setup();
    await t.stage.showScene("proof");
    t.stage.step(100);
    t.stage.step(50);
    expect(t.proof.x()).toBeCloseTo(150 * PROOF_SPEED);
  });

  it("runs the ticker only while the scene animates and the page is visible", async () => {
    const t = setup();
    await t.stage.showScene("proof");
    expect(t.hasPendingFrame()).toBe(true);
    t.state.hidden = true;
    t.pageChanged();
    expect(t.hasPendingFrame()).toBe(false);
    t.state.hidden = false;
    t.pageChanged();
    expect(t.hasPendingFrame()).toBe(true);
    t.proof.stopped = true;
    t.runFrame();
    expect(t.hasPendingFrame()).toBe(false);
  });

  it.each([
    ["60 Hz with jitter", (frame: number) => frame * (1000 / 60) + (frame % 2 === 0 ? 1.5 : -1.5)],
    ["90 Hz", (frame: number) => frame * (1000 / 90)],
    ["120 Hz", (frame: number) => frame * (1000 / 120)],
    ["144 Hz", (frame: number) => frame * (1000 / 144)],
  ])("draws at most 60 frames a second on a %s display, and moves the scene by the time that passed", async (_name, timeOf) => {
    const t = setup();
    await t.stage.showScene("proof");
    const before = t.state.renders;
    const start = t.proof.x();
    let frame = 1;
    for (; timeOf(frame) <= 1000; frame++) {
      t.state.now = timeOf(frame);
      t.runFrame();
    }
    expect(t.state.renders - before).toBeGreaterThanOrEqual(58);
    expect(t.state.renders - before).toBeLessThanOrEqual(61);
    // The scene stands where the last drawn frame put it: at most one frame interval behind the last callback.
    const moved = (t.proof.x() - start) / PROOF_SPEED;
    expect(moved).toBeLessThanOrEqual(timeOf(frame - 1) + 1e-9);
    expect(moved).toBeGreaterThan(timeOf(frame - 1) - 1000 / 60);
  });

  it("rebuilds the current scene after a context loss", async () => {
    const t = setup();
    await t.stage.showScene("proof");
    t.loseContext();
    expect(t.attributes["data-scene-ready"]).toBe("false");
    t.restoreContext();
    await flush();
    expect(t.attributes["data-scene"]).toBe("proof");
    expect(t.attributes["data-scene-ready"]).toBe("true");
    expect(t.state.loads).toEqual(["proof.png", "proof.png"]);
  });

  it("tells scenes about reduced motion and its changes", async () => {
    const t = setup();
    t.state.reduced = true;
    await t.stage.showScene("proof");
    expect(t.stage.reducedMotion()).toBe(true);
    expect(t.proof.animating()).toBe(false);
    t.state.reduced = false;
    t.motionChanged();
    expect(t.stage.reducedMotion()).toBe(false);
    expect(t.proof.animating()).toBe(true);
  });
});

describe("one PixiJS Application", () => {
  const repoRoot = path.resolve(__dirname, "../../../..");
  async function lint(file: string) {
    const eslint = new ESLint({ cwd: repoRoot, overrideConfig: { languageOptions: { parserOptions: { projectService: false } }, rules: { "@typescript-eslint/no-unsafe-enum-comparison": "off" } } });
    const [result] = await eslint.lintText('import { Application } from "pixi.js";\nexport const app = new Application();\n', { filePath: path.join(repoRoot, file) });
    return result?.messages.map((m) => m.message) ?? [];
  }

  it("forbids new Application() anywhere outside the stage", async () => {
    expect((await lint("apps/web/src/other.ts")).some((m) => m.includes("PixiJS Application"))).toBe(true);
    expect(await lint("apps/web/src/stage/stage.ts")).toEqual([]);
    expect((await lint("apps/web/src/board/Board.tsx")).some((m) => m.includes("PixiJS Application"))).toBe(true);
  });
});

describe("stage preload", () => {
  it("loads a scene ahead and shows it without loading it again", async () => {
    const next = imageScene("next", ["next-a.png", "next-b.png"]);
    const t = setup([next]);
    await t.stage.showScene("proof");
    await t.stage.preload("next");
    expect(t.state.loads).toEqual(["proof.png", "next-a.png", "next-b.png"]);
    await t.stage.showScene("next");
    expect(t.state.loads).toEqual(["proof.png", "next-a.png", "next-b.png"]);
    expect(t.state.unloads).toEqual(["proof.png"]);
    expect(t.attributes["data-scene"]).toBe("next");
  });

  it("shows a scene that is still being preloaded when it is asked for", async () => {
    const next = imageScene("next", ["next-a.png"]);
    const t = setup([next]);
    await t.stage.showScene("proof");
    const loading = t.stage.preload("next");
    await t.stage.showScene("next");
    await loading;
    expect(t.state.loads).toEqual(["proof.png", "next-a.png"]);
    expect(t.attributes["data-scene"]).toBe("next");
  });

  it("lets go of a preloaded scene that is not shown next", async () => {
    const next = imageScene("next", ["next-a.png"]);
    const t = setup([next]);
    await t.stage.showScene("proof");
    await t.stage.preload("next");
    await t.stage.showScene("proof");
    await flush();
    expect(t.state.unloads).toContain("next-a.png");
  });

  it("does nothing for the scene on show and rejects an unknown one", async () => {
    const t = setup();
    await t.stage.showScene("proof");
    const before = t.state.loads.length;
    await t.stage.preload("proof");
    expect(t.state.loads.length).toBe(before);
    await expect(t.stage.preload("nowhere")).rejects.toThrow("Unknown scene");
  });
});
