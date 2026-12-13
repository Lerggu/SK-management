-- Warehouse orders (ADR 0038 follow-up, 2026-12-14): partial deliveries and
-- receipt photos. An order arrives in one or more shipments; the site
-- acknowledges each shipment and may attach photos of it. The order lines
-- keep the running totals (shipped_qty, received_qty) so the existing
-- quantity checks still hold.
-- AlterEnum
ALTER TYPE "WarehouseOrderStatus" ADD VALUE 'PARTIAL';

-- CreateTable
CREATE TABLE "warehouse_shipments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "is_final" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "shipped_at" TIMESTAMPTZ(6) NOT NULL,
    "shipped_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "receipt_note" TEXT,

    CONSTRAINT "warehouse_shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_shipment_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "shipped_qty" DECIMAL(14,3) NOT NULL,
    "received_qty" DECIMAL(14,3),
    "note" TEXT,

    CONSTRAINT "warehouse_shipment_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_receipt_photos" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "warehouse_receipt_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "warehouse_shipments_company_id_order_id_idx" ON "warehouse_shipments"("company_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_shipments_company_id_id_key" ON "warehouse_shipments"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_shipments_company_id_order_id_id_key" ON "warehouse_shipments"("company_id", "order_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_shipments_order_id_number_key" ON "warehouse_shipments"("order_id", "number");

-- CreateIndex
CREATE INDEX "warehouse_shipment_lines_company_id_shipment_id_idx" ON "warehouse_shipment_lines"("company_id", "shipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_shipment_lines_company_id_id_key" ON "warehouse_shipment_lines"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_shipment_lines_shipment_id_order_line_id_key" ON "warehouse_shipment_lines"("shipment_id", "order_line_id");

-- CreateIndex
CREATE INDEX "warehouse_receipt_photos_company_id_shipment_id_idx" ON "warehouse_receipt_photos"("company_id", "shipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_receipt_photos_company_id_id_key" ON "warehouse_receipt_photos"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_order_lines_company_id_order_id_id_key" ON "warehouse_order_lines"("company_id", "order_id", "id");

-- AddForeignKey
ALTER TABLE "warehouse_shipments" ADD CONSTRAINT "warehouse_shipments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_shipments" ADD CONSTRAINT "warehouse_shipments_company_id_warehouse_id_order_id_fkey" FOREIGN KEY ("company_id", "warehouse_id", "order_id") REFERENCES "warehouse_orders"("company_id", "warehouse_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_shipment_lines" ADD CONSTRAINT "warehouse_shipment_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_shipment_lines" ADD CONSTRAINT "warehouse_shipment_lines_company_id_order_id_shipment_id_fkey" FOREIGN KEY ("company_id", "order_id", "shipment_id") REFERENCES "warehouse_shipments"("company_id", "order_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_shipment_lines" ADD CONSTRAINT "warehouse_shipment_lines_company_id_order_id_order_line_id_fkey" FOREIGN KEY ("company_id", "order_id", "order_line_id") REFERENCES "warehouse_order_lines"("company_id", "order_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_receipt_photos" ADD CONSTRAINT "warehouse_receipt_photos_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_receipt_photos" ADD CONSTRAINT "warehouse_receipt_photos_company_id_shipment_id_fkey" FOREIGN KEY ("company_id", "shipment_id") REFERENCES "warehouse_shipments"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Integrity ────────────────────────────────────────────────────────
ALTER TABLE warehouse_shipments
  ADD CONSTRAINT warehouse_shipments_number CHECK (number > 0);

ALTER TABLE warehouse_shipment_lines
  ADD CONSTRAINT warehouse_shipment_lines_shipped CHECK (shipped_qty > 0),
  ADD CONSTRAINT warehouse_shipment_lines_received CHECK (received_qty IS NULL OR (received_qty >= 0 AND received_qty <= shipped_qty));

ALTER TABLE warehouse_receipt_photos
  ADD CONSTRAINT warehouse_receipt_photos_size CHECK (size_bytes > 0);

-- A shipment is never deleted; what it carried never changes, and its
-- receipt is recorded once.
CREATE OR REPLACE FUNCTION warehouse_shipments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'warehouse shipments cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.order_id <> OLD.order_id OR NEW.number <> OLD.number OR NEW.shipped_at <> OLD.shipped_at THEN
    RAISE EXCEPTION 'a shipment cannot be moved or renumbered' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.received_at IS NOT NULL AND (NEW.received_at IS DISTINCT FROM OLD.received_at OR NEW.receipt_note IS DISTINCT FROM OLD.receipt_note) THEN
    RAISE EXCEPTION 'a received shipment cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_shipments_guard
  BEFORE UPDATE OR DELETE ON warehouse_shipments
  FOR EACH ROW EXECUTE FUNCTION warehouse_shipments_guard();

CREATE OR REPLACE FUNCTION warehouse_shipment_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipment lines cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.shipped_qty <> OLD.shipped_qty OR NEW.order_line_id <> OLD.order_line_id OR NEW.shipment_id <> OLD.shipment_id THEN
    RAISE EXCEPTION 'what a shipment carried cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.received_qty IS NOT NULL AND NEW.received_qty IS DISTINCT FROM OLD.received_qty THEN
    RAISE EXCEPTION 'a received quantity cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_shipment_lines_guard
  BEFORE UPDATE OR DELETE ON warehouse_shipment_lines
  FOR EACH ROW EXECUTE FUNCTION warehouse_shipment_lines_guard();

-- Receipt photos are evidence: added, never changed or removed.
CREATE TRIGGER warehouse_receipt_photos_append_only
  BEFORE UPDATE OR DELETE ON warehouse_receipt_photos
  FOR EACH ROW EXECUTE FUNCTION warehouse_append_only();

-- Order life cycle with partial deliveries: a received shipment that leaves
-- something still to come moves the order to PARTIAL; the warehouse ships
-- the rest (back to SHIPPED) or the rest is closed (RECEIVED).
CREATE OR REPLACE FUNCTION warehouse_orders_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'warehouse orders cannot be deleted (cancel instead)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a warehouse order starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('RECEIVED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'a closed warehouse order cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.warehouse_id <> OLD.warehouse_id OR NEW.site_id <> OLD.site_id OR NEW.project_id <> OLD.project_id) THEN
    RAISE EXCEPTION 'the warehouse and site are fixed once the order is submitted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('CONFIRMED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('SHIPPED', 'CANCELLED'))
    OR (OLD.status = 'SHIPPED' AND NEW.status IN ('RECEIVED', 'PARTIAL'))
    OR (OLD.status = 'PARTIAL' AND NEW.status IN ('SHIPPED', 'RECEIVED'))
  ) THEN
    RAISE EXCEPTION 'warehouse order cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ── Existing orders: each shipped order becomes its first (final) shipment ──
INSERT INTO warehouse_shipments (id, company_id, warehouse_id, order_id, number, is_final, note, shipped_at, shipped_by, received_at, received_by, receipt_note)
SELECT gen_random_uuid(), o.company_id, o.warehouse_id, o.id, 1, true, NULL, o.shipped_at, o.shipped_by, o.received_at, o.received_by, o.receipt_note
FROM warehouse_orders o
WHERE o.shipped_at IS NOT NULL;

INSERT INTO warehouse_shipment_lines (id, company_id, order_id, shipment_id, order_line_id, shipped_qty, received_qty, note)
SELECT gen_random_uuid(), l.company_id, l.order_id, s.id, l.id, l.shipped_qty, l.received_qty, l.receipt_note
FROM warehouse_order_lines l
JOIN warehouse_shipments s ON s.order_id = l.order_id AND s.company_id = l.company_id AND s.number = 1
WHERE l.shipped_qty IS NOT NULL AND l.shipped_qty > 0;

-- ── Row-level security (ADR 0022) ────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_shipments', 'warehouse_shipment_lines', 'warehouse_receipt_photos'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO sk_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
