// The Contract Terminal for the screenshot tool (screenshots.ts): the monitor's own states, played with the animations (`?terminal=animated`), and its
// online screens against a small stand-in for the server that speaks the protocol (no network, nothing to deploy).
import type { Browser, Page, WebSocketRoute } from "@playwright/test";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";

export const TERMINAL_SHOTS = [
  "01-banner.png",
  "02-monitor-rising.png",
  "03-boot.png",
  "04-menu.png",
  "05-name-rejected.png",
  "06-contract-assigned.png",
  "07-power-off.png",
  "08-sinking.png",
  "09-flight-starts.png",
] as const;

export const TERMINAL_ONLINE_SHOTS = [
  "01-link-failure.png",
  "02-queue.png",
  "03-lobby-host.png",
  "04-lobby-host-selected.png",
  "05-lobby-host-ai-added.png",
  "06-lobby-guest.png",
  "07-lobby-guest-ready.png",
  "08-join-refused.png",
] as const;

/** The address the page is built to reach (VITE_SERVER_URL); every request to it is answered here. */
export const MOCK_SERVER = "http://127.0.0.1:8787";

export interface TerminalContext {
  browser: Browser;
  url: string;
  directory: string;
  viewport: { width: number; height: number };
}

const TOKEN = "t".repeat(24);

type MockSeat = { seat: string; kind: "empty" } | { seat: string; kind: "ai" } | { seat: string; kind: "human"; name: string; heroClass: string; connected: boolean; ready: boolean };

/** One Lobby as the server keeps it, as far as the screens need it: the host or a guest sits on `own`, a second human is already in. */
function lobbyMock(options: { name: string; host: boolean }) {
  const human = (seat: string, name: string, ready: boolean): MockSeat => ({ seat, kind: "human", name, heroClass: "bruiser", connected: true, ready });
  const seats: MockSeat[] = options.host
    ? [human("left-0", options.name, false), human("left-1", "MIA", false), { seat: "left-2", kind: "empty" }, { seat: "right-0", kind: "ai" }, { seat: "right-1", kind: "empty" }, { seat: "right-2", kind: "empty" }]
    : [human("left-0", "MIA", false), human("left-1", options.name, false), { seat: "left-2", kind: "empty" }, { seat: "right-0", kind: "ai" }, { seat: "right-1", kind: "empty" }, { seat: "right-2", kind: "empty" }];
  const own = options.host ? "left-0" : "left-1";
  let phase = "open";
  const message = () => ({ type: "lobby", phase, hostSeat: "left-0", seats });
  const find = (seat: string) => seats.findIndex((entry) => entry.seat === seat);
  const put = (seat: string, value: MockSeat | undefined) => {
    if (value) seats[find(seat)] = { ...value, seat } as MockSeat;
  };
  return {
    own,
    message,
    handle(request: { type: string; [key: string]: unknown }, send: (message: object) => void) {
      if (request.type === "ready") put(own, { ...(seats[find(own)] as MockSeat), ready: request.ready === true } as MockSeat);
      if (request.type === "moveSeat") {
        const from = seats[find(String(request.from))];
        const to = seats[find(String(request.to))];
        put(String(request.to), from);
        put(String(request.from), to);
      }
      if (request.type === "addAi") put(String(request.seat), { seat: "", kind: "ai" });
      if (request.type === "removeAi") put(String(request.seat), { seat: "", kind: "empty" });
      if (request.type === "startMatch") phase = "playing";
      send(message());
    },
  };
}

function serveLobby(route: WebSocketRoute, options: { name: string; host: boolean; mateSigns?: boolean }) {
  const lobby = lobbyMock(options);
  const send = (message: object) => route.send(JSON.stringify(message));
  route.onMessage((raw) => {
    const request = JSON.parse(String(raw)) as { type: string };
    if (request.type === "join") {
      send({ type: "joined", lobbyId: "K7QX2M", seatToken: TOKEN, seat: lobby.own });
      send(lobby.message());
      return;
    }
    lobby.handle(request, send);
  });
}

function serveQueue(route: WebSocketRoute) {
  const send = (message: object) => route.send(JSON.stringify(message));
  route.onMessage(() => send({ type: "queueStatus", waiting: 3, windowEndsAt: Date.now() + 14_000 }));
}

async function openPage(context: TerminalContext, query: string): Promise<{ page: Page; errors: string[] }> {
  const page = await context.browser.newPage({ viewport: context.viewport });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/time", (route) => route.fulfill({ body: String(Date.now()), headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto(`${context.url}${context.url.includes("?") ? "&" : "?"}${query}`);
  await page.locator(".title-item img").last().waitFor({ state: "attached" });
  await page.locator("[data-scene-ready=true]").waitFor({ state: "attached", timeout: 15_000 });
  return { page, errors };
}

function freshDirectory(context: TerminalContext, name: string): TerminalContext {
  const directory = path.join(context.directory, name);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  return { ...context, directory };
}

const shooter = (page: Page, directory: string) => (name: string) => page.screenshot({ path: path.join(directory, name) });

