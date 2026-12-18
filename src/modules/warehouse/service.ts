import { v7 as uuidv7 } from "uuid";
import { readClient, runInTransaction, isCheckViolation, isUniqueViolation, type Prisma } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { writeAudit } from "@/platform/audit";
import { parseInput } from "@/platform/http/validation";
import { canAccessProject, projectIdsWithPermission, projectPermissions, type RequestContext } from "@/platform/authz";
import { WarehouseRepo } from "./repo";
import { notifyOrderStep } from "./notify";
import { materialBatchService } from "@/modules/lifting/material.service";
import { deliveryService } from "@/modules/logistics/logistics.service";
import { getStorage } from "@/platform/storage";
import { checkRateLimit, RATE_LIMITS } from "@/platform/ratelimit";
import { sha256Hex } from "@/modules/documents/versioning";
import { validateHrFile } from "@/modules/hr/files.service";
import { addQty, canStep, checkLineQuantities, CLOSED_STATUSES, fromMilli, nextStatus, OPEN_STATUSES, orderCode, receiptStatus, remainingToShip, shortages, toMilli, type OrderStatus, type OrderStep } from "./rules";
import {
  confirmSchema,
  decisionSchema,
  gateSlotSchema,
  itemSchema,
  orderListSchema,
  orderSchema,
  reasonSchema,
  receiveSchema,
  shipSchema,
  stockMovementSchema,
  warehouseSchema,
  warehouseUpdateSchema,
  type ConfirmInput,
  type DecisionInput,
  type GateSlotInput,
  type ItemInput,
  type OrderInput,
  type OrderListInput,
  type ReasonInput,
  type ReceiveInput,
  type ShipInput,
  type StockMovementInput,
  type WarehouseInput,
  type WarehouseUpdateInput,
} from "./schemas";

/**
 * Warehouse orders from the customer's warehouse (docs/adr/0038-warehouse-orders.md).
 *
 * The site orders items (`warehouse.order`), the logistics manager approves
 * (`warehouse.approve`), the customer's warehouse confirms quantities and a
 * delivery date and ships (`portal.warehouse`, an external role), and the
 * site acknowledges receipt line by line. Shipping takes the items out of
 * the warehouse's stock. `warehouse.manage` sets up warehouses and may act
 * for a warehouse that does not use the system. No prices.
 */
export type WarehouseCaps = { view: boolean; order: boolean; approve: boolean; manage: boolean; warehouse: boolean };

export function warehouseCaps(ctx: RequestContext, projectId: string): WarehouseCaps {
  const p = projectPermissions(ctx, projectId);
  const manage = p.has("warehouse.manage");
  return {
    view: p.has("warehouse.view") || p.has("portal.warehouse"),
    order: p.has("warehouse.order"),
    approve: p.has("warehouse.approve"),
    manage,
    // Acts for the warehouse: confirms, ships and keeps the stock.
    warehouse: p.has("portal.warehouse") || manage,
  };
}

/** Not visible → 404; visible without the capability → 403. */
function requireCap(ctx: RequestContext, projectId: string, cap: keyof WarehouseCaps) {
  if (!canAccessProject(ctx, projectId)) throw new NotFoundError();
  const c = warehouseCaps(ctx, projectId);
  if (!c.view) throw new NotFoundError();
  if (!c[cap]) throw new ForbiddenError(`Missing warehouse capability ${cap}`);
  return c;
}

/** Projects whose warehouses the member sees (undefined = all). */
export function visibleWarehouseProjects(ctx: RequestContext): string[] | undefined {
  const a = projectIdsWithPermission(ctx, "warehouse.view");
  const b = projectIdsWithPermission(ctx, "portal.warehouse");
  if (a === undefined || b === undefined) return undefined;
  return [...new Set([...a, ...b])];
}

const q = (d: Prisma.Decimal | null | undefined) => (d == null ? null : d.toString());

async function loadWarehouse(repo: WarehouseRepo, ctx: RequestContext, id: string, cap: keyof WarehouseCaps) {
  const w = await repo.findWarehouse(id);
  if (!w) throw new NotFoundError();
  return { warehouse: w, can: requireCap(ctx, w.projectId, cap) };
}

async function loadItem(repo: WarehouseRepo, ctx: RequestContext, id: string, cap: keyof WarehouseCaps) {
  const item = await repo.findItem(id);
  if (!item || item.warehouse.archivedAt) throw new NotFoundError();
  return { item, can: requireCap(ctx, item.warehouse.projectId, cap) };
}

async function loadOrder(repo: WarehouseRepo, ctx: RequestContext, id: string, cap: keyof WarehouseCaps) {
  const order = await repo.findOrder(id);
  if (!order) throw new NotFoundError();
  const can = requireCap(ctx, order.projectId, "view");
  // Drafts belong to the site; the warehouse sees an order once it is sent.
  if (order.status === "DRAFT" && !can.order && !can.approve && !can.manage) throw new NotFoundError();
  if (!can[cap]) throw new ForbiddenError(`Missing warehouse capability ${cap}`);
  return { order, can };
}

function requireStep(status: string, step: OrderStep) {
  if (!canStep(status as OrderStatus, step)) throw new ValidationError({ _form: ["warehouse.wrongStatus"] }, `Cannot ${step} an order in ${status}`);
  return nextStatus(status as OrderStatus, step)!;
}

