/**
 * Warehouse orders from the customer's warehouse (ADR 0038). Real PostgreSQL.
 * Site orders → logistics manager approves → warehouse confirms and ships →
 * site acknowledges receipt; stock balances follow the movements.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { MemoryMailer, setMailerForTests } from "@/platform/mail";
import { ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import type { RequestContext } from "@/platform/authz";
import { projectService, siteService } from "@/modules/projects/service";
import { dashboardService } from "@/modules/companies/dashboard";
import { logisticsLocationService } from "@/modules/logistics/logistics.service";
import { warehouseItemService, warehouseOrderService, warehouseService } from "@/modules/warehouse/service";
import { createMember, createTenant, uniq, type Tenant } from "../helpers/fixtures";

let t: Tenant;
let projectId: string;
let siteId: string;
let supervisor: RequestContext;
let logistics: RequestContext;
let store: RequestContext; // the customer's warehouse (external)
let employee: RequestContext;
let warehouseId: string;
let cable: string;
let tray: string;

beforeAll(async () => {
  t = await createTenant("Varasto");
  projectId = (await projectService.create(t.ownerCtx, { code: uniq("WH").toUpperCase(), name: "Varastoprojekti" })).id;
  siteId = (await siteService.create(t.ownerCtx, projectId, { name: "Halli A" })).id;
  supervisor = await createMember(t, "SUPERVISOR", [{ projectId }]);
  logistics = await createMember(t, "LOGISTICS_COORDINATOR", [{ projectId }]);
  store = await createMember(t, "CUSTOMER_WAREHOUSE", [{ projectId }]);
  employee = await createMember(t, "EMPLOYEE", [{ projectId }]);

  warehouseId = (await warehouseService.create(logistics, { projectId, name: "Asiakkaan keskusvarasto", ownerName: "Asiakas Oy" })).id;
  cable = (await warehouseItemService.create(store, warehouseId, { code: "MCMK-4x16", name: "Kaapeli MCMK 4x16", unit: "m" })).id;
  tray = (await warehouseItemService.create(store, warehouseId, { code: "KH-300", name: "Kaapelihylly 300", unit: "kpl" })).id;
  await warehouseItemService.recordMovement(store, cable, { kind: "RECEIPT", quantity: "500" });
  await warehouseItemService.recordMovement(store, tray, { kind: "RECEIPT", quantity: "40" });
});

const balance = async (itemId: string) => (await db.warehouseItem.findUniqueOrThrow({ where: { id: itemId } })).balance.toString();

describe("stock", () => {
  it("starts at zero and changes only through movements; never below zero", async () => {
    const item = (await warehouseItemService.create(store, warehouseId, { code: uniq("X"), name: "Testi", unit: "kpl" })).id;
    expect(await balance(item)).toBe("0");
    expect((await warehouseItemService.recordMovement(store, item, { kind: "RECEIPT", quantity: "10,5" })).balance).toBe("10.5");
    await expect(warehouseItemService.recordMovement(store, item, { kind: "ADJUSTMENT", quantity: "-11", note: "Inventaario" })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.insufficientStock"] } });
    await expect(warehouseItemService.recordMovement(store, item, { kind: "ADJUSTMENT", quantity: "-1" } as never)).rejects.toBeInstanceOf(ValidationError); // a reason is required
    expect((await warehouseItemService.recordMovement(store, item, { kind: "ADJUSTMENT", quantity: "-0.5", note: "Inventaario" })).balance).toBe("10");
    // Direct writes to the balance are refused by the database.
    await expect(db.warehouseItem.update({ where: { id: item }, data: { balance: 999 } })).rejects.toThrow(/stock movement/);
    await expect(db.warehouseMovement.deleteMany({ where: { itemId: item } })).rejects.toThrow(/append-only/);
    expect((await warehouseItemService.movements(supervisor, item)).map((m) => m.quantity)).toEqual(["-0.5", "10.5"]);
  });

  it("an item code is unique within the warehouse; only the warehouse side keeps items", async () => {
    await expect(warehouseItemService.create(store, warehouseId, { code: "mcmk-4X16", name: "Tupla", unit: "m" })).rejects.toMatchObject({ status: 409 });
    await expect(warehouseItemService.create(supervisor, warehouseId, { code: uniq("S"), name: "Työmaa", unit: "kpl" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseItemService.recordMovement(supervisor, cable, { kind: "RECEIPT", quantity: "1" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseService.create(store, { projectId, name: "Oma varasto" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a member without warehouse access does not see warehouses", async () => {
    await expect(warehouseService.get(employee, warehouseId)).rejects.toBeInstanceOf(NotFoundError);
    expect(await warehouseService.list(employee)).toEqual([]);
  });
});

describe("order life cycle", () => {
  it("site orders, logistics approves, warehouse confirms and ships, site receives", async () => {
    const opts = await warehouseOrderService.options(supervisor);
    expect(opts.warehouses.find((w) => w.id === warehouseId)?.items.map((i) => i.code)).toEqual(expect.arrayContaining(["MCMK-4x16", "KH-300"]));

    const { id, code } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, neededBy: "2026-12-20", note: "Linja 6", lines: [{ itemId: cable, quantity: "120" }, { itemId: tray, quantity: "10" }] });
    expect(code).toMatch(/^VT-\d{4}$/);
    // The warehouse does not see the site's draft.
    await expect(warehouseOrderService.get(store, id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await warehouseOrderService.list(store)).map((o) => o.id)).not.toContain(id);

    await warehouseOrderService.update(supervisor, id, { siteId, warehouseId, neededBy: "2026-12-21", lines: [{ itemId: cable, quantity: "150" }, { itemId: tray, quantity: "12" }] });
    await warehouseOrderService.submit(supervisor, id);
    await expect(warehouseOrderService.update(supervisor, id, { siteId, warehouseId, lines: [{ itemId: cable, quantity: "1" }] })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.wrongStatus"] } });

    // The logistics manager sees it in "Odottaa päätöstäsi"; the site does not.
    expect((await dashboardService.decisions(logistics)).some((d) => d.kind === "warehouse" && d.id === id)).toBe(true);
    expect((await dashboardService.decisions(supervisor)).some((d) => d.id === id)).toBe(false);
    // Only the logistics manager approves; the warehouse waits for the approval.
    await expect(warehouseOrderService.approve(supervisor, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-19", lines: [] })).rejects.toBeInstanceOf(ValidationError);
    await warehouseOrderService.approve(logistics, id, { note: "OK" });

    const before = await warehouseOrderService.get(store, id);
    expect(before.can).toMatchObject({ confirm: true, decline: true, ship: false, receive: false });
    const [l1, l2] = before.lines;
    expect(l1.balance).toBe("500"); // the warehouse sees its stock
    expect((await warehouseOrderService.get(supervisor, id)).lines[0].balance).toBeNull();

    await expect(warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-19", lines: [{ lineId: l1.id, quantity: "151" }, { lineId: l2.id, quantity: "12" }] })).rejects.toMatchObject({ fieldErrors: { [`lines.${l1.id}`]: ["warehouse.overLimit"] } });
    await expect(warehouseOrderService.confirm(store, id, { lines: [{ lineId: l1.id, quantity: "150" }, { lineId: l2.id, quantity: "12" }] } as never)).rejects.toBeInstanceOf(ValidationError); // a delivery date is required
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-19", note: "Hyllyjä 8 kpl", lines: [{ lineId: l1.id, quantity: "150" }, { lineId: l2.id, quantity: "8" }] });

    await expect(warehouseOrderService.ship(store, id, { lines: [{ lineId: l1.id, quantity: "150" }, { lineId: l2.id, quantity: "9" }] })).rejects.toMatchObject({ fieldErrors: { [`lines.${l2.id}`]: ["warehouse.overLimit"] } });
    await warehouseOrderService.ship(store, id, { lines: [{ lineId: l1.id, quantity: "150" }, { lineId: l2.id, quantity: "8" }] });
    expect([await balance(cable), await balance(tray)]).toEqual(["350", "32"]);

    // A shortage needs a note; the logistics manager cannot cancel shipped goods.
    await expect(warehouseOrderService.cancel(logistics, id, { note: "Ei tarvita" })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.wrongStatus"] } });
    await expect(warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: l1.id, quantity: "149" }, { lineId: l2.id, quantity: "8" }] })).rejects.toMatchObject({ fieldErrors: { [`lines.${l1.id}`]: ["warehouse.shortageNote"] } });
    await expect(warehouseOrderService.receive(store, id, { lines: [{ lineId: l1.id, quantity: "150" }, { lineId: l2.id, quantity: "8" }] })).rejects.toBeInstanceOf(ForbiddenError);
    await warehouseOrderService.receive(supervisor, id, { note: "Purettu Halli A", lines: [{ lineId: l1.id, quantity: "149", note: "1 m vaurioitunut" }, { lineId: l2.id, quantity: "8" }] });

    const done = await warehouseOrderService.get(supervisor, id);
    expect(done.status).toBe("RECEIVED");
    expect(done.shortages).toEqual([l1.id]);
    expect(done.lines.map((l) => [l.requestedQty, l.confirmedQty, l.shippedQty, l.receivedQty])).toEqual([
      ["150", "150", "150", "149"],
      ["12", "8", "8", "8"],
    ]);
    expect(done.can).toMatchObject({ edit: false, cancel: false, receive: false });
    // A received order is closed in the database too.
    await expect(db.warehouseOrder.update({ where: { id }, data: { status: "SHIPPED" } })).rejects.toThrow(/closed/);

    const actions = (await db.auditEvent.findMany({ where: { entityId: id }, orderBy: { occurredAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(["warehouse_order.create", "warehouse_order.update", "warehouse_order.submit", "warehouse_order.approve", "warehouse_order.confirm", "warehouse_order.ship", "warehouse_order.receive"]);
    const issues = await db.warehouseMovement.findMany({ where: { orderId: id }, orderBy: { quantity: "asc" } });
    expect(issues.map((m) => [m.kind, m.quantity.toString()])).toEqual([
      ["ISSUE", "-150"],
      ["ISSUE", "-8"],
    ]);
  });

  it("shipping more than the stock fails and nothing is taken", async () => {
    const item = (await warehouseItemService.create(store, warehouseId, { code: uniq("L"), name: "Vähissä", unit: "kpl" })).id;
    await warehouseItemService.recordMovement(store, item, { kind: "RECEIPT", quantity: "2" });
    const { id } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: item, quantity: "5" }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    const [line] = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-22", lines: [{ lineId: line.id, quantity: "5" }] });
    await expect(warehouseOrderService.ship(store, id, { lines: [{ lineId: line.id, quantity: "5" }] })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.insufficientStock"] } });
    expect(await balance(item)).toBe("2");
    expect((await warehouseOrderService.get(store, id)).status).toBe("CONFIRMED");
  });

  it("logistics rejects with a reason; the warehouse can decline; the site cancels its waiting order", async () => {
    const mk = async () => {
      const { id } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "1" }] });
      await warehouseOrderService.submit(supervisor, id);
      return id;
    };
    const a = await mk();
    await expect(warehouseOrderService.reject(logistics, a, { note: "" })).rejects.toBeInstanceOf(ValidationError);
    expect((await warehouseOrderService.reject(logistics, a, { note: "Väärä työmaa" })).status).toBe("REJECTED");

    const b = await mk();
    await warehouseOrderService.approve(logistics, b);
    expect((await warehouseOrderService.decline(store, b, { note: "Nimike loppu" })).status).toBe("REJECTED");
    expect((await warehouseOrderService.get(supervisor, b)).warehouseNote).toBe("Nimike loppu");

    const c = await mk();
    expect((await warehouseOrderService.cancel(supervisor, c, { note: "Tilattu tuplana" })).status).toBe("CANCELLED");
    const d = await mk();
    await warehouseOrderService.approve(logistics, d);
    // After approval only the logistics manager cancels.
    await expect(warehouseOrderService.cancel(supervisor, d, { note: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await warehouseOrderService.cancel(logistics, d, { note: "Muutos" })).status).toBe("CANCELLED");
  });

  it("an order uses the warehouse of its own project and items of that warehouse", async () => {
    const other = (await projectService.create(t.ownerCtx, { code: uniq("OP").toUpperCase(), name: "Toinen" })).id;
    const otherWh = (await warehouseService.create(t.ownerCtx, { projectId: other, name: "Toinen varasto" })).id;
    const otherItem = (await warehouseItemService.create(t.ownerCtx, otherWh, { code: "Z1", name: "Muu", unit: "kpl" })).id;
    await expect(warehouseOrderService.create(t.ownerCtx, { siteId, warehouseId: otherWh, lines: [{ itemId: otherItem, quantity: "1" }] })).rejects.toMatchObject({ fieldErrors: { warehouseId: ["warehouse.otherProject"] } });
    await expect(warehouseOrderService.create(t.ownerCtx, { siteId, warehouseId, lines: [{ itemId: otherItem, quantity: "1" }] })).rejects.toMatchObject({ fieldErrors: { lines: ["warehouse.unknownItem"] } });
    await expect(warehouseOrderService.create(t.ownerCtx, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "1" }, { itemId: tray, quantity: "2" }] })).rejects.toMatchObject({ fieldErrors: { lines: ["warehouse.duplicateItem"] } });
    await expect(warehouseOrderService.create(employee, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "1" }] })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a warehouse with open orders or an item with stock cannot be archived", async () => {
    await expect(warehouseService.archive(logistics, warehouseId)).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.hasOpenOrders"] } });
    await expect(warehouseItemService.archive(store, cable)).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.itemHasStock"] } });
  });
});

describe("notifications", () => {
  it("each step e-mails the next party: logistics manager, warehouse, site", async () => {
    const mail = new MemoryMailer();
    setMailerForTests(mail);
    try {
      const to = (c: RequestContext) => mail.sent.filter((m) => m.to === c.user.email);
      const { id, code } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "1" }] });
      expect(mail.sent).toHaveLength(0); // a draft is the site's own
      await warehouseOrderService.submit(supervisor, id);
      expect(to(logistics).map((m) => m.subject)).toEqual([`Varastotilaus ${code}: Odottaa hyväksyntää`]);
      await warehouseOrderService.approve(logistics, id);
      expect(to(store).at(-1)?.text).toContain(`/warehouse/orders/${id}`);
      const [line] = (await warehouseOrderService.get(store, id)).lines;
      await warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-30", lines: [{ lineId: line.id, quantity: "1" }] });
      await warehouseOrderService.ship(store, id, { lines: [{ lineId: line.id, quantity: "1" }] });
      expect(to(supervisor).map((m) => m.subject)).toEqual([`Varastotilaus ${code}: Varasto vahvistanut`, `Varastotilaus ${code}: Toimitettu, odottaa kuittausta`]);
      // Nobody is told about their own step, and the employee without warehouse access hears nothing.
      expect(to(store).some((m) => m.subject.includes("Varasto vahvistanut"))).toBe(false);
      expect(to(employee)).toHaveLength(0);
    } finally {
      setMailerForTests(undefined);
    }
  });
});

describe("receipt into material batches", () => {
  it("received lines become material batches on the site when asked; the warehouse cannot ask", async () => {
    const { id, code } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "3" }, { itemId: cable, quantity: "12.25" }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    const lines = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-30", lines: lines.map((l) => ({ lineId: l.id, quantity: l.requestedQty })) });
    await warehouseOrderService.ship(store, id, { lines: lines.map((l) => ({ lineId: l.id, quantity: l.requestedQty })) });
    expect((await warehouseOrderService.get(supervisor, id)).can.createBatches).toBe(true);
    const r = await warehouseOrderService.receive(supervisor, id, { createBatches: "on", lines: lines.map((l) => ({ lineId: l.id, quantity: l.requestedQty })) });
    expect(r.batches).toBe(2);
    const batches = await db.materialBatch.findMany({ where: { companyId: t.companyId, notes: code }, orderBy: { code: "asc" } });
    expect(batches.map((b) => [b.code, b.material, b.quantity.toString(), b.unit, b.status])).toEqual([
      [`${code}-1`, "KH-300 Kaapelihylly 300", "3", "kpl", "RECEIVED"],
      [`${code}-2`, "MCMK-4x16 Kaapeli MCMK 4x16", "12.3", "m", "RECEIVED"],
    ]);
  });
});

describe("gate slot", () => {
  it("the logistics manager books the arrival of a confirmed order into the gate schedule", async () => {
    const gate = await logisticsLocationService.create(logistics, { siteId, kind: "GATE", name: uniq("Portti"), opens: "06:00", closes: "18:00" });
    const { id, code } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "2" }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    // Not before the warehouse has confirmed a date.
    await expect(warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "08:00" })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.wrongStatus"] } });
    const [line] = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2027-01-12", lines: [{ lineId: line.id, quantity: "2" }] });
    expect((await warehouseOrderService.get(logistics, id)).can.bookGateSlot).toBe(true);
    expect((await warehouseOrderService.get(supervisor, id)).can.bookGateSlot).toBe(false);
    await expect(warehouseOrderService.bookGateSlot(supervisor, id, { gateId: gate.id, startTime: "08:00" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseOrderService.bookGateSlot(store, id, { gateId: gate.id, startTime: "08:00" })).rejects.toBeInstanceOf(ForbiddenError);
    // Gate hours are checked by the delivery service.
    await expect(warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "05:00" })).rejects.toBeInstanceOf(ValidationError);

    const r = await warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "8.00", slots: "2" });
    const delivery = await db.delivery.findUniqueOrThrow({ where: { id: r.deliveryId } });
    expect(delivery.material).toBe(`${code}: KH-300 2 kpl`);
    expect(delivery.slotStart.toISOString()).toBe("2027-01-12T06:00:00.000Z"); // 08:00 Helsinki
    const view = await warehouseOrderService.get(supervisor, id);
    expect(view.delivery).toMatchObject({ id: r.deliveryId, gate: gate.name });
    await expect(warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "10:00" })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.slotAlreadyBooked"] } });
  });
});
