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

  it("every shipment of a partly delivered order gets its own gate slot", async () => {
    // Own stock so the other tests' balances do not change.
    await warehouseItemService.recordMovement(store, cable, { kind: "RECEIPT", quantity: "100" });
    await warehouseItemService.recordMovement(store, tray, { kind: "RECEIPT", quantity: "7" });
    const gate = await logisticsLocationService.create(logistics, { siteId, kind: "GATE", name: uniq("Portti"), opens: "06:00", closes: "18:00" });
    const { id, code } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: cable, quantity: "100" }, { itemId: tray, quantity: "4" }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    const lines = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2027-01-12", lines: lines.map((l) => ({ lineId: l.id, quantity: l.requestedQty })) });
    const [c, tr] = [lines.find((l) => l.item.id === cable)!.id, lines.find((l) => l.item.id === tray)!.id];

    // First arrival on the confirmed date, booked before shipping.
    expect((await warehouseOrderService.get(logistics, id)).gateSlotNeedsDate).toBe(false);
    const s1 = await warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "08:00" });
    expect(s1.shipment).toBe(1);
    await warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "60" }, { lineId: tr, quantity: "0" }] });
    let o = await warehouseOrderService.get(logistics, id);
    // The slot went with the shipment; nothing more to book while it is on its way.
    expect(o.delivery).toBeNull();
    expect(o.shipments[0].delivery).toMatchObject({ id: s1.deliveryId, gate: gate.name });
    expect(o.can.bookGateSlot).toBe(false);
    await expect(warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "10:00", date: "2027-01-13" })).rejects.toMatchObject({ fieldErrors: { _form: ["warehouse.slotAlreadyBooked"] } });

    await warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "60" }] });
    o = await warehouseOrderService.get(logistics, id);
    expect(o.status).toBe("PARTIAL");
    expect(o.can.bookGateSlot).toBe(true);
    expect(o.gateSlotNeedsDate).toBe(true);
    // A later shipment needs its own date.
    await expect(warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "09:00" })).rejects.toMatchObject({ fieldErrors: { date: ["validation.required"] } });
    await expect(warehouseOrderService.bookGateSlot(supervisor, id, { gateId: gate.id, startTime: "09:00", date: "2027-01-19" })).rejects.toBeInstanceOf(ForbiddenError);
    const s2 = await warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "09:00", date: "2027-01-19" });
    expect(s2.shipment).toBe(2);
    const d2 = await db.delivery.findUniqueOrThrow({ where: { id: s2.deliveryId } });
    // What is still to come, under the shipment's own code.
    expect(d2.material).toBe(`${code}/2: MCMK-4x16 40 m, KH-300 4 kpl`);
    expect(d2.slotStart.toISOString()).toBe("2027-01-19T07:00:00.000Z"); // 09:00 Helsinki
    expect((await warehouseOrderService.get(supervisor, id)).delivery).toMatchObject({ id: s2.deliveryId });

    await warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "40" }, { lineId: tr, quantity: "4" }] });
    o = await warehouseOrderService.get(supervisor, id);
    expect(o.shipments.map((sh) => sh.delivery?.id)).toEqual([s1.deliveryId, s2.deliveryId]);
    expect(o.delivery).toBeNull();
    const audit = await db.auditEvent.findMany({ where: { entityId: id, action: "warehouse_order.gate_slot" }, orderBy: { occurredAt: "asc" } });
    expect(audit.map((a) => (a.after as { shipment: number }).shipment)).toEqual([1, 2]);
  });

  it("a slot can be booked for a shipment already on its way", async () => {
    const gate = await logisticsLocationService.create(logistics, { siteId, kind: "GATE", name: uniq("Portti"), opens: "06:00", closes: "18:00" });
    const { id } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: tray, quantity: "3" }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    const [line] = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2027-01-14", lines: [{ lineId: line.id, quantity: "3" }] });
    await warehouseOrderService.ship(store, id, { lines: [{ lineId: line.id, quantity: "3" }] });
    const r = await warehouseOrderService.bookGateSlot(logistics, id, { gateId: gate.id, startTime: "12:00" });
    const o = await warehouseOrderService.get(supervisor, id);
    expect(o.shipments[0].delivery?.id).toBe(r.deliveryId);
    expect(o.delivery).toBeNull();
    expect((await db.delivery.findUniqueOrThrow({ where: { id: r.deliveryId } })).slotStart.toISOString()).toBe("2027-01-14T10:00:00.000Z");
  });
});