function lineErrors(errors: Record<string, string>) {
  if (Object.keys(errors).length) throw new ValidationError(Object.fromEntries(Object.entries(errors).map(([id, e]) => [`lines.${id}`, [e]])));
}

/** What a person may do with an order now. */
function orderActions(status: OrderStatus, can: WarehouseCaps) {
  return {
    edit: status === "DRAFT" && can.order,
    submit: canStep(status, "submit") && can.order,
    approve: canStep(status, "approve") && can.approve,
    reject: canStep(status, "reject") && can.approve,
    confirm: canStep(status, "confirm") && can.warehouse,
    decline: canStep(status, "decline") && can.warehouse,
    ship: canStep(status, "ship") && can.warehouse,
    receive: canStep(status, "receive") && can.order,
    // The rest of a partly delivered order will not come: the warehouse or the logistics manager closes it.
    closeRemainder: canStep(status, "closeRemainder") && (can.warehouse || can.approve),
    // The site cancels its own unsent or waiting order; the logistics manager until the goods leave.
    cancel: canStep(status, "cancel") && (can.approve || (can.order && (status === "DRAFT" || status === "SUBMITTED"))),
  };
}

type LoadedOrder = NonNullable<Awaited<ReturnType<WarehouseRepo["findOrder"]>>>;

/** The shipment waiting for the site's receipt (at most one at a time). */
const openShipment = (order: LoadedOrder) => order.shipments.find((sh) => !sh.receivedAt) ?? null;

function viewOrder(ctx: RequestContext, order: LoadedOrder, can: WarehouseCaps) {
  const status = order.status as OrderStatus;
  const remaining = remainingToShip(order.lines);
  const lineById = new Map(order.lines.map((l) => [l.id, l]));
  return {
    id: order.id,
    code: orderCode(order.number),
    projectId: order.projectId,
    project: order.site.project,
    site: { id: order.site.id, name: order.site.name },
    warehouse: order.warehouse,
    status,
    neededBy: order.neededBy,
    deliveryDate: order.deliveryDate,
    note: order.note,
    decisionNote: order.decisionNote,
    warehouseNote: order.warehouseNote,
    receiptNote: order.receiptNote,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    approvedAt: order.approvedAt,
    confirmedAt: order.confirmedAt,
    shippedAt: order.shippedAt,
    receivedAt: order.receivedAt,
    closedAt: order.closedAt,
    lines: order.lines.map((l) => ({
      id: l.id,
      item: { id: l.item.id, code: l.item.code, name: l.item.name, unit: l.item.unit },
      // The stock is shown to those who act for the warehouse.
      balance: can.warehouse ? q(l.item.balance) : null,
      requestedQty: q(l.requestedQty)!,
      confirmedQty: q(l.confirmedQty),
      shippedQty: q(l.shippedQty),
      receivedQty: q(l.receivedQty),
      // Confirmed but not shipped yet (null before the warehouse confirms).
      remainingQty: l.confirmedQty == null ? null : fromMilli(remaining.get(l.id) ?? 0),
      receiptNote: l.receiptNote,
    })),
    shipments: order.shipments.map((sh) => ({
      id: sh.id,
      number: sh.number,
      isFinal: sh.isFinal,
      note: sh.note,
      shippedAt: sh.shippedAt,
      receivedAt: sh.receivedAt,
      receiptNote: sh.receiptNote,
      lines: sh.lines
        .map((sl) => ({ sl, line: lineById.get(sl.orderLineId)! }))
        .sort((a, b) => a.line.position - b.line.position)
        .map(({ sl, line }) => ({
          id: sl.id,
          orderLineId: sl.orderLineId,
          item: { code: line.item.code, name: line.item.name, unit: line.item.unit },
          shippedQty: q(sl.shippedQty)!,
          receivedQty: q(sl.receivedQty),
          note: sl.note,
        })),
      delivery: deliveryView(sh.delivery),
      photos: sh.photos.map((p) => ({ id: p.id, fileName: p.fileName, createdAt: p.createdAt })),
      // The site adds photos of an arrived shipment (damage, packing slip).
      canAddPhotos: can.order && sh.photos.length < MAX_PHOTOS,
    })),
    // The slot booked for the next arrival (moved to the shipment when it is shipped).
    delivery: deliveryView(order.delivery),
    shortages: shortages(order.lines),
    can: {
      ...orderActions(status, can),
      createBatches: can.order && projectPermissions(ctx, order.projectId).has("material.manage"),
      // The logistics manager books each arrival once the warehouse has confirmed the date.
      bookGateSlot: gateSlotTarget(order) !== null && can.approve && projectPermissions(ctx, order.projectId).has("delivery.manage"),
    },
    // A later shipment needs its own arrival date; the first one comes on the confirmed date.
    gateSlotNeedsDate: gateSlotTarget(order)?.first === false,
  };
}

type DeliveryRow = { id: string; slotStart: Date; slotEnd: Date; status: string; gate: { name: string } } | null;
const deliveryView = (d: DeliveryRow) => (d ? { id: d.id, slotStart: d.slotStart, slotEnd: d.slotEnd, status: d.status, gate: d.gate.name } : null);

/**
 * Which arrival a gate slot would be booked for: the shipment on its way
 * (shipped, not yet received) or, when none is, the next shipment. Null when
 * the order takes no slot now (not confirmed, closed, or already booked).
 */
