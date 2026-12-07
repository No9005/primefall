// Screenshot tool for agents and reviewers: `npm run screenshots -w apps/web`.
// Starts the Vite dev server, plays the standard path in Chromium at 844 x 390 and writes PNGs with stable names
// to apps/web/screenshots/ (git-ignored), so a run before and after a change can be compared name by name.
import { chromium, type Browser, type Locator, type Page } from "@playwright/test";
import { type CardDefinition, CardTarget, coverAt, CoverKind, findTiles, type GridPosition, HERO_DECKS, HeroClass, MatchEndReason, moveDestinations, reachableMoveDestinations, NOTSTROM_MAP, type SeatId, seatId, SquadId, TileKind, Visibility } from "game-core";
import { SNAPSHOT_VERSION } from "game-core/local-host";
import { buildSquadView, createMatch, type MatchState, startRound } from "game-core/server";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { frameMoveCamera, frameSquadCamera, gridToWorld } from "../src/board-layout";
import { freeBoardArea } from "../src/hud-layout";
import { type PlanStep, SCENARIO_NAMES, SCENARIO_SCREENSHOT_NAMES, SCENARIOS, type Scenario, scenarioRounds, scenarioScreenshotNames, type StepUse } from "./scenarios";
import { OUTPUT_DIR, WEB_ROOT } from "./screenshot-output";
import { HERO_SELECT_ONLINE_SHOTS, MOCK_SERVER, playHeroSelectOnline, playTerminal, playTerminalOnline, TERMINAL_ONLINE_SHOTS, TERMINAL_SHOTS } from "./terminal-shots";

/** The standard set, in the order the path plays them. Names are stable on purpose; do not rename without need. */
export const SCREENSHOT_NAMES = [
  "01-planning.png",
  "02-card-armed.png",
  "03-move-queued.png",
  "04-resolution-start.png",
  "05-resolution-mid.png",
  "06-round-2.png",
  "07-card-pressed.png",
  "08-card-pulled.png",
  "09-card-parked.png",
  "10-card-back-in-hand.png",
  "11-faces-affordable.png",
  "12-card-hovered.png",
] as const;

export type ScreenshotName = (typeof SCREENSHOT_NAMES)[number];

export const VIEWPORT = { width: 844, height: 390 };
/** The window of the run: `--viewport 1920x1080` previews a desktop screen; the landscape phone otherwise. */
let viewport = VIEWPORT;
const PORT = 4174;
const URL = `http://127.0.0.1:${PORT}`;
const webRoot = WEB_ROOT;
export { OUTPUT_DIR };

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(URL)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`The dev server did not answer at ${URL}`);
}

/**
 * The Chromium to launch. Playwright's own build when it is installed; otherwise one that is already on the machine:
 * `CHROMIUM_PATH`, or the `chromium` link a sandbox keeps in `PLAYWRIGHT_BROWSERS_PATH` (its build can be a different
 * version than the one this Playwright expects, which works for screenshots). Only when none exists is one downloaded.
 */
export function findChromium(env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): string | undefined {
  const candidates = [chromium.executablePath(), env.CHROMIUM_PATH, env.PLAYWRIGHT_BROWSERS_PATH && path.join(env.PLAYWRIGHT_BROWSERS_PATH, "chromium")];
  return candidates.find((file): file is string => typeof file === "string" && file !== "" && exists(file));
}

function ensureChromium(): string | undefined {
  const found = findChromium();
  if (found) return found;
  execFileSync("npx", ["playwright", "install", "chromium"], { cwd: webRoot, stdio: "inherit" });
  return undefined;
}

/** Taps points over the board until the armed Move card shows up in the queue (the game decides which tiles are legal). */
async function queueMove(page: Page): Promise<void> {
  const box = (await page.locator(".board canvas").boundingBox())!;
  const queue = page.getByRole("region", { name: "Queue" });
  for (const [x, y] of [[0.6, 0.38], [0.5, 0.5], [0.55, 0.45], [0.45, 0.55], [0.65, 0.33]] as const) {
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    if ((await queue.getByRole("button", { name: /^Remove action/ }).count()) > 0) return;
  }
  throw new Error("No tapped tile accepted the Move card");
}

/** On the Hero Select: taps a Hero and Start. */
async function chooseHeroAndStart(page: Page, hero: HeroClass): Promise<void> {
  await page.getByTestId(`hero-${hero}`).click();
  await page.getByRole("button", { name: "DEPLOY" }).click();
}

const END_DESCRIPTION = (title: string) => `The ${title} end screen of a finished match (resumed): the hangar doors closing, meeting with sparks, opening, and the settled picture`;
const END_SHOTS = ["01-doors-closing.png", "02-doors-meet.png", "03-sparks.png", "04-opening.png", "05-settled.png"] as const;
/** The picture of the doors (12 a second) each frame stops at; the last frame has none: the doors run out. */
const END_PICTURES = [[2, END_SHOTS[0]], [5, END_SHOTS[1]], [7, END_SHOTS[2]], [13, END_SHOTS[3]], [undefined, END_SHOTS[4]]] as const;
/** The result a finished match is saved with, per end screen: the winner is the player's Squad (left) for Victory. */
const END_RESULTS = {
  "end-victory": { winner: SquadId.Left, reason: MatchEndReason.Credits },
  "end-defeat": { winner: SquadId.Right, reason: MatchEndReason.Credits },
  "end-draw": { winner: undefined, reason: MatchEndReason.AllHeroesExhausted },
  "end-online": { winner: SquadId.Left, reason: MatchEndReason.Credits },
} as const;

