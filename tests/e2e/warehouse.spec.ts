/**
 * Warehouse orders (ADR 0038): the site orders from the customer's warehouse,
 * the logistics manager approves, the warehouse confirms and ships, and the
 * site acknowledges receipt. Each step as its own user, on phone and desktop.
 */
import { expect, test, type Browser } from "@playwright/test";
import { authFile } from "./helpers";

async function as(browser: Browser, user: Parameters<typeof authFile>[0], viewport: { width: number; height: number } | null) {
  const context = await browser.newContext({ storageState: authFile(user), ...(viewport ? { viewport } : {}) });
  return context.newPage();
}

test("order from the customer's warehouse through every step", async ({ browser }, testInfo) => {
  const viewport = testInfo.project.use.viewport ?? null;

  // 1. The supervisor orders cable trays for Data Hall A.
  const site = await as(browser, "supervisor", viewport);
  await site.goto("/c/sk-infra-demo/warehouse");
  await site.getByTestId("new-warehouse-order").click();
  const form = site.getByTestId("warehouse-order-form");
  await form.getByLabel("Työmaa").selectOption({ label: "NDC-001 · Data Hall A" });
  await form.getByLabel("Nimike 1").selectOption({ label: "KH-300 · Kaapelihylly 300 mm, 3 m (kpl)" });
  await form.getByLabel("Määrä 1").fill("6");
  await form.getByRole("button", { name: "Lisää rivi" }).click();
  await form.getByLabel("Nimike 2").selectOption({ label: "KH-KAN · Hyllykannake seinään (kpl)" });
  await form.getByLabel("Määrä 2").fill("24");
  await form.getByRole("button", { name: "Tallenna luonnos" }).click();
  await expect(site).toHaveURL(/\/warehouse\/orders\/[0-9a-f-]+$/);
  const orderUrl = site.url();
  await site.getByRole("button", { name: "Lähetä hyväksyttäväksi" }).click();
  await expect(site.locator('[data-status="SUBMITTED"]')).toBeVisible();

  // 2. The logistics manager approves.
  const logistics = await as(browser, "logistics", viewport);
  await logistics.goto(orderUrl);
  await logistics.getByTestId("approve-form").getByRole("button", { name: "Hyväksy" }).click();
  await expect(logistics.locator('[data-status="APPROVED"]')).toBeVisible();

  // 3. The customer's warehouse lands in its orders, confirms and ships.
  const store = await as(browser, "warehouse", viewport);
  await store.goto("/c/sk-infra-demo/dashboard");
  await expect(store).toHaveURL(/\/c\/sk-infra-demo\/warehouse$/);
  await store.goto(orderUrl);
  await store.getByTestId("confirm-form").getByRole("button", { name: "Vahvista" }).click();
  await expect(store.locator('[data-status="CONFIRMED"]')).toBeVisible();
  await store.getByTestId("ship-form").getByRole("button", { name: "Merkitse toimitetuksi" }).click();
  await expect(store.locator('[data-status="SHIPPED"]')).toBeVisible();

  // The logistics manager books the arrival into the gate schedule (own time per viewport: they share the database).
  await logistics.reload();
  const slot = logistics.getByTestId("gate-slot-form");
  await slot.getByLabel("Saapumisaika").fill(testInfo.project.name === "mobile" ? "10:00" : "08:00");
  await slot.getByRole("button", { name: "Varaa porttiaika" }).click();
  await expect(logistics.getByText("Porttiaika", { exact: true })).toBeVisible();
  await expect(logistics.getByTestId("gate-slot-form")).toHaveCount(0);

  // 4. The site acknowledges: two brackets were damaged.
  await site.reload();
  const receive = site.getByTestId("receive-form");
  await receive.getByLabel("KH-KAN (kpl)").fill("22");
  await receive.getByRole("button", { name: "Kuittaa vastaanotetuksi" }).click();
  await expect(receive.getByText("Kirjoita huomautus, kun vastaanotettu määrä")).toBeVisible();
  await receive.getByLabel("Huomautus").nth(1).fill("2 kpl vääntyneitä");
  await receive.getByRole("button", { name: "Kuittaa vastaanotetuksi" }).click();
  await expect(site.locator('[data-status="RECEIVED"]')).toBeVisible();
  await expect(site.getByText("Vajauksia 1 rivillä")).toBeVisible();
  await expect(site.locator('[data-line="KH-KAN"]')).toContainText("2 kpl vääntyneitä");
});