function gateSlotTarget(order: LoadedOrder): { shipment: LoadedOrder["shipments"][number] | null; first: boolean } | null {
  if (!(order.status === "CONFIRMED" || order.status === "SHIPPED" || order.status === "PARTIAL") || !order.deliveryDate) return null;
  const open = openShipment(order);
  if (open) return open.deliveryId ? null : { shipment: open, first: open.number === 1 };
  return order.deliveryId ? null : { shipment: null, first: order.shipments.length === 0 };
}

/** Photos per shipment. */
const MAX_PHOTOS = 10;

type Photo = { fileName: string; bytes: Uint8Array };

/** Validates and stores receipt photos before the transaction (an orphan object is never referenced). */
async function storePhotos(ctx: RequestContext, orderId: string, photos: readonly Photo[]) {
  const stored = [];
  for (const photo of photos) {
    checkRateLimit(RATE_LIMITS.upload, ctx.user.id);
    const { fileName, contentType } = validateHrFile(photo, true);
    const id = uuidv7();
    const storageKey = `companies/${ctx.company.id}/warehouse/orders/${orderId}/receipts/${id}`;
    await getStorage().put(storageKey, photo.bytes, contentType);
    stored.push({ id, fileName, contentType, sizeBytes: BigInt(photo.bytes.byteLength), sha256: sha256Hex(photo.bytes), storageKey });
  }
  return stored;
}

/** Checks the site and warehouse of an order and that every item belongs to the warehouse. */
async function checkOrderTargets(repo: WarehouseRepo, ctx: RequestContext, data: { siteId: string; warehouseId: string; lines: { itemId: string }[] }) {
  const site = await repo.findSite(data.siteId);
  if (!site) throw new NotFoundError();
  requireCap(ctx, site.projectId, "order");
  const w = await repo.findWarehouse(data.warehouseId);
  if (!w || w.projectId !== site.projectId) throw new ValidationError({ warehouseId: ["warehouse.otherProject"] });
  const items = await repo.items(w.id);
  const missing = data.lines.filter((l) => !items.some((i) => i.id === l.itemId));
  if (missing.length) throw new ValidationError({ lines: ["warehouse.unknownItem"] });
  return { site, warehouse: w };
}

function mapStockError(e: unknown): never {
  if (isCheckViolation(e, "warehouse_items_balance")) throw new ValidationError({ _form: ["warehouse.insufficientStock"] });
  throw e;
}

