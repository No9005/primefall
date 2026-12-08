import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { startMatch } from "./start-match";

// The card pull (issue 267) with real input, what only a browser can check: a mouse drag and a touch drag open the faces,
// a text selection over the Hand does not cancel later drags, and no native drag starts. Where a release parks, uses or
// puts back the card is card-pull.ts (its unit tests). The parking release is over the Commit panel (780, 215), no drop zone.

const faces = (page: Page) => page.getByRole("group", { name: "Use card as" });

async function startPlanning(page: Page) {
  // Count native drags that reach a card: there must be none.
  await page.addInitScript(() => {
    (window as unknown as { dragStarts: number }).dragStarts = 0;
    window.addEventListener("dragstart", () => ((window as unknown as { dragStarts: number }).dragStarts += 1), true);
  });
  await page.goto("/");
  await startMatch(page);
  await expect(page.getByTestId("round")).toHaveText("ROUND 1 / 15");
  const hand = page.getByRole("list", { name: "Hand" });
  await expect(hand.getByRole("button").last()).toBeEnabled();
  return hand;
}

const dragStarts = (page: Page) => page.evaluate(() => (window as unknown as { dragStarts: number }).dragStarts);

/** A point on the visible fan: `fraction` of the way along its width, `dy` px below its top edge. */
async function fanPoint(hand: Locator, fraction: number, dy: number) {
  const box = (await hand.boundingBox())!;
  return { x: box.x + box.width * fraction, y: box.y + dy };
}

async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 4; step += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / 4, from.y + ((to.y - from.y) * step) / 4);
  }
  await page.mouse.up();
}

// Reduced motion: no draw animation or camera ease to wait out; the input handling is the same.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, reducedMotion: "reduce" });

async function touch(cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", point?: { x: number; y: number }) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [{ x: point.x, y: point.y }] : [] });
}

test("touch and mouse drags from the Hand open the faces, also after a text selection over the Hand, and no native drag starts", async ({ page }) => {
  const hand = await startPlanning(page);
  const cdp = await page.context().newCDPSession(page);
  const from = await fanPoint(hand, 0.08, 30);
  await touch(cdp, "touchStart", from);
  for (let step = 1; step <= 8; step += 1) await touch(cdp, "touchMove", { x: from.x + step * 80, y: from.y - step * 18 });
  await touch(cdp, "touchEnd");
  await expect(faces(page).getByRole("button")).toHaveCount(3);
  await faces(page).getByRole("button", { name: /^Pitch/ }).click();
  await expect(faces(page)).toHaveCount(0);

  // A text selection across the Hand: it must not leave the next drag cancelled (pointercancel).
  await mouseDrag(page, await fanPoint(hand, 0.5, 2), { x: (await fanPoint(hand, 0.9, 2)).x, y: 340 });
  await mouseDrag(page, await fanPoint(hand, 0.95, 30), { x: 780, y: 215 });
  await expect(faces(page)).toBeVisible();

  expect(await dragStarts(page)).toBe(0);
});
