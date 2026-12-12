/**
 * Assistant (ADR 0031) with the deterministic test provider: type a request,
 * see the proposal card, confirm it, and the project exists.
 */
import { expect, test } from "@playwright/test";
import { authFile, unique } from "./helpers";

test.use({ storageState: authFile("ceo") });

test("type a request, confirm the proposal, the project is created", async ({ page }, testInfo) => {
  // Letters only: the deterministic test provider recognises "uusi projekti <Nimi>".
  const name = `Testi${unique(testInfo, "").replace(/[^A-Za-z]/g, "").slice(-6)}${testInfo.project.name === "mobile" ? "Mob" : "Dsk"}`;
  await page.goto("/c/sk-infra-demo/dashboard");
  await page.getByTestId("assistant-button").click();
  await expect(page).toHaveURL(/\/assistant/);
  await page.getByTestId("assistant-input").fill(`Hei, aloitetaanpa uusi projekti ${name}`);
  await page.getByRole("button", { name: "Lähetä" }).click();
  const card = page.getByTestId("assistant-actions").locator('[data-action="create_project"]').last();
  await expect(card).toHaveAttribute("data-status", "PROPOSED");
  await expect(card).toContainText(`Uusi projekti ”${name}”`);
  await card.getByRole("button", { name: "Vahvista" }).click();
  await expect(card).toHaveAttribute("data-status", "CONFIRMED");
  await page.goto("/c/sk-infra-demo/projects");
  await expect(page.getByText(name).first()).toBeVisible();
});

test("guided project set-up starts from one tap", async ({ browser }, testInfo) => {
  // A member without earlier conversations (one per viewport, they share the database).
  const user = testInfo.project.name === "mobile" ? "siteManager" : "supervisor";
  const context = await browser.newContext({ storageState: authFile(user), viewport: testInfo.project.use.viewport ?? undefined });
  const page = await context.newPage();
  await page.goto("/c/sk-infra-demo/assistant");
  await page.getByTestId("assistant-setup").click();
  const messages = page.getByTestId("assistant-messages");
  await expect(messages.locator('[data-role="user"]').last()).toContainText("Perustetaan uusi projekti");
  await expect(messages.locator('[data-role="assistant"]').last()).toBeVisible();
  await context.close();
});
