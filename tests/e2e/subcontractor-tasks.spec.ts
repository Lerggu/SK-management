/**
 * Subcontractor task list (ADR 0039): the project manager names the
 * subcontractor of an activity; the subcontractor sees it in the portal,
 * accepts it and reports it done; the site sees the acknowledgement.
 */
import { expect, test, type Browser } from "@playwright/test";
import { authFile } from "./helpers";

async function as(browser: Browser, user: Parameters<typeof authFile>[0], viewport: { width: number; height: number } | null) {
  const context = await browser.newContext({ storageState: authFile(user), ...(viewport ? { viewport } : {}) });
  return context.newPage();
}

test("assign an activity to a subcontractor, who accepts and reports it done", async ({ browser }, testInfo) => {
  const viewport = testInfo.project.use.viewport ?? null;
  // One activity per viewport (they share the database): KY in A3 on desktop, A4 on the phone.
  const area = testInfo.project.name === "mobile" ? "A4" : "A3";

  const pm = await as(browser, "pm", viewport);
  await pm.goto("/c/sk-infra-demo/takt");
  await pm.getByTestId("open-subcontractors").click();
  await expect(pm.getByTestId("subcontractors").locator('[data-subcontractor="Aliurakka Demo Oy"]')).toBeVisible();
  await pm.goto("/c/sk-infra-demo/takt");
  await pm.getByRole("link", { name: /Data Hall A – sähkötahti/ }).click();
  await pm.getByTestId("takt-board").locator(`[data-area="${area}"] [data-chip="KY"]`).first().click();
  const box = pm.getByTestId("activity-subcontractor");
  await box.getByLabel("Tekijä (aliurakoitsija)").selectOption({ label: "Aliurakka Demo Oy" });
  await box.getByRole("button", { name: "Tallenna" }).click();
  await expect(box).toContainText("ei ole vielä kuitannut");

  const sub = await as(browser, "subcontractor", viewport);
  await sub.goto("/c/sk-infra-demo/portal");
  const task = sub.getByTestId("my-tasks").locator("li").filter({ hasText: `KY` }).filter({ hasText: area });
  await task.getByRole("button", { name: "Kuittaa vastaanotetuksi" }).click();
  await expect(task).toContainText("Kuitattu vastaanotetuksi");
  await task.getByLabel("Huomio (valinnainen)").fill("Kytkennät tehty");
  await task.getByRole("button", { name: "Ilmoita valmiiksi" }).click();
  await expect(task).toContainText("Ilmoitettu valmiiksi");

  await pm.reload();
  await expect(pm.getByTestId("activity-subcontractor")).toContainText("Kytkennät tehty");
});