/** The monitor's own states, with the animations: the banner, the rise, the boot, the menu, a rejected name, the assigned contract, the power-off, the sink, the start of the flight. */
export async function playTerminal(base: TerminalContext): Promise<void> {
  const context = freshDirectory(base, "terminal");
  const { page, errors } = await openPage(context, "terminal=animated&notstrom-intro=on");
  const shoot = shooter(page, context.directory);
  await page.getByTestId("play-classic").click();
  const started = Date.now();
  const at = async (ms: number) => page.waitForTimeout(Math.max(0, ms - (Date.now() - started)));
  await at(900);
  await shoot("01-banner.png");
  await at(1750);
  await shoot("02-monitor-rising.png");
  await at(2700);
  await shoot("03-boot.png");
  await page.getByTestId("terminal-solo").waitFor({ timeout: 8000 });
  await shoot("04-menu.png");
  await page.getByTestId("terminal-name").fill("");
  await page.getByTestId("terminal-match").click();
  await page.waitForTimeout(150);
  await shoot("05-name-rejected.png");
  await page.getByTestId("terminal-solo").click();
  const assigned = Date.now();
  await page.waitForTimeout(700);
  await shoot("06-contract-assigned.png");
  await page.waitForTimeout(Math.max(0, 1500 + 90 - (Date.now() - assigned)));
  await shoot("07-power-off.png");
  await shoot("08-sinking.png");
  // The monitor is gone; the start screen is pulled to the planet, as it always was (the flight itself is the "notstrom-intro" scenario).
  await page.waitForTimeout(Math.max(0, 1500 + 520 + 450 + 500 + 450 - (Date.now() - assigned)));
  await shoot("09-flight-starts.png");
  if (errors.length > 0) throw new Error(`terminal: ${errors.join("; ")}`);
}

/** The online screens against the stand-in server: a failed line, the public list, a host's Lobby and a guest's, a refused link, and the hand-over. */
export async function playTerminalOnline(base: TerminalContext): Promise<void> {
  const context = freshDirectory(base, "terminal-online");
  const failed = await openPage(context, "terminal=on");
  await failed.page.route(`${MOCK_SERVER}/lobbies`, (route) => route.abort());
  await failed.page.getByTestId("play-classic").click();
  await failed.page.getByTestId("terminal-name").fill("Rex");
  await failed.page.getByTestId("terminal-create").click();
  await failed.page.getByTestId("terminal-failure").waitFor();
  await shooter(failed.page, context.directory)("01-link-failure.png");
  await failed.page.close();
  await playQueue(context);
  await playHost(context);
  await playGuest(context);
  await playRefused(context);
}

async function playQueue(context: TerminalContext): Promise<void> {
  const { page, errors } = await openPage(context, "terminal=on");
  const shoot = shooter(page, context.directory);
  await page.routeWebSocket(/\/queue/, serveQueue);
  await page.getByTestId("play-classic").click();
  await page.getByTestId("terminal-name").fill("Rex");
  await page.getByTestId("terminal-match").click();
  await page.getByTestId("queue-countdown").waitFor();
  await page.waitForTimeout(500);
  await shoot("02-queue.png");
  await page.close();
  if (errors.length > 0) throw new Error(`terminal-online queue: ${errors.join("; ")}`);
}

async function playHost(context: TerminalContext): Promise<void> {
  const { page, errors } = await openPage(context, "terminal=on");
  const shoot = shooter(page, context.directory);
  await page.route(`${MOCK_SERVER}/lobbies`, (route) => route.fulfill({ status: 201, body: JSON.stringify({ lobbyId: "K7QX2M" }), headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }));
  await page.routeWebSocket(/\/lobby\//, (route) => serveLobby(route, { name: "REX", host: true }));
  await page.getByTestId("play-classic").click();
  await page.getByTestId("terminal-name").fill("Rex");
  await page.getByTestId("terminal-create").click();
  await page.getByTestId("seat-left-0").waitFor();
  await shoot("03-lobby-host.png");
  await page.getByTestId("seat-left-1").click();
  await shoot("04-lobby-host-selected.png");
  await page.getByTestId("seat-right-1").click();
  await page.getByTestId("lobby-add-ai").click();
  await page.waitForTimeout(150);
  await shoot("05-lobby-host-ai-added.png");
  await page.close();
  if (errors.length > 0) throw new Error(`terminal-online host: ${errors.join("; ")}`);
}

async function playGuest(context: TerminalContext): Promise<void> {
  const { page, errors } = await openPage(context, "terminal=on&lobby=K7QX2M");
  const shoot = shooter(page, context.directory);
  await page.routeWebSocket(/\/lobby\//, (route) => serveLobby(route, { name: "REX", host: false }));
  await page.getByTestId("play-classic").waitFor({ state: "attached" });
  await page.getByTestId("terminal-name").fill("Rex");
  await page.getByTestId("terminal-join").click();
  await page.getByTestId("terminal-connect").click();
  await page.getByTestId("seat-left-1").waitFor();
  await shoot("06-lobby-guest.png");
  await page.getByTestId("lobby-ready").click();
  await page.waitForTimeout(150);
  await shoot("07-lobby-guest-ready.png");
  await page.close();
  if (errors.length > 0) throw new Error(`terminal-online guest: ${errors.join("; ")}`);
}

async function playRefused(context: TerminalContext): Promise<void> {
  const { page, errors } = await openPage(context, "terminal=on&lobby=K7QX2M");
  await page.routeWebSocket(/\/lobby\//, (route) => route.onMessage(() => route.send(JSON.stringify({ type: "error", reason: "lobbyFull" }))));
  await page.getByTestId("terminal-name").fill("Rex");
  await page.getByTestId("terminal-join").click();
  await page.getByTestId("terminal-connect").click();
  await page.getByText("LOBBY FULL").waitFor();
  await shooter(page, context.directory)("08-join-refused.png");
  await page.close();
  if (errors.length > 0) throw new Error(`terminal-online refused: ${errors.join("; ")}`);
}