test("the customer's warehouse records goods into its stock", async ({ browser }, testInfo) => {
  const store = await as(browser, "warehouse", testInfo.project.use.viewport ?? null);
  await store.goto("/c/sk-infra-demo/warehouse");
  await store.getByRole("link", { name: /^Asiakkaan keskusvarasto/ }).click();
  const item = store.locator('[data-item="UPS-RACK"]');
  const before = Number((await item.getByTestId("item-balance").innerText()).split(" ")[0].replace(",", "."));
  await item.getByText("Kirjaa saldomuutos").click();
  await item.getByLabel(/Määrä/).fill("2");
  await item.getByRole("button", { name: "Kirjaa" }).click();
  await expect(item.getByTestId("item-balance")).toHaveText(`${before + 2} kpl`);
});

test("a partial delivery: the site photographs the first shipment, the warehouse closes the rest", async ({ browser }, testInfo) => {
  const viewport = testInfo.project.use.viewport ?? null;
  const site = await as(browser, "supervisor", viewport);
  await site.goto("/c/sk-infra-demo/warehouse/new");
  const form = site.getByTestId("warehouse-order-form");
  await form.getByLabel("Työmaa").selectOption({ label: "NDC-001 · Data Hall A" });
  await form.getByLabel("Nimike 1").selectOption({ label: "KH-300 · Kaapelihylly 300 mm, 3 m (kpl)" });
  await form.getByLabel("Määrä 1").fill("10");
  await form.getByRole("button", { name: "Tallenna luonnos" }).click();
  await expect(site).toHaveURL(/\/warehouse\/orders\/[0-9a-f-]+$/);
  const orderUrl = site.url();
  await site.getByRole("button", { name: "Lähetä hyväksyttäväksi" }).click();
  await expect(site.locator('[data-status="SUBMITTED"]')).toBeVisible();

  const logistics = await as(browser, "logistics", viewport);
  await logistics.goto(orderUrl);
  await logistics.getByTestId("approve-form").getByRole("button", { name: "Hyväksy" }).click();
  await expect(logistics.locator('[data-status="APPROVED"]')).toBeVisible();

  // The warehouse has only 4 trays at hand now: the first shipment.
  const store = await as(browser, "warehouse", viewport);
  await store.goto(orderUrl);
  await store.getByTestId("confirm-form").getByRole("button", { name: "Vahvista" }).click();
  await expect(store.locator('[data-status="CONFIRMED"]')).toBeVisible();
  await store.getByTestId("ship-form").getByLabel(/^KH-300/).fill("4");
  await store.getByTestId("ship-form").getByRole("button", { name: "Merkitse toimitetuksi" }).click();
  await expect(store.locator('[data-status="SHIPPED"]')).toBeVisible();

  // The site acknowledges the first shipment with a photo of the waybill.
  await site.reload();
  const receive = site.getByTestId("receive-form");
  await expect(receive.getByLabel("KH-300 (kpl)")).toHaveValue("4");
  await receive.getByLabel("Kuvat").setInputFiles({ name: "rahtikirja.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a00", "hex") });
  await receive.getByRole("button", { name: "Kuittaa vastaanotetuksi" }).click();
  await expect(site.locator('[data-status="PARTIAL"]')).toBeVisible();
  await expect(site.locator('[data-shipment="1"]').getByTestId("receipt-photos").getByRole("img", { name: "rahtikirja.png" })).toBeVisible();
  await expect(site.locator('[data-line="KH-300"]')).toContainText("6 kpl"); // still to come

  // No more trays will come: the warehouse closes the rest with a reason.
  await store.reload();
  await expect(store.getByTestId("ship-form").getByLabel(/^KH-300/)).toHaveValue("6");
  const close = store.getByTestId("close-remainder-form");
  await close.getByLabel("Kirjoita syy").fill("Hyllyt loppuneet valmistajalta");
  await close.getByRole("button", { name: "Sulje loput" }).click();
  await expect(store.locator('[data-status="RECEIVED"]')).toBeVisible();
});