describe("partial deliveries and receipt photos", () => {
  const png = (n: number) => ({ fileName: `kuva${n}.png`, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]) });
  const confirmed = async (cableQty: string, trayQty: string) => {
    const { id } = await warehouseOrderService.create(supervisor, { siteId, warehouseId, lines: [{ itemId: cable, quantity: cableQty }, { itemId: tray, quantity: trayQty }] });
    await warehouseOrderService.submit(supervisor, id);
    await warehouseOrderService.approve(logistics, id);
    const lines = (await warehouseOrderService.get(store, id)).lines;
    await warehouseOrderService.confirm(store, id, { deliveryDate: "2026-12-22", lines: lines.map((l) => ({ lineId: l.id, quantity: l.requestedQty })) });
    const [c, tr] = [lines.find((l) => l.item.id === cable)!.id, lines.find((l) => l.item.id === tray)!.id];
    return { id, c, tr };
  };

  it("the warehouse ships in parts; each shipment is received on its own and the order stays partial until the rest arrives", async () => {
    const { id, c, tr } = await confirmed("100", "10");
    const before = await balance(cable);
    // First shipment: part of the cable, none of the trays.
    const first = await warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "60" }, { lineId: tr, quantity: "0" }] });
    expect(first).toMatchObject({ status: "SHIPPED", shipment: 1, final: false });
    expect(Number(await balance(cable))).toBe(Number(before) - 60);

    // The site acknowledges only this shipment's lines, with photos.
    await expect(warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "60" }, { lineId: tr, quantity: "0" }] })).rejects.toBeInstanceOf(ValidationError);
    const r1 = await warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "60" }] }, [png(1), png(2)]);
    expect(r1.status).toBe("PARTIAL");
    let o = await warehouseOrderService.get(supervisor, id);
    expect(o.lines.find((l) => l.id === c)).toMatchObject({ shippedQty: "60", receivedQty: "60", remainingQty: "40" });
    expect(o.lines.find((l) => l.id === tr)).toMatchObject({ shippedQty: null, remainingQty: "10" });
    expect(o.shipments).toHaveLength(1);
    expect(o.shipments[0].photos.map((p) => p.fileName)).toEqual(["kuva1.png", "kuva2.png"]);
    expect(o.can.cancel).toBe(false); // part has already arrived

    // The warehouse sees the photos; the next shipment cannot exceed what is left.
    const photo = await warehouseOrderService.receiptPhoto(store, o.shipments[0].photos[0].id);
    expect(photo.contentType).toBe("image/png");
    expect((await warehouseOrderService.get(store, id)).can.ship).toBe(true);
    await expect(warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "41" }, { lineId: tr, quantity: "10" }] })).rejects.toBeInstanceOf(ValidationError);
    const second = await warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "40" }, { lineId: tr, quantity: "10" }] });
    expect(second).toMatchObject({ shipment: 2, final: true }); // nothing left → last one

    // A shortage in the second shipment still needs a note; then the order is received.
    await expect(warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "38" }, { lineId: tr, quantity: "10" }] })).rejects.toBeInstanceOf(ValidationError);
    expect((await warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "38", note: "2 m vaurioitunut" }, { lineId: tr, quantity: "10" }] })).status).toBe("RECEIVED");
    o = await warehouseOrderService.get(supervisor, id);
    expect(o.lines.find((l) => l.id === c)).toMatchObject({ shippedQty: "100", receivedQty: "98" });
    expect(o.shipments.map((s) => [s.number, s.receivedAt !== null])).toEqual([[1, true], [2, true]]);
    expect(o.shortages).toEqual([c]);

    // Shipments and photos are evidence: the database refuses changes.
    await expect(db.warehouseShipmentLine.updateMany({ where: { orderId: id }, data: { shippedQty: 1 } })).rejects.toThrow(/cannot change/);
    await expect(db.warehouseReceiptPhoto.deleteMany({ where: { shipmentId: o.shipments[0].id } })).rejects.toThrow(/append-only/);
  });

  it("a last shipment marked final closes the order; otherwise the rest can be closed with a reason", async () => {
    const a = await confirmed("10", "4");
    await warehouseOrderService.ship(store, a.id, { final: "on", lines: [{ lineId: a.c, quantity: "5" }, { lineId: a.tr, quantity: "4" }] });
    expect((await warehouseOrderService.receive(supervisor, a.id, { lines: [{ lineId: a.c, quantity: "5" }, { lineId: a.tr, quantity: "4" }] })).status).toBe("RECEIVED");

    const b = await confirmed("10", "4");
    await warehouseOrderService.ship(store, b.id, { lines: [{ lineId: b.c, quantity: "5" }, { lineId: b.tr, quantity: "0" }] });
    await warehouseOrderService.receive(supervisor, b.id, { lines: [{ lineId: b.c, quantity: "5" }] });
    // The site does not close it; the warehouse (or the logistics manager) does, saying why.
    await expect(warehouseOrderService.closeRemainder(supervisor, b.id, { note: "Ei tarvita" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseOrderService.closeRemainder(store, b.id, { note: "" })).rejects.toBeInstanceOf(ValidationError);
    expect((await warehouseOrderService.closeRemainder(store, b.id, { note: "Hyllyt loppuneet" })).status).toBe("RECEIVED");
    const audit = await db.auditEvent.findFirstOrThrow({ where: { entityId: b.id, action: "warehouse_order.close_remainder" } });
    expect(JSON.stringify(audit.after)).toContain(b.tr);
  });

  it("the site adds more photos to a received shipment; others cannot, and a photo must be an image", async () => {
    const { id, c, tr } = await confirmed("3", "1");
    await warehouseOrderService.ship(store, id, { lines: [{ lineId: c, quantity: "3" }, { lineId: tr, quantity: "1" }] });
    await warehouseOrderService.receive(supervisor, id, { lines: [{ lineId: c, quantity: "3" }, { lineId: tr, quantity: "1" }] });
    const shipmentId = (await warehouseOrderService.get(supervisor, id)).shipments[0].id;
    expect((await warehouseOrderService.addReceiptPhotos(supervisor, shipmentId, [png(9)])).ids).toHaveLength(1);
    await expect(warehouseOrderService.addReceiptPhotos(store, shipmentId, [png(8)])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(warehouseOrderService.addReceiptPhotos(employee, shipmentId, [png(8)])).rejects.toBeInstanceOf(NotFoundError);
    await expect(warehouseOrderService.addReceiptPhotos(supervisor, shipmentId, [{ fileName: "x.pdf", bytes: new TextEncoder().encode("%PDF-1.4") }])).rejects.toBeInstanceOf(ValidationError);
    await expect(warehouseOrderService.addReceiptPhotos(supervisor, shipmentId, Array.from({ length: 10 }, (_, i) => png(i)))).rejects.toMatchObject({ fieldErrors: { photos: ["warehouse.tooManyPhotos"] } });
  });
});