export const warehouseService = {
  /** Warehouses the member sees, with item and open-order counts. */
  async list(ctx: RequestContext, input: { projectId?: string | null } = {}) {
    const ids = visibleWarehouseProjects(ctx);
    if (ids && ids.length === 0) return [];
    const scope = input.projectId ? (ids && !ids.includes(input.projectId) ? [] : [input.projectId]) : ids;
    const rows = await new WarehouseRepo(readClient(), ctx.company.id).warehouses(scope);
    return rows.map((w) => ({
      id: w.id,
      projectId: w.projectId,
      project: w.project,
      name: w.name,
      ownerName: w.ownerName,
      address: w.address,
      itemCount: w._count.items,
      openOrders: w._count.orders,
      can: warehouseCaps(ctx, w.projectId),
    }));
  },

  /** A warehouse with its items and stock balances. */
  async get(ctx: RequestContext, warehouseId: string) {
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const { warehouse, can } = await loadWarehouse(repo, ctx, warehouseId, "view");
    const items = await repo.items(warehouse.id);
    return {
      id: warehouse.id,
      projectId: warehouse.projectId,
      project: warehouse.project,
      name: warehouse.name,
      ownerName: warehouse.ownerName,
      address: warehouse.address,
      notes: warehouse.notes,
      items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, balance: q(i.balance)!, notes: i.notes })),
      can,
    };
  },

  async create(ctx: RequestContext, input: WarehouseInput) {
    const data = parseInput(warehouseSchema, input);
    requireCap(ctx, data.projectId, "manage");
    return runInTransaction(async (tx) => {
      const project = await tx.project.findFirst({ where: { id: data.projectId, companyId: ctx.company.id, archivedAt: null }, select: { id: true } });
      if (!project) throw new NotFoundError();
      const w = await new WarehouseRepo(tx, ctx.company.id).createWarehouse({ ...data, createdById: ctx.user.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse.create", entityType: "warehouse", entityId: w.id, after: { projectId: w.projectId, name: w.name, ownerName: w.ownerName } });
      return { id: w.id };
    });
  },

  async update(ctx: RequestContext, warehouseId: string, input: WarehouseUpdateInput) {
    const data = parseInput(warehouseUpdateSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { warehouse } = await loadWarehouse(repo, ctx, warehouseId, "manage");
      await repo.updateWarehouse(warehouse.id, { ...data, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, {
        action: "warehouse.update",
        entityType: "warehouse",
        entityId: warehouse.id,
        before: { name: warehouse.name, ownerName: warehouse.ownerName, address: warehouse.address, notes: warehouse.notes },
        after: data,
        diff: true,
      });
      return { id: warehouse.id };
    });
  },

  /** Archives a warehouse that has no open orders. */
  async archive(ctx: RequestContext, warehouseId: string) {
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { warehouse } = await loadWarehouse(repo, ctx, warehouseId, "manage");
      if ((await repo.openOrderCount(warehouse.id)) > 0) throw new ValidationError({ _form: ["warehouse.hasOpenOrders"] });
      await repo.updateWarehouse(warehouse.id, { archivedAt: new Date(), updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse.archive", entityType: "warehouse", entityId: warehouse.id, before: { name: warehouse.name } });
      return { id: warehouse.id };
    });
  },
};

export const warehouseItemService = {
  /** A new item (nimike) of a warehouse; the stock starts at zero. */
  async create(ctx: RequestContext, warehouseId: string, input: ItemInput) {
    const data = parseInput(itemSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { warehouse } = await loadWarehouse(repo, ctx, warehouseId, "warehouse");
      try {
        const item = await repo.createItem({ projectId: warehouse.projectId, warehouseId: warehouse.id, ...data, createdById: ctx.user.id, updatedById: ctx.user.id });
        await writeAudit(tx, ctx, { action: "warehouse_item.create", entityType: "warehouse_item", entityId: item.id, after: { warehouseId: warehouse.id, code: item.code, name: item.name, unit: item.unit } });
        return { id: item.id };
      } catch (e) {
        if (isUniqueViolation(e) || (e instanceof Error && e.message.includes("warehouse_items_code_active"))) throw new ConflictError("Item code in use", "code");
        throw e;
      }
    });
  },

  async update(ctx: RequestContext, itemId: string, input: ItemInput) {
    const data = parseInput(itemSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { item } = await loadItem(repo, ctx, itemId, "warehouse");
      try {
        await repo.updateItem(item.id, { ...data, updatedById: ctx.user.id });
      } catch (e) {
        if (isUniqueViolation(e) || (e instanceof Error && e.message.includes("warehouse_items_code_active"))) throw new ConflictError("Item code in use", "code");
        throw e;
      }
      await writeAudit(tx, ctx, { action: "warehouse_item.update", entityType: "warehouse_item", entityId: item.id, before: { code: item.code, name: item.name, unit: item.unit, notes: item.notes }, after: data, diff: true });
      return { id: item.id };
    });
  },

  /** Archives an empty item that no open order uses. */
  async archive(ctx: RequestContext, itemId: string) {
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { item } = await loadItem(repo, ctx, itemId, "warehouse");
      if (Number(item.balance) !== 0) throw new ValidationError({ _form: ["warehouse.itemHasStock"] });
      if ((await repo.openLinesOfItem(item.id)) > 0) throw new ValidationError({ _form: ["warehouse.itemOnOpenOrder"] });
      await repo.updateItem(item.id, { archivedAt: new Date(), updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_item.archive", entityType: "warehouse_item", entityId: item.id, before: { code: item.code, name: item.name } });
      return { id: item.id };
    });
  },

  /** Goods into the warehouse (RECEIPT) or an inventory correction (ADJUSTMENT, with a reason). */
  async recordMovement(ctx: RequestContext, itemId: string, input: StockMovementInput) {
    const data = parseInput(stockMovementSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { item } = await loadItem(repo, ctx, itemId, "warehouse");
      const m = await repo.addMovement({ warehouseId: item.warehouseId, itemId: item.id, kind: data.kind, quantity: data.quantity, note: data.note, movedById: ctx.user.id }).catch(mapStockError);
      await writeAudit(tx, ctx, { action: "warehouse_stock.movement", entityType: "warehouse_item", entityId: item.id, after: { kind: data.kind, quantity: data.quantity, note: data.note, movementId: m.id } });
      const after = await tx.warehouseItem.findFirstOrThrow({ where: { id: item.id, companyId: ctx.company.id }, select: { balance: true } });
      return { id: m.id, balance: after.balance.toString() };
    });
  },

  /** The latest stock movements of an item. */
  async movements(ctx: RequestContext, itemId: string) {
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const { item } = await loadItem(repo, ctx, itemId, "view");
    const rows = await repo.movements(item.id);
    return rows.map((m) => ({ id: m.id, kind: m.kind, quantity: m.quantity.toString(), orderId: m.orderId, note: m.note, movedAt: m.movedAt }));
  },
};

