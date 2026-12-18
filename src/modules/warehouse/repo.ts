import type { Prisma, Tx } from "@/platform/db";

type Data<T> = Omit<T, "companyId">;

/** Company-scoped repository of warehouses and warehouse orders (ADR 0038): every query carries company_id. */
export class WarehouseRepo {
  constructor(
    readonly tx: Tx,
    readonly companyId: string,
  ) {}

  private get c() {
    return { companyId: this.companyId };
  }

  // ── warehouses ─────────────────────────────────────────────────────
  warehouses(projectIds: string[] | undefined) {
    return this.tx.warehouse.findMany({
      where: { ...this.c, archivedAt: null, project: { archivedAt: null }, ...(projectIds ? { projectId: { in: projectIds } } : {}) },
      include: {
        project: { select: { code: true, name: true } },
        _count: { select: { items: { where: { archivedAt: null } }, orders: { where: { status: { in: ["SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL"] } } } } },
      },
      orderBy: [{ project: { code: "asc" } }, { name: "asc" }],
    });
  }

  findWarehouse(id: string) {
    return this.tx.warehouse.findFirst({ where: { id, ...this.c, archivedAt: null }, include: { project: { select: { code: true, name: true } } } });
  }

  createWarehouse(data: Data<Prisma.WarehouseUncheckedCreateInput>) {
    return this.tx.warehouse.create({ data: { ...data, ...this.c } });
  }

  updateWarehouse(id: string, data: Prisma.WarehouseUncheckedUpdateInput) {
    return this.tx.warehouse.update({ where: { id, companyId: this.companyId }, data });
  }

  openOrderCount(warehouseId: string) {
    return this.tx.warehouseOrder.count({ where: { ...this.c, warehouseId, status: { in: ["DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL"] } } });
  }

  // ── items and stock ────────────────────────────────────────────────
  items(warehouseId: string) {
    return this.tx.warehouseItem.findMany({ where: { ...this.c, warehouseId, archivedAt: null }, orderBy: [{ code: "asc" }] });
  }

  itemsOf(warehouseIds: string[]) {
    return this.tx.warehouseItem.findMany({ where: { ...this.c, warehouseId: { in: warehouseIds }, archivedAt: null }, orderBy: [{ code: "asc" }] });
  }

  findItem(id: string) {
    return this.tx.warehouseItem.findFirst({ where: { id, ...this.c, archivedAt: null }, include: { warehouse: { select: { id: true, name: true, projectId: true, archivedAt: true } } } });
  }

  createItem(data: Data<Prisma.WarehouseItemUncheckedCreateInput>) {
    return this.tx.warehouseItem.create({ data: { ...data, ...this.c } });
  }

  updateItem(id: string, data: Prisma.WarehouseItemUncheckedUpdateInput) {
    return this.tx.warehouseItem.update({ where: { id, companyId: this.companyId }, data });
  }

  openLinesOfItem(itemId: string) {
    return this.tx.warehouseOrderLine.count({ where: { ...this.c, itemId, order: { status: { in: ["DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL"] } } } });
  }

  addMovement(data: Data<Prisma.WarehouseMovementUncheckedCreateInput>) {
    return this.tx.warehouseMovement.create({ data: { ...data, ...this.c } });
  }

  movements(itemId: string, take = 50) {
    return this.tx.warehouseMovement.findMany({ where: { ...this.c, itemId }, orderBy: { movedAt: "desc" }, take });
  }

  // ── orders ─────────────────────────────────────────────────────────
  orders(where: Prisma.WarehouseOrderWhereInput) {
    return this.tx.warehouseOrder.findMany({
      where: { ...where, ...this.c },
      include: {
        site: { select: { name: true } },
        warehouse: { select: { name: true } },
        _count: { select: { lines: true } },
      },
      orderBy: [{ number: "desc" }],
      take: 200,
    });
  }