/** Screens that are not a match scenario, played by clicking through the app. Their frames are in the order they are taken. */
/** The progress of the fog wipe (`?fog-freeze=`) each frame of the scenario stops at. */
const FOG_SHOTS = [[0.15, "01-walk.png"], [0.3, "02-fog-comes.png"], [0.45, "03-fog-thick.png"], [0.52, "04-shut.png"], [0.7, "05-clearing.png"], [0.9, "06-map-settling.png"]] as const;

export const SCREEN_SCENARIOS: Record<string, { description: string; shots: readonly string[] }> = {
  title: {
    description: "The title screen: Start highlighted, a fireball falling, its burst, the smallest phone view, a desktop window (the picture fills it, the sides are cut)",
    shots: ["01-classic.png", "02-fireball-falling.png", "03-burst.png", "04-small-phone.png", "05-desktop.png"],
  },
  "notstrom-intro": {
    description: "The Notstrom Intro of the tap on Classic: the title pulled away, the hyperspace, the far Notstrom, the visor, the hull, the airlock, then the Hero Select",
    shots: ["01-title-pulled-away.png", "02-hyperspace.png", "03-notstrom-far.png", "04-visor.png", "05-hull.png", "06-airlock.png", "07-hero-select.png"],
  },
  terminal: {
    description: "The Contract Terminal after Start, with its animations: the banner, the monitor rising, the boot, the menu, a rejected name, CONTRACT ASSIGNED, the tube powering off, the monitor sinking away, the flight to the Notstrom starting, a click that takes the boot to the menu",
    shots: TERMINAL_SHOTS,
  },
  "terminal-online": {
    description: "The Contract Terminal's online screens against a stand-in server: the link failure, the public list, a host's Lobby (a Seat selected, an AI added), a guest's Lobby (before and after signing), a refused link",
    shots: TERMINAL_ONLINE_SHOTS,
  },
  "hero-select-online": {
    description: "The online Hero Select in the hangar against a stand-in server: nothing chosen yet, the own Hero chosen, DEPLOY signed and the wait for the other signature, a pilot leaving",
    shots: HERO_SELECT_ONLINE_SHOTS,
  },
  "end-victory": { description: END_DESCRIPTION("Victory"), shots: END_SHOTS },
  "end-defeat": { description: END_DESCRIPTION("Defeat"), shots: END_SHOTS },
  "end-draw": { description: END_DESCRIPTION("Draw"), shots: END_SHOTS },
  "end-online": { description: END_DESCRIPTION("Victory of an online match (Rematch and Leave rows)"), shots: END_SHOTS },
  "online-markers": {
    description: "The planning screen of an online match (?online=): the committed Commit button (Waiting for players, Commit queued), the connection bar (reconnecting, back online, can't reach the server) and the seat marker row of the Hero panel (own, disconnected ally, Takeover ally, human enemy)",
    shots: ["01-waiting.png", "02-queued.png", "03-reconnecting.png", "04-back-online.png", "05-unreachable.png", "06-seat-own.png", "07-seat-disconnected.png", "08-seat-takeover.png", "09-seat-enemy-human.png"],
  },
  "fog-wipe": {
    description: "The fog wipe from the Hero Select to the map, stopped at progress 0.15, 0.30, 0.45 (the Heroes walk, the fog closes), 0.52 (shut), 0.70 and 0.90 (the map comes out of the fog, zooming back)",
    shots: FOG_SHOTS.map(([, file]) => file),
  },
  "hero-select": {
    description: "The Hero Select in the hangar: nothing selected, each Hero selected in turn (Max, Tilly, Kit), the selection taken back, a window of 4:3 and one of 21:9",
    shots: ["01-idle.png", "02-max-selected.png", "03-tilly-selected.png", "04-kit-selected.png", "05-deselected.png", "06-window-4-3.png", "07-window-21-9.png"],
  },
};

/** The title screen at the moments of its loops: the first fireball falls at 1.4 to 2.1 s and bursts until 3.2 s; the highlight moves on every 1.6 s. */
async function playTitle(browser: Browser): Promise<void> {
  const directory = path.join(OUTPUT_DIR, "title");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const page = await browser.newPage({ viewport });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shoot = (name: string) => page.screenshot({ path: path.join(directory, name) });
  await page.goto(URL);
  await page.locator(".title-item img").last().waitFor({ state: "attached" });
  await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete));
  await waitForScene(page);
  const loaded = Date.now();
  const at = async (ms: number) => page.waitForTimeout(Math.max(0, ms - (Date.now() - loaded)));
  await at(250);
  await shoot("01-classic.png");
  await at(1700);
  await shoot("02-fireball-falling.png");
  await at(2500);
  await shoot("03-burst.png");
  await page.setViewportSize({ width: 667, height: 375 });
  await page.waitForTimeout(250);
  await shoot("04-small-phone.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(250);
  await shoot("05-desktop.png");
  if (errors.length > 0) throw new Error(`title: ${errors.join("; ")}`);
  checkWritten(directory, SCREEN_SCENARIOS.title!.shots);
}