export const warehouseOrderService = {
  /** Orders the member sees; open ones by default. */
  async list(ctx: RequestContext, input: OrderListInput = {}) {
    const data = parseInput(orderListSchema, input);
    const ids = visibleWarehouseProjects(ctx);
    if (ids && ids.length === 0) return [];
    const scope = data.projectId ? (ids && !ids.includes(data.projectId) ? [] : [data.projectId]) : ids;
    const status: OrderStatus[] | undefined = data.status === "ALL" ? undefined : data.status === "OPEN" ? [...OPEN_STATUSES] : data.status === "CLOSED" ? [...CLOSED_STATUSES] : [data.status];
    const rows = await new WarehouseRepo(readClient(), ctx.company.id).orders({ ...(scope ? { projectId: { in: scope } } : {}), ...(status ? { status: { in: status } } : {}) });
    return rows
      .map((o) => ({ o, can: warehouseCaps(ctx, o.projectId) }))
      .filter(({ o, can }) => o.status !== "DRAFT" || can.order || can.approve || can.manage)
      .map(({ o, can }) => ({
        id: o.id,
        code: orderCode(o.number),
        projectId: o.projectId,
        status: o.status as OrderStatus,
        site: o.site.name,
        warehouse: o.warehouse.name,
        neededBy: o.neededBy,
        deliveryDate: o.deliveryDate,
        lineCount: o._count.lines,
        createdAt: o.createdAt,
        can: orderActions(o.status as OrderStatus, can),
      }));
  },

  /** Sites the member can order for, with the warehouses and items of each project. */
  async options(ctx: RequestContext) {
    const ids = projectIdsWithPermission(ctx, "warehouse.order");
    if (ids && ids.length === 0) return { sites: [], warehouses: [] };
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const [sites, warehouses] = await Promise.all([repo.sitesForOrdering(ids), repo.warehouses(ids)]);
    const items = await repo.itemsOf(warehouses.map((w) => w.id));
    return {
      sites: sites.map((s) => ({ id: s.id, name: `${s.project.code} · ${s.name}`, projectId: s.projectId })),
      warehouses: warehouses.map((w) => ({
        id: w.id,
        name: w.name,
        projectId: w.projectId,
        items: items.filter((i) => i.warehouseId === w.id).map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit })),
      })),
    };
  },

  async get(ctx: RequestContext, orderId: string) {
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const { order, can } = await loadOrder(repo, ctx, orderId, "view");
    return viewOrder(ctx, order, can);
  },

  /** A new draft order of a site. */
  async create(ctx: RequestContext, input: OrderInput) {
    const data = parseInput(orderSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { site, warehouse } = await checkOrderTargets(repo, ctx, data);
      const number = await repo.nextOrderNumber();
      const order = await repo.createOrder({ projectId: site.projectId, siteId: site.id, warehouseId: warehouse.id, number, neededBy: data.neededBy, note: data.note, createdById: ctx.user.id, updatedById: ctx.user.id });
      await repo.replaceLines(order.id, warehouse.id, data.lines);
      await writeAudit(tx, ctx, { action: "warehouse_order.create", entityType: "warehouse_order", entityId: order.id, after: { code: orderCode(number), siteId: site.id, warehouseId: warehouse.id, lines: data.lines } });
      return { id: order.id, code: orderCode(number) };
    });
  },

  /** Changes a draft (its site, warehouse, date, note and lines). */
  async update(ctx: RequestContext, orderId: string, input: OrderInput) {
    const data = parseInput(orderSchema, input);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order } = await loadOrder(repo, ctx, orderId, "order");
      if (order.status !== "DRAFT") throw new ValidationError({ _form: ["warehouse.wrongStatus"] });
      const { site, warehouse } = await checkOrderTargets(repo, ctx, data);
      // Lines first: they belong to the order's current warehouse.
      await repo.replaceLines(order.id, order.warehouseId, []);
      await repo.updateOrder(order.id, { projectId: site.projectId, siteId: site.id, warehouseId: warehouse.id, neededBy: data.neededBy, note: data.note, updatedById: ctx.user.id });
      await repo.replaceLines(order.id, warehouse.id, data.lines);
      await writeAudit(tx, ctx, {
        action: "warehouse_order.update",
        entityType: "warehouse_order",
        entityId: order.id,
        before: { siteId: order.siteId, warehouseId: order.warehouseId, lines: order.lines.map((l) => ({ itemId: l.itemId, quantity: l.requestedQty.toString() })) },
        after: { siteId: site.id, warehouseId: warehouse.id, lines: data.lines },
      });
      return { id: order.id };
    });
  },

  async submit(ctx: RequestContext, orderId: string) {
    return step(ctx, orderId, "submit", "order", {}, (o, now) => ({ submittedAt: now, submittedById: ctx.user.id, ...(o.lines.length ? {} : fail("warehouse.noLines")) }));
  },

  /** The logistics manager approves the order for the warehouse. */
  async approve(ctx: RequestContext, orderId: string, input: DecisionInput = {}) {
    const { note } = parseInput(decisionSchema, input);
    return step(ctx, orderId, "approve", "approve", { note }, (_, now) => ({ approvedAt: now, approvedById: ctx.user.id, decisionNote: note }));
  },

  async reject(ctx: RequestContext, orderId: string, input: ReasonInput) {
    const { note } = parseInput(reasonSchema, input);
    return step(ctx, orderId, "reject", "approve", { note }, (_, now) => ({ closedAt: now, closedById: ctx.user.id, decisionNote: note }));
  },

  /** The warehouse confirms what it can deliver and when (the "quote", without prices). */
  async confirm(ctx: RequestContext, orderId: string, input: ConfirmInput) {
    const data = parseInput(confirmSchema, input);
    const result = await runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order } = await loadOrder(repo, ctx, orderId, "warehouse");
      const to = requireStep(order.status, "confirm");
      lineErrors(checkLineQuantities(order.lines.map((l) => ({ id: l.id, limit: l.requestedQty })), data.lines));
      for (const l of data.lines) await repo.updateLine(l.lineId, { confirmedQty: l.quantity });
      const now = new Date();
      await repo.updateOrder(order.id, { status: to, deliveryDate: data.deliveryDate, warehouseNote: data.note, confirmedAt: now, confirmedById: ctx.user.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_order.confirm", entityType: "warehouse_order", entityId: order.id, before: { status: order.status }, after: { status: to, deliveryDate: data.deliveryDate, lines: data.lines, note: data.note } });
      return { id: order.id, status: to };
    });
    await notifyOrderStep(ctx, orderId, "confirm");
    return result;
  },

  /** The warehouse cannot deliver the order at all. */
  async decline(ctx: RequestContext, orderId: string, input: ReasonInput) {
    const { note } = parseInput(reasonSchema, input);
    return step(ctx, orderId, "decline", "warehouse", { note }, (_, now) => ({ closedAt: now, closedById: ctx.user.id, warehouseNote: note }));
  },

  /** The goods leave the warehouse: shipped quantities are taken out of stock. */
  async ship(ctx: RequestContext, orderId: string, input: ShipInput) {
    const data = parseInput(shipSchema, input);
    const result = await runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order } = await loadOrder(repo, ctx, orderId, "warehouse");
      const to = requireStep(order.status, "ship");
      // Each shipment carries at most what is still to ship of the confirmed quantity.
      const remaining = remainingToShip(order.lines);
      lineErrors(checkLineQuantities(order.lines.map((l) => ({ id: l.id, limit: fromMilli(remaining.get(l.id) ?? 0) })), data.lines));
      const sent = data.lines.filter((l) => Number(l.quantity) > 0);
      if (sent.length === 0) throw new ValidationError({ _form: ["warehouse.nothingToShip"] });
      const now = new Date();
      const code = orderCode(order.number);
      const number = order.shipments.length + 1;
      // Nothing left after this shipment → it is the last one in any case.
      const leftAfter = order.lines.some((l) => (remaining.get(l.id) ?? 0) > toMilli(sent.find((x) => x.lineId === l.id)?.quantity ?? "0"));
      const isFinal = data.final || !leftAfter;
      // The slot booked for this arrival goes with the shipment, so the next one can be booked.
      const shipment = await repo.createShipment({ warehouseId: order.warehouseId, orderId: order.id, number, isFinal, note: data.note, shippedAt: now, shippedById: ctx.user.id, deliveryId: order.deliveryId });
      await repo.createShipmentLines(order.id, shipment.id, sent.map((l) => ({ orderLineId: l.lineId, shippedQty: l.quantity })));
      for (const l of sent) {
        const line = order.lines.find((x) => x.id === l.lineId)!;
        await repo.updateLine(l.lineId, { shippedQty: addQty(line.shippedQty, l.quantity) });
        await repo.addMovement({ warehouseId: order.warehouseId, itemId: line.itemId, kind: "ISSUE", quantity: `-${l.quantity}`, orderId: order.id, note: number > 1 ? `${code}/${number}` : code, movedById: ctx.user.id }).catch(mapStockError);
      }
      await repo.updateOrder(order.id, { status: to, warehouseNote: data.note ?? order.warehouseNote, deliveryId: null, shippedAt: now, shippedById: ctx.user.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_order.ship", entityType: "warehouse_order", entityId: order.id, before: { status: order.status }, after: { status: to, shipment: number, final: isFinal, lines: sent, note: data.note } });
      return { id: order.id, status: to, shipmentId: shipment.id, shipment: number, final: isFinal };
    });
    await notifyOrderStep(ctx, orderId, "ship");
    return result;
  },

  /**
   * The site acknowledges what arrived in the latest shipment, line by line;
   * a shortage needs a note. Photos of the arrival may come with it. When
   * something confirmed is still to come the order becomes PARTIAL.
   */
  async receive(ctx: RequestContext, orderId: string, input: ReceiveInput, photos: readonly Photo[] = []) {
    const data = parseInput(receiveSchema, input);
    if (photos.length > MAX_PHOTOS) throw new ValidationError({ photos: ["warehouse.tooManyPhotos"] });
    {
      // Access first, so nothing is stored for someone who may not receive.
      const { order } = await loadOrder(new WarehouseRepo(readClient(), ctx.company.id), ctx, orderId, "order");
      requireStep(order.status, "receive");
    }
    const stored = await storePhotos(ctx, orderId, photos);
    const batch: { target: { siteId: string; code: string; lines: { position: number; code: string; name: string; unit: string; quantity: string }[] } | null } = { target: null };
    const result = await runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order } = await loadOrder(repo, ctx, orderId, "order");
      requireStep(order.status, "receive");
      const shipment = openShipment(order);
      if (!shipment) throw new ValidationError({ _form: ["warehouse.wrongStatus"] });
      // Every line of this shipment is acknowledged against what it carried.
      const errors: Record<string, string> = checkLineQuantities(shipment.lines.map((sl) => ({ id: sl.orderLineId, limit: sl.shippedQty })), data.lines);
      for (const l of data.lines) {
        const sl = shipment.lines.find((x) => x.orderLineId === l.lineId);
        if (sl && !errors[l.lineId] && Number(l.quantity) < Number(sl.shippedQty) && !l.note) errors[l.lineId] = "warehouse.shortageNote";
      }
      lineErrors(errors);
      if (data.createBatches && !projectPermissions(ctx, order.projectId).has("material.manage")) throw new ForbiddenError("Missing permission material.manage");
      for (const l of data.lines) {
        const sl = shipment.lines.find((x) => x.orderLineId === l.lineId)!;
        const line = order.lines.find((x) => x.id === l.lineId)!;
        await repo.updateShipmentLine(sl.id, { receivedQty: l.quantity, note: l.note });
        await repo.updateLine(l.lineId, { receivedQty: addQty(line.receivedQty, l.quantity), ...(l.note ? { receiptNote: l.note } : {}) });
      }
      // Batch codes allow only letters, digits, "." "_" "-": VT-0042-T2-1 for the second shipment.
      const code = shipment.number > 1 ? `${orderCode(order.number)}-T${shipment.number}` : orderCode(order.number);
      if (data.createBatches) {
        batch.target = {
          siteId: order.siteId,
          code,
          lines: order.lines.map((x) => ({ position: x.position, code: x.item.code, name: x.item.name, unit: x.item.unit, quantity: data.lines.find((d) => d.lineId === x.id)?.quantity ?? "0" })).filter((x) => Number(x.quantity) > 0),
        };
      }
      const now = new Date();
      for (const p of stored) await repo.createPhoto({ ...p, shipmentId: shipment.id, createdById: ctx.user.id });
      await repo.updateShipment(shipment.id, { receivedAt: now, receivedById: ctx.user.id, receiptNote: data.note });
      // The running totals already include this shipment's shipped quantities.
      const to = receiptStatus(shipment.isFinal, order.lines);
      await repo.updateOrder(order.id, {
        status: to,
        receiptNote: data.note ?? order.receiptNote,
        receivedAt: now,
        receivedById: ctx.user.id,
        ...(to === "RECEIVED" ? { closedAt: now, closedById: ctx.user.id } : {}),
        updatedById: ctx.user.id,
      });
      await writeAudit(tx, ctx, { action: "warehouse_order.receive", entityType: "warehouse_order", entityId: order.id, before: { status: order.status }, after: { status: to, shipment: shipment.number, lines: data.lines, note: data.note, photos: stored.length } });
      return { id: order.id, status: to as OrderStatus };
    });
    await notifyOrderStep(ctx, orderId, "receive");
    // Received lines become material batches on the site (V5), one per line.
    let batches = 0;
    const target = batch.target;
    if (target) {
      for (const l of target.lines) {
        // Batches keep one decimal; the warehouse quantity is exact in the order.
        const quantity = String(Math.max(0.1, Math.round(Number(l.quantity) * 10) / 10));
        await materialBatchService.create(ctx, { siteId: target.siteId, code: `${target.code}-${l.position}`, material: `${l.code} ${l.name}`, quantity, unit: l.unit, notes: target.code });
        batches += 1;
      }
    }
    return { ...result, batches };
  },

  /**
   * Books a gate slot for the next arrival of a confirmed order: a normal
   * delivery in the site's gate schedule (gate hours and overlaps checked by
   * the delivery service). The first arrival comes on the confirmed delivery
   * date; a later shipment of a partly delivered order needs its own date.
   * A slot for a shipment on its way is linked to that shipment, otherwise to
   * the order until the next shipment leaves.
   */
  async bookGateSlot(ctx: RequestContext, orderId: string, input: GateSlotInput) {
    const data = parseInput(gateSlotSchema, input);
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const { order } = await loadOrder(repo, ctx, orderId, "approve");
    const target = gateSlotTarget(order);
    if (!target) {
      const booked = (order.status === "CONFIRMED" || order.status === "SHIPPED" || order.status === "PARTIAL") && !!order.deliveryDate;
      throw new ValidationError({ _form: [booked ? "warehouse.slotAlreadyBooked" : "warehouse.wrongStatus"] });
    }
    const date = target.first ? (data.date ?? order.deliveryDate!) : data.date;
    if (!date) throw new ValidationError({ date: ["validation.required"] });
    const number = target.shipment?.number ?? order.shipments.length + 1;
    const code = number > 1 ? `${orderCode(order.number)}/${number}` : orderCode(order.number);
    const fmt = (v: { toString(): string }, unit: string, itemCode: string) => `${itemCode} ${v.toString().replace(".", ",")} ${unit}`;
    // What arrives: the shipment's lines, or what is still to ship.
    const remaining = remainingToShip(order.lines);
    const parts = target.shipment
      ? target.shipment.lines.map((sl) => {
          const l = order.lines.find((x) => x.id === sl.orderLineId)!;
          return fmt(sl.shippedQty, l.item.unit, l.item.code);
        })
      : order.lines.filter((l) => (remaining.get(l.id) ?? 0) > 0).map((l) => fmt(fromMilli(remaining.get(l.id)!), l.item.unit, l.item.code));
    const delivery = await deliveryService.create(ctx, {
      siteId: order.siteId,
      gateId: data.gateId,
      supplier: [order.warehouse.name, order.warehouse.ownerName].filter(Boolean).join(" / ").slice(0, 120),
      material: `${code}: ${parts.join(", ")}`.slice(0, 200),
      quantity: `${parts.length} riviä`,
      date: date.toISOString().slice(0, 10),
      startTime: data.startTime,
      slots: data.slots,
      notes: code,
    });
    return runInTransaction(async (tx) => {
      const w = new WarehouseRepo(tx, ctx.company.id);
      if (target.shipment) await w.updateShipment(target.shipment.id, { deliveryId: delivery.id });
      else await w.updateOrder(order.id, { deliveryId: delivery.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_order.gate_slot", entityType: "warehouse_order", entityId: order.id, after: { deliveryId: delivery.id, shipment: number, gateId: data.gateId, date: date.toISOString().slice(0, 10), startTime: data.startTime, slots: data.slots } });
      return { id: order.id, deliveryId: delivery.id, shipment: number };
    });
  },

  /**
   * The rest of a partly delivered order will not come (the warehouse has
   * no more, or the site no longer needs it): closes the order as received
   * with what has arrived. Always says why.
   */
  async closeRemainder(ctx: RequestContext, orderId: string, input: ReasonInput) {
    const { note } = parseInput(reasonSchema, input);
    const result = await runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order, can } = await loadOrder(repo, ctx, orderId, "view");
      const to = requireStep(order.status, "closeRemainder");
      if (!orderActions(order.status as OrderStatus, can).closeRemainder) throw new ForbiddenError("Cannot close the rest of this order");
      const now = new Date();
      const remaining = remainingToShip(order.lines);
      await repo.updateOrder(order.id, { status: to, ...(can.warehouse ? { warehouseNote: note } : { decisionNote: note }), closedAt: now, closedById: ctx.user.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, {
        action: "warehouse_order.close_remainder",
        entityType: "warehouse_order",
        entityId: order.id,
        before: { status: order.status },
        after: { status: to, note, notDelivered: order.lines.filter((l) => (remaining.get(l.id) ?? 0) > 0).map((l) => ({ lineId: l.id, quantity: fromMilli(remaining.get(l.id)!) })) },
      });
      return { id: order.id, status: to };
    });
    await notifyOrderStep(ctx, orderId, "closeRemainder");
    return result;
  },

  /** Adds photos to a shipment of the order (the site, also after the receipt). */
  async addReceiptPhotos(ctx: RequestContext, shipmentId: string, photos: readonly Photo[]) {
    if (photos.length === 0) throw new ValidationError({ photos: ["validation.required"] });
    const read = new WarehouseRepo(readClient(), ctx.company.id);
    const shipment = await read.findShipment(shipmentId);
    if (!shipment) throw new NotFoundError();
    await loadOrder(read, ctx, shipment.orderId, "order");
    if (shipment._count.photos + photos.length > MAX_PHOTOS) throw new ValidationError({ photos: ["warehouse.tooManyPhotos"] });
    const stored = await storePhotos(ctx, shipment.orderId, photos);
    return runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      for (const p of stored) await repo.createPhoto({ ...p, shipmentId: shipment.id, createdById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_order.receipt_photo", entityType: "warehouse_order", entityId: shipment.orderId, after: { shipment: shipment.number, photos: stored.map((p) => ({ id: p.id, fileName: p.fileName, sha256: p.sha256 })) } });
      return { ids: stored.map((p) => p.id) };
    });
  },

  /** Authorized receipt photo download (images only, checked on upload). */
  async receiptPhoto(ctx: RequestContext, photoId: string) {
    const repo = new WarehouseRepo(readClient(), ctx.company.id);
    const p = await repo.findPhoto(photoId);
    if (!p) throw new NotFoundError();
    await loadOrder(repo, ctx, p.shipment.orderId, "view");
    const object = await getStorage().get(p.storageKey);
    if (!object) throw new NotFoundError("File missing from storage");
    return { fileName: p.fileName, contentType: p.contentType, body: object.body };
  },

  /** Cancels an order before the goods leave the warehouse. */
  async cancel(ctx: RequestContext, orderId: string, input: ReasonInput) {
    const { note } = parseInput(reasonSchema, input);
    const result = await runInTransaction(async (tx) => {
      const repo = new WarehouseRepo(tx, ctx.company.id);
      const { order, can } = await loadOrder(repo, ctx, orderId, "view");
      const to = requireStep(order.status, "cancel");
      if (!orderActions(order.status as OrderStatus, can).cancel) throw new ForbiddenError("Cannot cancel this order");
      const now = new Date();
      await repo.updateOrder(order.id, { status: to, decisionNote: note, closedAt: now, closedById: ctx.user.id, updatedById: ctx.user.id });
      await writeAudit(tx, ctx, { action: "warehouse_order.cancel", entityType: "warehouse_order", entityId: order.id, before: { status: order.status }, after: { status: to, note } });
      return { id: order.id, status: to };
    });
    await notifyOrderStep(ctx, orderId, "cancel");
    return result;
  },
};

function fail(key: string): never {
  throw new ValidationError({ _form: [key] });
}

/** A status step without line quantities: check, update, audit. */
async function step(
  ctx: RequestContext,
  orderId: string,
  name: OrderStep,
  cap: keyof WarehouseCaps,
  audit: Record<string, unknown>,
  fields: (order: LoadedOrder, now: Date) => Prisma.WarehouseOrderUncheckedUpdateInput,
) {
  const result = await runInTransaction(async (tx) => {
    const repo = new WarehouseRepo(tx, ctx.company.id);
    const { order } = await loadOrder(repo, ctx, orderId, cap);
    const to = requireStep(order.status, name);
    await repo.updateOrder(order.id, { ...fields(order, new Date()), status: to, updatedById: ctx.user.id });
    await writeAudit(tx, ctx, { action: `warehouse_order.${name}`, entityType: "warehouse_order", entityId: order.id, before: { status: order.status }, after: { status: to, ...audit } });
    return { id: order.id, status: to };
  });
  await notifyOrderStep(ctx, orderId, name);
  return result;
}