  findOrder(id: string) {
    return this.tx.warehouseOrder.findFirst({
      where: { id, ...this.c },
      include: {
        site: { select: { id: true, name: true, project: { select: { code: true, name: true } } } },
        warehouse: { select: { id: true, name: true, ownerName: true } },
        delivery: { select: { id: true, slotStart: true, slotEnd: true, status: true, gate: { select: { name: true } } } },
        lines: { include: { item: { select: { id: true, code: true, name: true, unit: true, balance: true } } }, orderBy: { position: "asc" } },
        shipments: {
          include: {
            lines: true,
            photos: { select: { id: true, fileName: true, createdAt: true }, orderBy: { createdAt: "asc" } },
            delivery: { select: { id: true, slotStart: true, slotEnd: true, status: true, gate: { select: { name: true } } } },
          },
          orderBy: { number: "asc" },
        },
      },
    });
  }

  // ── shipments and receipt photos (partial deliveries) ─────────────
  createShipment(data: Data<Prisma.WarehouseShipmentUncheckedCreateInput>) {
    return this.tx.warehouseShipment.create({ data: { ...data, ...this.c } });
  }

  updateShipment(id: string, data: Prisma.WarehouseShipmentUncheckedUpdateInput) {
    return this.tx.warehouseShipment.update({ where: { id, companyId: this.companyId }, data });
  }

  createShipmentLines(orderId: string, shipmentId: string, lines: { orderLineId: string; shippedQty: string }[]) {
    return this.tx.warehouseShipmentLine.createMany({ data: lines.map((l) => ({ ...this.c, orderId, shipmentId, ...l })) });
  }

  updateShipmentLine(id: string, data: Prisma.WarehouseShipmentLineUncheckedUpdateInput) {
    return this.tx.warehouseShipmentLine.update({ where: { id, companyId: this.companyId }, data });
  }

  findShipment(id: string) {
    return this.tx.warehouseShipment.findFirst({ where: { id, ...this.c }, select: { id: true, orderId: true, number: true, _count: { select: { photos: true } } } });
  }

  createPhoto(data: Data<Prisma.WarehouseReceiptPhotoUncheckedCreateInput>) {
    return this.tx.warehouseReceiptPhoto.create({ data: { ...data, ...this.c } });
  }

  findPhoto(id: string) {
    return this.tx.warehouseReceiptPhoto.findFirst({ where: { id, ...this.c }, include: { shipment: { select: { orderId: true } } } });
  }

  async nextOrderNumber() {
    // One number at a time per company (ADR 0035 uses the same lock pattern).
    await this.tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`warehouse_order:${this.companyId}`}, 0))) AS l`;
    const last = await this.tx.warehouseOrder.aggregate({ where: this.c, _max: { number: true } });
    return (last._max.number ?? 0) + 1;
  }

  createOrder(data: Data<Prisma.WarehouseOrderUncheckedCreateInput>) {
    return this.tx.warehouseOrder.create({ data: { ...data, ...this.c } });
  }

  updateOrder(id: string, data: Prisma.WarehouseOrderUncheckedUpdateInput) {
    return this.tx.warehouseOrder.update({ where: { id, companyId: this.companyId }, data });
  }

  replaceLines(orderId: string, warehouseId: string, lines: { itemId: string; quantity: string }[]) {
    return this.tx.warehouseOrderLine
      .deleteMany({ where: { ...this.c, orderId } })
      .then(() => this.tx.warehouseOrderLine.createMany({ data: lines.map((l, i) => ({ ...this.c, warehouseId, orderId, itemId: l.itemId, position: i + 1, requestedQty: l.quantity })) }));
  }

  updateLine(id: string, data: Prisma.WarehouseOrderLineUncheckedUpdateInput) {
    return this.tx.warehouseOrderLine.update({ where: { id, companyId: this.companyId }, data });
  }

  sitesForOrdering(projectIds: string[] | undefined) {
    return this.tx.site.findMany({
      where: { ...this.c, archivedAt: null, project: { archivedAt: null }, ...(projectIds ? { projectId: { in: projectIds } } : {}) },
      select: { id: true, name: true, projectId: true, project: { select: { code: true } } },
      orderBy: [{ project: { code: "asc" } }, { name: "asc" }],
    });
  }

  findSite(id: string) {
    return this.tx.site.findFirst({ where: { id, ...this.c, archivedAt: null }, select: { id: true, projectId: true } });
  }
}