/** The Notstrom Intro of the tap on Classic (about 9 s) at the moments of its parts, then the Hero Select it hands over to. */
async function playNotstromIntro(browser: Browser): Promise<void> {
  const directory = path.join(OUTPUT_DIR, "notstrom-intro");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const page = await browser.newPage({ viewport });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${URL}${URL.includes("?") ? "&" : "?"}notstrom-intro=on`);
  await page.locator(".title-item img").last().waitFor({ state: "attached" });
  await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete));
  await waitForScene(page);
  await page.getByTestId("play-classic").click();
  const started = Date.now();
  const at = async (ms: number) => page.waitForTimeout(Math.max(0, ms - (Date.now() - started)));
  const shoot = (name: string) => page.screenshot({ path: path.join(directory, name) });
  const frames: [number, string][] = [
    [350, "01-title-pulled-away.png"],
    [900, "02-hyperspace.png"],
    [2900, "03-notstrom-far.png"],
    [4900, "04-visor.png"],
    [6900, "05-hull.png"],
    [8300, "06-airlock.png"],
  ];
  for (const [ms, name] of frames) {
    await at(ms);
    await shoot(name);
  }
  await page.getByTestId("hero-select").waitFor({ timeout: 6000 }).catch(() => undefined);
  await waitForScene(page).catch(() => undefined);
  await shoot("07-hero-select.png");
  if (errors.length > 0) throw new Error(`notstrom-intro: ${errors.join("; ")}`);
  checkWritten(directory, SCREEN_SCENARIOS["notstrom-intro"]!.shots);
}

/** An end screen: a finished match is resumed (as the e2e test does) and the frames of the doors' transition are looked at, stopped at a picture each (`?doors-freeze=`). */
async function playEndScreen(browser: Browser, name: keyof typeof END_RESULTS): Promise<void> {
  const directory = path.join(OUTPUT_DIR, name);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const match = startRound(createMatch(7));
  const { winner, reason } = END_RESULTS[name];
  const zero = { [SquadId.Left]: 0, [SquadId.Right]: 0 };
  match.result = { ...(winner && { winner }), reason, round: 9, deckTotals: { ...zero }, scores: { [SquadId.Left]: 30, [SquadId.Right]: 12 }, cardTotals: { ...zero } };
  const stored = JSON.stringify({ version: SNAPSHOT_VERSION, match });
  const errors: string[] = [];
  // Each frame is its own visit: the doors at picture 2 (closing), 5 (meeting: the bright seam), 7 (sparks flying, the shake) and 13 (opening); the last frame lets them run out.
  for (const [picture, file] of END_PICTURES) {
    const page = await browser.newPage({ viewport });
    errors.push(...collectPageErrors(page));
    await page.addInitScript(
      ([key, value, heroKey, hero]) => {
        localStorage.setItem(key!, value!);
        localStorage.setItem(heroKey!, hero!);
      },
      [STORAGE_KEY, stored, SEAT_STORAGE_KEY, seatOf(match, `${SquadId.Left}-${HeroClass.Bruiser}`)],
    );
    const online = name === "end-online" ? "online=end" : undefined;
    const query = [picture === undefined ? undefined : `doors-freeze=${picture}`, online].filter(Boolean).join("&");
    await page.goto(query === "" ? URL : `${URL}/?${query}`);
    await page.getByTestId("resume").click();
    await page.getByTestId("end-screen").waitFor();
    if (picture === undefined) await page.getByTestId("end-doors").waitFor({ state: "detached", timeout: 15_000 });
    await waitForScene(page);
    await page.screenshot({ path: path.join(directory, file) });
    await page.close();
  }
  if (errors.length > 0) throw new Error(`${name}: ${errors.join("; ")}`);
  checkWritten(directory, END_SHOTS);
}

/** The seat marker frames: the Hero to tap (the panel opens next to the board's top left) and the tile it stands on, by frame. */
const ONLINE_SEAT_SHOTS = [
  ["06-seat-own.png", "left-bruiser"],
  ["07-seat-disconnected.png", "left-controller"],
  ["08-seat-takeover.png", "left-assassin"],
  ["09-seat-enemy-human.png", "right-bruiser"],
] as const;

/** The planning screen of an online match: each frame is its own visit with `?online=<state>`; the seat frames tap a Hero first. */
async function playOnlineMarkers(browser: Browser): Promise<void> {
  const directory = path.join(OUTPUT_DIR, "online-markers");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const scenario = SCENARIOS.find((candidate) => candidate.name === "hero-inspect-enemy")!;
  const match = scenario.buildMatch();
  const snapshot = JSON.stringify({ version: SNAPSHOT_VERSION, match });
  const errors: string[] = [];
  const visits: [file: string, state: string, tap?: string][] = [
    ["01-waiting.png", "waiting"],
    ["02-queued.png", "queued"],
    ["03-reconnecting.png", "reconnecting"],
    ["04-back-online.png", "back"],
    ["05-unreachable.png", "unreachable"],
    ...ONLINE_SEAT_SHOTS.map(([file, hero]): [string, string, string] => [file, "seats", hero]),
  ];
  for (const [file, state, tap] of visits) {
    const page = await browser.newPage({ viewport });
    errors.push(...collectPageErrors(page));
    await page.addInitScript(
      ([key, value, heroKey, hero]) => {
        localStorage.setItem(key!, value!);
        localStorage.setItem(heroKey!, hero!);
      },
      [STORAGE_KEY, snapshot, SEAT_STORAGE_KEY, seatOf(match, scenario.heroId)],
    );
    await page.goto(`${URL}/?online=${state}`);
    await page.getByTestId("resume").click();
    await waitForPlanning(page);
    if (tap) {
      await tapHeroOnBoard(page, match, scenario.heroId, tap);
      await page.getByTestId("hero-inspect").waitFor();
    }
    await page.waitForTimeout(500); // the width of the Commit button has settled
    await page.screenshot({ path: path.join(directory, file) });
    await page.close();
  }
  if (errors.length > 0) throw new Error(`online-markers: ${errors.join("; ")}`);
  checkWritten(directory, SCREEN_SCENARIOS["online-markers"]!.shots);
}

/** The fog wipe: each frame is its own visit (Play, the Bruiser, NEXT) with the wipe stopped at a progress; from 0.52 on the map is behind the fog. */
async function playFogWipe(browser: Browser): Promise<void> {
  const directory = path.join(OUTPUT_DIR, "fog-wipe");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const errors: string[] = [];
  for (const [progress, file] of FOG_SHOTS) {
    const page = await browser.newPage({ viewport });
    errors.push(...collectPageErrors(page));
    await page.goto(`${URL}/?fog-freeze=${progress}`);
    await waitForScene(page);
    await page.waitForTimeout(3000); // the hangar is preloaded while the title shows; a tap on Play before that has finished races the load
    await page.getByTestId("play-classic").click();
    await page.getByTestId("hero-bruiser").click();
    await waitForScene(page);
    await page.waitForTimeout(3300); // the Bruiser's lift-and-throw is over: the Heroes stand as in play
    await page.getByRole("button", { name: "DEPLOY" }).click();
    await page.getByTestId("fog-wipe").waitFor();
    if (progress >= 0.52) await page.locator('[data-scene="board"][data-scene-ready="true"]').waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(directory, file) });
    await page.close();
  }
  if (errors.length > 0) throw new Error(`fog-wipe: ${errors.join("; ")}`);
  checkWritten(directory, SCREEN_SCENARIOS["fog-wipe"]!.shots);
}

/** Waits until the stage has drawn the first frame of the scene on show (ADR 0026, rule 10); nothing reads pixels. */
async function waitForScene(page: Page): Promise<void> {
  await page.locator("[data-scene-ready=true]").waitFor({ state: "attached", timeout: 15_000 });
}

/** Looks at the Hero Select at the moments the design sheets show: the Bruiser mid-shots, the drone out, the Assassin Hidden. */
async function playHeroSelect(browser: Browser): Promise<void> {
  const directory = path.join(OUTPUT_DIR, "hero-select");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const page = await browser.newPage({ viewport });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shoot = (name: string) => page.screenshot({ path: path.join(directory, name) });
  await page.goto(URL);
  await page.getByTestId("play-classic").click();
  await page.getByTestId("hero-select").waitFor();
  await waitForScene(page);
  await page.waitForTimeout(1200);
  await shoot("01-idle.png");
  await shootEachSelection(page, shoot);
  await shootOtherWindows(page, shoot);
  if (errors.length > 0) throw new Error(`hero-select: ${errors.join("; ")}`);
  checkWritten(directory, SCREEN_SCENARIOS["hero-select"]!.shots);
}

type Shoot<Name extends string = string> = (name: Name) => Promise<unknown>;

/** Frames 02 to 05 of the Hero Select: each Hero selected in turn, then the selection taken back. */
async function shootEachSelection(page: Page, shoot: Shoot): Promise<void> {
  await page.getByTestId("hero-bruiser").click();
  await page.waitForTimeout(3300); // the lift-and-throw, then the ready pose
  await shoot("02-max-selected.png");
  await page.getByTestId("hero-controller").click();
  await page.waitForTimeout(3300); // Max goes back to idle, Tilly is ready with the drone
  await shoot("03-tilly-selected.png");
  await page.getByTestId("hero-assassin").click();
  await page.waitForTimeout(3300); // Kit is Hidden on the floor, with his ring
  await shoot("04-kit-selected.png");
  await page.getByTestId("hero-assassin").click();
  await page.waitForTimeout(1500); // the selection is taken back
  await shoot("05-deselected.png");
}

/** Frames 06 and 07: windows of other shapes; the hangar goes on beyond its frame, with no bars. */
async function shootOtherWindows(page: Page, shoot: Shoot): Promise<void> {
  await page.setViewportSize({ width: 1024, height: 768 });
  await waitForScene(page);
  await page.waitForTimeout(300);
  await shoot("06-window-4-3.png");
  await page.setViewportSize({ width: 2560, height: 1080 });
  await waitForScene(page);
  await page.waitForTimeout(300);
  await shoot("07-window-21-9.png");
}

async function playStandardPath(page: Page, hero?: HeroClass): Promise<void> {
  const shoot: Shoot<ScreenshotName> = (name) => page.screenshot({ path: path.join(OUTPUT_DIR, name) });
  const hand = await openPlanning(page, hero, shoot);
  await armMoveAndQueueIt(page, hand, shoot);
  await commitAndWatch(page, shoot);
  await pullCards(page, hand, shoot);
  await hoverCard(page, hand, shoot);
}

/** Frame 01: the first Round on screen. Returns the Hand. */
async function openPlanning(page: Page, hero: HeroClass | undefined, shoot: Shoot<ScreenshotName>): Promise<Locator> {
  await page.goto(hero ? `${URL}/?hero=${hero}` : URL);
  await page.getByTestId("play-classic").click();
  // Without ?hero= the Hero Select comes first: the Bruiser, then Start.
  if (!hero) await chooseHeroAndStart(page, HeroClass.Bruiser);
  await page.getByTestId("round").filter({ hasText: "ROUND 1" }).waitFor();
  const hand = page.getByRole("list", { name: "Hand" });
  await hand.getByRole("button").last().waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector(".hand-bar button:disabled"), undefined, { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1500); // the first software-rendered frames
  await shoot("01-planning.png");
  return hand;
}

/** Frames 02 and 03: a card armed as a Move, then the Move queued. */
async function armMoveAndQueueIt(page: Page, hand: Locator, shoot: Shoot<ScreenshotName>): Promise<void> {
  await hand.getByRole("button").last().click();
  await page.getByRole("group", { name: "Use card as" }).getByRole("button", { name: /^Move/ }).click();
  await page.getByTestId("floating-card").waitFor();
  await page.waitForTimeout(800); // the camera eases onto the Hero
  await shoot("02-card-armed.png");

  await queueMove(page);
  await page.waitForTimeout(500);
  await shoot("03-move-queued.png");
}

/** Frames 04 to 06: Commit, the start and the middle of the Resolution, and the next Round. */
async function commitAndWatch(page: Page, shoot: Shoot<ScreenshotName>): Promise<void> {
  await page.getByRole("button", { name: "Commit" }).click();
  // The big callout is gone within a second; the bar stays for the playback.
  await page.getByTestId("resolution-bar").waitFor();
  await shoot("04-resolution-start.png");
  await page.waitForTimeout(3000);
  await shoot("05-resolution-mid.png");

  await page.getByTestId("round").filter({ hasText: "ROUND 2" }).waitFor({ timeout: 40_000 });
  await page.waitForTimeout(1500);
  await shoot("06-round-2.png");
}

/** Frames 07 to 11: the card pull with a real pointer: press, drag up (the faces fade in), release in the middle (parked), then a low release. */
async function pullCards(page: Page, hand: Locator, shoot: Shoot<ScreenshotName>): Promise<void> {
  const fan = (await hand.boundingBox())!;
  const grab = { x: fan.x + fan.width * 0.08, y: fan.y + 30 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await shoot("07-card-pressed.png");
  await page.mouse.move(grab.x + 60, grab.y - 40, { steps: 4 });
  await page.mouse.move(grab.x + 140, grab.y - 100, { steps: 4 });
  await page.waitForTimeout(300);
  await shoot("08-card-pulled.png");
  await page.mouse.move(780, 215, { steps: 4 }); // not over a face: the card is parked and the faces stay open
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shoot("09-card-parked.png");
  // Pitch this card for 1 Energy, then pull another one: its own effect is affordable now.
  await page.getByRole("button", { name: /^Pitch/ }).click();
  await page.waitForTimeout(300);
  await page.mouse.move(grab.x + 60, grab.y);
  await page.mouse.down();
  await page.mouse.move(780, 215, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shoot("11-faces-affordable.png");
  await page.mouse.click(700, 60); // outside the faces: the card goes back
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(200, 330, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shoot("10-card-back-in-hand.png");
}

/** Frame 12: a mouse over the fan raises the card under it (a touch pointer never does). */
async function hoverCard(page: Page, hand: Locator, shoot: Shoot<ScreenshotName>): Promise<void> {
  const fan = (await hand.boundingBox())!;
  await page.mouse.move(fan.x + fan.width * 0.3, fan.y + 30, { steps: 4 });
  await page.waitForTimeout(300);
  await shoot("12-card-hovered.png");
}

const STORAGE_KEY = "primefall.match"; // apps/web/src/match-storage.ts
const SEAT_STORAGE_KEY = "primefall.seat"; // the same

/** The Seat of a Hero of the Left Squad: its place in the Squad is the Seat's index (the Drop Point order). */
function seatOf(match: MatchState, heroId: string): SeatId {
  const index = match.heroes.filter((hero) => hero.squad === SquadId.Left).findIndex((hero) => hero.id === heroId);
  if (index < 0) throw new Error(`${heroId} is not a Hero of the Left Squad.`);
  return seatId(SquadId.Left, index as 0 | 1 | 2);
}
const SCENARIO_ACTION_TIMEOUT_MS = 10_000;
const USE_FACE_NAMES: Record<StepUse, RegExp | string> = {
  primary: "Primary",
  pitch: /^Pitch/,
  move: /^Move/,
};

/** Taps the card of a Hand slot and picks the role in the "Use card as" group. */
async function useCardAs(page: Page, slot: number, use: StepUse): Promise<void> {
  await page.getByRole("list", { name: "Hand" }).getByRole("button").nth(slot).click();
  const face = page.getByRole("group", { name: "Use card as" }).getByRole("button", { name: USE_FACE_NAMES[use] });
  await face.waitFor();
  await page.waitForTimeout(600); // the faces fade in
  await face.click();
}

/**
 * Queues a Move to a tile with one tap. The camera is the one the app eases to when a Move is armed (the Hero and its
 * lit tiles framed in the free part of the view), computed with the app's own layout functions, so the tap lands on
 * the tile centre. The queue row names the tile it got: another tile fails the step.
 */
async function queueMoveTo(page: Page, slot: number, from: GridPosition, to: GridPosition): Promise<void> {
  const box = (await page.locator(".board canvas").boundingBox())!;
  const view = { width: box.width, height: box.height, pixel: true };
  await useCardAs(page, slot, "move");
  await page.getByTestId("floating-card").waitFor();
  await page.waitForTimeout(800); // the camera eases onto the Hero
  const camera = frameMoveCamera(from, reachableMoveDestinations(from), view, freeBoardArea(view, { kind: "picking" }));
  const world = gridToWorld(to);
  await page.mouse.click(box.x + camera.x + world.x * camera.scale, box.y + camera.y + world.y * camera.scale);
  const queue = page.getByRole("region", { name: "Queue" });
  await queue.getByText(`to ${to.col} · ${to.row}`).waitFor();
}

/** The Cards of the Hero's Deck, for the Range of a card that is aimed at a tile. */
function cardOf(match: MatchState, heroId: string, slot: number): CardDefinition {
  const hero = match.heroes.find((candidate) => candidate.id === heroId)!;
  return HERO_DECKS[hero.heroClass][hero.hand[slot]!]!;
}

/**
 * Aims a card at a tile with one tap, like `queueMoveTo`: the tiles the card can be aimed at frame the camera (the
 * same list PlanningScreen builds: every non-Wall tile within Range, for Temporary Solution only empty ones).
 */
async function aimCardAt(page: Page, match: MatchState, heroId: string, step: { slot: number; use: StepUse; tile: GridPosition }): Promise<void> {
  const hero = match.heroes.find((candidate) => candidate.id === heroId)!;
  const card = cardOf(match, heroId, step.slot);
  const view = buildSquadView(match, hero.squad);
  const occupied = [...view.heroes, ...view.enemies.filter((enemy) => enemy.visibility === Visibility.Visible)].map((unit) => unit.position);
  const lit = moveDestinations(hero.position, NOTSTROM_MAP, card.range ?? Math.max(NOTSTROM_MAP.width, NOTSTROM_MAP.height)).filter(
    (tile) =>
      card.target !== CardTarget.EmptyTile ||
      (coverAt(match.grid, tile) === CoverKind.None &&
        !view.placedCover.some((cover) => cover.col === tile.col && cover.row === tile.row) &&
        !occupied.some((position) => position.col === tile.col && position.row === tile.row)),
  );
  const box = (await page.locator(".board canvas").boundingBox())!;
  const size = { width: box.width, height: box.height, pixel: true };
  await useCardAs(page, step.slot, step.use);
  await page.getByTestId("floating-card").waitFor();
  await page.waitForTimeout(800); // the camera eases onto the Hero
  const camera = frameMoveCamera(hero.position, lit, size, freeBoardArea(size, { kind: "picking" }));
  const world = gridToWorld(step.tile);
  await page.mouse.click(box.x + camera.x + world.x * camera.scale, box.y + camera.y + world.y * camera.scale);
  await page.getByRole("region", { name: "Queue" }).getByText(`to ${step.tile.col} · ${step.tile.row}`).waitFor();
}

/**
 * Aims a card at a Hero with one tap (Forward Deploy then taps a tile for the ally to move to). Picking a Hero does not
 * move the camera, so it is still the start framing the board computes: the own Squad and the Prime Zone.
 */
/** Taps a Hero on the board while the camera frames the player's Squad (the framing of the planning start). */
async function tapHeroOnBoard(page: Page, match: MatchState, heroId: string, targetId: string, at?: GridPosition): Promise<void> {
  const squad = match.heroes.find((candidate) => candidate.id === heroId)!.squad;
  const target = match.heroes.find((candidate) => candidate.id === targetId)!;
  const box = (await page.locator(".board canvas").boundingBox())!;
  const size = { width: box.width, height: box.height, pixel: true };
  const tiles = findTiles(NOTSTROM_MAP, TileKind.PrimeZone);
  const zone = { col: tiles.reduce((sum, tile) => sum + tile.col, 0) / tiles.length, row: tiles.reduce((sum, tile) => sum + tile.row, 0) / tiles.length };
  const own = match.heroes.filter((hero) => hero.squad === squad).map((hero) => hero.position);
  const camera = frameSquadCamera(own, zone, size, freeBoardArea(size, { kind: "idle" }));
  const world = gridToWorld(at ?? target.position);
  await page.mouse.click(box.x + camera.x + world.x * camera.scale, box.y + camera.y + world.y * camera.scale);
}

async function aimCardAtHero(page: Page, match: MatchState, heroId: string, step: { slot: number; use: StepUse; target: string; tile?: GridPosition }): Promise<void> {
  const queue = page.getByRole("region", { name: "Queue" });
  const queued = await queue.getByRole("button", { name: /^Remove action/ }).count();
  await useCardAs(page, step.slot, step.use);
  await page.getByTestId("floating-card").waitFor();
  await page.waitForTimeout(800);
  const target = match.heroes.find((candidate) => candidate.id === step.target)!;
  await tapHeroOnBoard(page, match, heroId, step.target);
  const box = (await page.locator(".board canvas").boundingBox())!;
  const size = { width: box.width, height: box.height, pixel: true };
  if (step.tile) {
    await page.waitForTimeout(800); // the camera eases onto the ally and its Move tiles
    const framed = frameMoveCamera(target.position, moveDestinations(target.position), size, freeBoardArea(size, { kind: "picking" }));
    const tileWorld = gridToWorld(step.tile);
    await page.mouse.click(box.x + framed.x + tileWorld.x * framed.scale, box.y + framed.y + tileWorld.y * framed.scale);
  }
  await page.waitForFunction(
    (count) => document.querySelectorAll('[aria-label="Queue"] button[aria-label^="Remove action"]').length > count,
    queued,
  );
}

async function driveStep(page: Page, match: MatchState, heroId: string, step: PlanStep): Promise<void> {
  if ("wait" in step) {
    await page.locator(".wait-card").click();
    return;
  }
  if ("inspect" in step) {
    await tapHeroOnBoard(page, match, heroId, step.inspect, step.at);
    await page.waitForTimeout(300);
    return;
  }
  const from = match.heroes.find((hero) => hero.id === heroId)!.position;
  if (step.use === "move") {
    if (!step.tile) throw new Error("A Move step needs a tile");
    await queueMoveTo(page, step.slot, from, step.tile);
  } else if (step.target) {
    await aimCardAtHero(page, match, heroId, { ...step, target: step.target });
  } else if (step.tile) {
    await aimCardAt(page, match, heroId, { ...step, tile: step.tile });
  } else {
    await useCardAs(page, step.slot, step.use);
  }
  await page.getByRole("list", { name: "Hand" }).getByRole("button").first().waitFor({ state: "visible" });
  await page.waitForTimeout(500);
}

/** Every frame is checked after the run: a missing or empty PNG fails the scenario. */
function checkWritten(directory: string, names: readonly string[]): void {
  for (const name of names) {
    const file = path.join(directory, name);
    if (!existsSync(file) || statSync(file).size === 0) throw new Error(`Missing or empty screenshot: ${file}`);
  }
}

async function playScenario(browser: Browser, scenario: Scenario): Promise<void> {
  const directory = path.join(OUTPUT_DIR, scenario.name);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const names = scenarioScreenshotNames(scenario);
  const shoot: Shoot = (name) => page.screenshot({ path: path.join(directory, name) });

  const match = scenario.buildMatch();
  const snapshot = JSON.stringify({ version: SNAPSHOT_VERSION, match });
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(SCENARIO_ACTION_TIMEOUT_MS);
  const errors = collectPageErrors(page);
  await page.addInitScript(
    ([key, value, heroKey, hero]) => {
      localStorage.setItem(key!, value!);
      localStorage.setItem(heroKey!, hero!);
    },
    [STORAGE_KEY, snapshot, SEAT_STORAGE_KEY, seatOf(match, scenario.heroId)],
  );
  try {
    await page.goto(URL);
    await page.getByTestId("resume").click();
    await waitForPlanning(page);
    await playScenarioRounds(page, { scenario, match, names, shoot });
  } catch (error) {
    await page.screenshot({ path: path.join(directory, "failed.png") }).catch(() => {}); // what the page showed when the step failed
    throw error;
  } finally {
    await page.close();
  }
  if (errors.length > 0) throw new Error(`${scenario.name}: ${errors.join("; ")}`);
  checkWritten(directory, names);
}

/** The errors the page raises while a scenario runs, as the list the caller reads at the end. */
function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    // The page has no favicon; the browser asks for it anyway.
    if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) errors.push(`console error: ${message.text()} (${message.location().url})`);
  });
  return errors;
}

/** Round 1 is on screen with its Hand dealt and the first frames drawn. */
async function waitForPlanning(page: Page): Promise<void> {
  await page.getByTestId("round").filter({ hasText: "ROUND 1" }).waitFor();
  const hand = page.getByRole("list", { name: "Hand" });
  await hand.getByRole("button").last().waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector(".hand-bar button:disabled"), undefined, { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1500); // the first software-rendered frames
}

/** Plays every Round of the scenario (the planned state, then the frames of the Resolution) and takes the frame after the last one. */
async function playScenarioRounds(page: Page, { scenario, match, names, shoot }: { scenario: Scenario; match: MatchState; names: readonly string[]; shoot: Shoot }): Promise<void> {
  let frame = 0;
  for (const [index, round] of scenarioRounds(scenario).entries()) {
    if (index > 0) {
      await page.getByTestId("round").filter({ hasText: `ROUND ${index + 1}` }).waitFor({ timeout: 40_000 });
      await page.waitForTimeout(1500);
    }
    for (const step of round.steps) await driveStep(page, match, scenario.heroId, step);
    await page.waitForTimeout(500);
    await shoot(names[frame++]!);

    await page.getByRole("button", { name: "Commit" }).click();
    await page.getByTestId("resolution-bar").waitFor();
    const started = Date.now();
    for (const ms of round.resolutionShotsMs) {
      await page.waitForTimeout(Math.max(0, ms - (Date.now() - started)));
      await shoot(names[frame++]!);
    }
  }
  await page.getByTestId("round").filter({ hasText: `ROUND ${scenarioRounds(scenario).length + 1}` }).waitFor({ timeout: 40_000 });
  await page.waitForTimeout(1500);
  await shoot(names[frame]!);
}

export interface CliOptions {
  list: boolean;
  /** Scenario names to play; empty for the standard path. */
  scenarios: string[];
  /** Set when the arguments name a scenario that does not exist or are malformed. */
  error?: string;
  /** The Own Hero of the standard path (`--hero controller`); the Bruiser when absent. */
  hero?: HeroClass;
  /** The window size of `--viewport <width>x<height>`; the landscape phone when absent. */
  viewport?: { width: number; height: number };
}

/** Reads `--list`, `--scenario <name>`, `--scenario all` and `--hero <class>`. No arguments: the standard path. */
export function parseArgs(args: readonly string[]): CliOptions {
  if (args.includes("--list")) return { list: true, scenarios: [] };
  const viewportAt = args.indexOf("--viewport");
  if (viewportAt >= 0) {
    const match = /^(\d+)x(\d+)$/.exec(args[viewportAt + 1] ?? "");
    if (!match) return { list: false, scenarios: [], error: "--viewport needs <width>x<height>, for example 1920x1080" };
    return { ...parseArgs(args.filter((_, k) => k !== viewportAt && k !== viewportAt + 1)), viewport: { width: Number(match[1]), height: Number(match[2]) } };
  }
  const heroAt = args.indexOf("--hero");
  if (heroAt >= 0) {
    const hero = Object.values(HeroClass).find((heroClass) => heroClass === args[heroAt + 1]);
    if (!hero) return { list: false, scenarios: [], error: `--hero needs one of ${Object.values(HeroClass).join(", ")}` };
    return { list: false, scenarios: [], hero };
  }
  const at = args.indexOf("--scenario");
  if (at < 0) return { list: false, scenarios: [] };
  const name = args[at + 1];
  if (name === undefined || name.startsWith("--")) return { list: false, scenarios: [], error: "--scenario needs a name" };
  if (name === "all") return { list: false, scenarios: [...SCENARIO_NAMES] };
  if (!SCENARIO_NAMES.includes(name) && !(name in SCREEN_SCENARIOS)) return { list: false, scenarios: [], error: `Unknown scenario "${name}"` };
  return { list: false, scenarios: [name] };
}


/** `--list` and the arguments that were wrong: what the tool can play, or why it cannot. */
function printListOrError(options: CliOptions): void {
  if (options.error) {
    console.error(`${options.error}. Valid names: all, ${[...SCENARIO_NAMES, ...Object.keys(SCREEN_SCENARIOS)].join(", ")}`);
    return;
  }
  for (const scenario of SCENARIOS) console.log(`${scenario.name}\t${scenario.description}`);
  for (const [name, screen] of Object.entries(SCREEN_SCENARIOS)) console.log(`${name}\t${screen.description}`);
}

/** Plays one named scenario (a screen of the app, or a match scenario) and lists its frames. */
async function playNamed(browser: Browser, name: string): Promise<void> {
  if (name in SCREEN_SCENARIOS) {
    if (name === "title") await playTitle(browser);
    else if (name === "notstrom-intro") await playNotstromIntro(browser);
    else if (name === "fog-wipe") await playFogWipe(browser);
    else if (name === "terminal") await playTerminal({ browser, url: URL, directory: OUTPUT_DIR, viewport });
    else if (name === "terminal-online") await playTerminalOnline({ browser, url: URL, directory: OUTPUT_DIR, viewport });
    else if (name === "hero-select-online") await playHeroSelectOnline({ browser, url: URL, directory: OUTPUT_DIR, viewport });
    else if (name === "online-markers") await playOnlineMarkers(browser);
    else if (name in END_RESULTS) await playEndScreen(browser, name as keyof typeof END_RESULTS);
    else await playHeroSelect(browser);
    console.log(`Scenario ${name}: ${path.join(OUTPUT_DIR, name)}\n${SCREEN_SCENARIOS[name]!.shots.join("\n")}`);
    return;
  }
  await playScenario(browser, SCENARIOS.find((scenario) => scenario.name === name)!);
  console.log(`Scenario ${name}: ${path.join(OUTPUT_DIR, name)}\n${SCENARIO_SCREENSHOT_NAMES[name]!.join("\n")}`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.list || options.error) {
    printListOrError(options);
    process.exitCode = options.error ? 1 : 0;
    return;
  }
  if (options.scenarios.length === 0) rmSync(OUTPUT_DIR, { recursive: true, force: true });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  if (options.viewport) viewport = options.viewport;
  const executablePath = ensureChromium();

  const server = spawn("npx", ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
    cwd: webRoot,
    stdio: "ignore",
    // The page is built with an online server address, so that the Contract Terminal's online rows are lit; the terminal scenarios answer for it.
    env: { ...process.env, VITE_SERVER_URL: process.env.VITE_SERVER_URL ?? MOCK_SERVER },
  });
  try {
    await waitForServer();
    const browser = await chromium.launch({ executablePath, args: ["--use-gl=swiftshader", "--no-sandbox", "--enable-unsafe-swiftshader"] });
    try {
      if (options.scenarios.length === 0) await playStandardPath(await browser.newPage({ viewport }), options.hero);
      for (const name of options.scenarios) await playNamed(browser, name);
    } finally {
      await browser.close();
    }
    if (options.scenarios.length === 0) console.log(`Screenshots written to ${OUTPUT_DIR}:\n${SCREENSHOT_NAMES.join("\n")}`);
  } finally {
    server.kill();
  }
}

// vite-node (the `screenshots` script) does not put the script path into argv, so tests that import this module are told apart by vitest.
if (!process.env.VITEST) {
  main().then(
    () => process.exit(process.exitCode ?? 0),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
