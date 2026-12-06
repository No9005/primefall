import { expect, test } from "@playwright/test";

// The Contract Terminal between "Start" and the flight to the Notstrom (issue #544). An automated browser skips it unless `?terminal=on` asks for it;
// the e2e build has no online server, so the online rows are dark and the solo mission is the way in.

test("Start opens the terminal; the online rows are dark without a server and the solo mission leads to the Hero Select", async ({ page }) => {
  await page.goto("/?terminal=on");
  await page.getByTestId("play-classic").click();
  await expect(page.getByTestId("terminal-solo")).toBeEnabled();
  for (const row of ["match", "create", "join"]) await expect(page.getByTestId(`terminal-${row}`)).toBeDisabled();
  await page.getByTestId("terminal-solo").click();
  await expect(page.getByTestId("hero-select")).toBeVisible();
});

test("closing the terminal returns to the start screen", async ({ page }) => {
  await page.goto("/?terminal=on");
  await page.getByTestId("play-classic").click();
  await page.getByTestId("terminal-close").click();
  await expect(page.getByTestId("terminal")).toHaveCount(0);
  await expect(page.getByTestId("play-classic")).toBeVisible();
});
