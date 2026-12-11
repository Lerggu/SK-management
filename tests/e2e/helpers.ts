import { readFileSync } from "node:fs";
import { expect, type Page, type TestInfo } from "@playwright/test";

export const USERS = {
  ceo: "ceo@skinfra.example.com",
  groupAdmin: "group.admin@example.com",
  client: "client@example.com",
  purentPm: "pm@purent.example.com",
  employee: "employee@skinfra.example.com",
  supervisor: "supervisor@skinfra.example.com",
  siteManager: "site.manager@skinfra.example.com",
  pm: "pm@skinfra.example.com",
  logistics: "logistics@skinfra.example.com",
  purentCeo: "ceo@purent.example.com",
  lifting: "lifting@skinfra.example.com",
  pd: "pd@skinfra.example.com",
  hse: "hse@skinfra.example.com",
  subcontractor: "subcontractor@example.com",
  hr: "hr@skinfra.example.com",
  warehouse: "warehouse@example.com",
} as const;

export const authFile = (user: keyof typeof USERS) => `tests/e2e/.auth/${user}.json`;

export async function devLogin(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByTestId(`dev-login-${email}`).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

export function isMobile(testInfo: TestInfo) {
  return testInfo.project.name === "mobile";
}

export function unique(testInfo: TestInfo, prefix: string) {
  return `${prefix}-${testInfo.project.name.slice(0, 3).toUpperCase()}-${Date.now().toString(36).slice(-5)}`;
}

/** Navigates via the visible navigation (sidebar on desktop, bottom bar on phones). */
export async function navigate(page: Page, testInfo: TestInfo, label: string) {
  if (isMobile(testInfo)) {
    const nav = page.getByTestId("mobile-nav");
    const link = nav.getByRole("link", { name: label, exact: true });
    if (await link.count()) await link.click();
    else {
      await page.getByTestId("mobile-more").click();
      await page.getByRole("dialog").getByRole("link", { name: label, exact: true }).click();
    }
  } else {
    // Areas are collapsible groups in the sidebar: open them so every page link is visible.
    const aside = page.locator("aside");
    // The set of collapsed groups shrinks as they open, so always open the first remaining one.
    const collapsed = aside.locator('[data-nav-group][aria-expanded="false"]');
    for (let i = 0; i < 20 && (await collapsed.count()) > 0; i++) await collapsed.first().click();
    await aside.getByRole("link", { name: label, exact: true }).click();
  }
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

export function acceptDialogs(page: Page) {
  page.on("dialog", (d) => d.accept());
}

/** Opens the logistics board for a site (sites are chosen with the GET picker). */
/**
 * The day the E2E data was seeded (Helsinki), written by prepare-db.ts; null
 * when the database was prepared elsewhere. Day-based views open this day so
 * a run that crosses midnight still sees the seeded data.
 */
export function seedDate(): string | null {
  try {
    const d = readFileSync("tests/e2e/.auth/seed-date.txt", "utf8").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

async function pickSeedDay(page: Page) {
  const day = seedDate();
  const input = page.getByTestId("site-day-picker").locator('input[name="date"]');
  if (day && (await input.count())) await input.fill(day);
}

export async function openLogisticsBoard(page: Page, site = "NDC-001 · Data Hall A") {
  await page.goto("/c/sk-infra-demo/logistics");
  await page.getByTestId("site-day-picker").getByLabel("Työmaa").selectOption({ label: site });
  await pickSeedDay(page);
  await page.getByTestId("site-day-picker").getByRole("button", { name: "Näytä" }).click();
  await expect(page).toHaveURL(/site=/);
}

/** Chooses a site with the GET site picker on the current page. */
export async function pickSite(page: Page, site = "NDC-001 · Data Hall A") {
  await page.getByTestId("site-day-picker").getByLabel("Työmaa").selectOption({ label: site });
  await pickSeedDay(page);
  await page.getByTestId("site-day-picker").getByRole("button", { name: "Näytä" }).click();
  await expect(page).toHaveURL(/site=/);
}
