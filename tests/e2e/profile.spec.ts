/**
 * "Oma profiili" (ADR 0030): a person opens their profile from the menu and
 * edits the details given at registration. External members reach it too.
 */
import { expect, test } from "@playwright/test";
import { authFile, isMobile, unique } from "./helpers";

test.describe("internal member", () => {
  test.use({ storageState: authFile("employee") });

  test("opens the profile from the menu and saves a new job title", async ({ page }, testInfo) => {
    await page.goto("/c/sk-infra-demo/dashboard");
    if (isMobile(testInfo)) {
      await page.getByTestId("mobile-more").click();
      await page.getByTestId("mobile-profile-link").click();
    } else {
      await page.getByTestId("profile-link").click();
    }
    await expect(page).toHaveURL(/\/c\/sk-infra-demo\/profile$/);
    await expect(page.getByRole("heading", { name: "Oma profiili" })).toBeVisible();

    const title = unique(testInfo, "Asentaja");
    const form = page.getByTestId("profile-form");
    await form.getByLabel("Tehtävänimike").fill(title);
    await form.getByRole("button", { name: "Tallenna" }).click();
    await expect(form.getByRole("status")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("profile-form").getByLabel("Tehtävänimike")).toHaveValue(title);
  });
});

test.describe("external member", () => {
  test.use({ storageState: authFile("subcontractor") });

  test("stays on the profile page instead of being sent to the portal", async ({ page }) => {
    await page.goto("/c/sk-infra-demo/profile");
    await expect(page.getByRole("heading", { name: "Oma profiili" })).toBeVisible();
    await expect(page.getByTestId("profile-form").getByLabel("Yritys, jota edustat")).toBeVisible();
    await expect(page).toHaveURL(/\/profile$/);
  });
});
