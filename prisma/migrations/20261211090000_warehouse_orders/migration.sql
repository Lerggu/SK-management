-- Warehouse orders from the customer's warehouse (docs/adr/0038-warehouse-orders.md,
-- owner 2026-12-11): a site orders items, the logistics manager approves,
-- the customer's warehouse confirms and ships, the site acknowledges receipt.
-- Stock balances per item. No prices.
-- Generated from prisma/schema.prisma; integrity rules, row-level security
-- and the permission changes below are hand-written.

-- CreateEnum
CREATE TYPE "WarehouseOrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'CONFIRMED', 'SHIPPED', 'RECEIVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WarehouseMovementKind" AS ENUM ('RECEIPT', 'ISSUE', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner_name" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "balance" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "warehouse_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_movements" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "kind" "WarehouseMovementKind" NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "order_id" UUID,
    "note" TEXT,
    "moved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "moved_by" UUID,

    CONSTRAINT "warehouse_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "WarehouseOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "needed_by" DATE,
    "delivery_date" DATE,
    "note" TEXT,
    "decision_note" TEXT,
    "warehouse_note" TEXT,
    "receipt_note" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "confirmed_by" UUID,
    "shipped_at" TIMESTAMPTZ(6),
    "shipped_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "warehouse_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_order_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "requested_qty" DECIMAL(14,3) NOT NULL,
    "confirmed_qty" DECIMAL(14,3),
    "shipped_qty" DECIMAL(14,3),
    "received_qty" DECIMAL(14,3),
    "receipt_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouse_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "warehouses_company_id_project_id_archived_at_idx" ON "warehouses"("company_id", "project_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_company_id_id_key" ON "warehouses"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_company_id_project_id_id_key" ON "warehouses"("company_id", "project_id", "id");

-- CreateIndex
CREATE INDEX "warehouse_items_company_id_warehouse_id_archived_at_idx" ON "warehouse_items"("company_id", "warehouse_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_items_company_id_id_key" ON "warehouse_items"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_items_company_id_warehouse_id_id_key" ON "warehouse_items"("company_id", "warehouse_id", "id");

-- CreateIndex
CREATE INDEX "warehouse_movements_company_id_item_id_moved_at_idx" ON "warehouse_movements"("company_id", "item_id", "moved_at");

-- CreateIndex
CREATE INDEX "warehouse_orders_company_id_project_id_status_idx" ON "warehouse_orders"("company_id", "project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_orders_company_id_id_key" ON "warehouse_orders"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_orders_company_id_warehouse_id_id_key" ON "warehouse_orders"("company_id", "warehouse_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_orders_company_id_number_key" ON "warehouse_orders"("company_id", "number");

-- CreateIndex
CREATE INDEX "warehouse_order_lines_company_id_order_id_idx" ON "warehouse_order_lines"("company_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_order_lines_company_id_id_key" ON "warehouse_order_lines"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_order_lines_order_id_item_id_key" ON "warehouse_order_lines"("order_id", "item_id");

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_items" ADD CONSTRAINT "warehouse_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_items" ADD CONSTRAINT "warehouse_items_company_id_project_id_warehouse_id_fkey" FOREIGN KEY ("company_id", "project_id", "warehouse_id") REFERENCES "warehouses"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_movements" ADD CONSTRAINT "warehouse_movements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_movements" ADD CONSTRAINT "warehouse_movements_company_id_warehouse_id_item_id_fkey" FOREIGN KEY ("company_id", "warehouse_id", "item_id") REFERENCES "warehouse_items"("company_id", "warehouse_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_movements" ADD CONSTRAINT "warehouse_movements_company_id_warehouse_id_order_id_fkey" FOREIGN KEY ("company_id", "warehouse_id", "order_id") REFERENCES "warehouse_orders"("company_id", "warehouse_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_orders" ADD CONSTRAINT "warehouse_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_orders" ADD CONSTRAINT "warehouse_orders_company_id_project_id_site_id_fkey" FOREIGN KEY ("company_id", "project_id", "site_id") REFERENCES "sites"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_orders" ADD CONSTRAINT "warehouse_orders_company_id_project_id_warehouse_id_fkey" FOREIGN KEY ("company_id", "project_id", "warehouse_id") REFERENCES "warehouses"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_order_lines" ADD CONSTRAINT "warehouse_order_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_order_lines" ADD CONSTRAINT "warehouse_order_lines_company_id_warehouse_id_order_id_fkey" FOREIGN KEY ("company_id", "warehouse_id", "order_id") REFERENCES "warehouse_orders"("company_id", "warehouse_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_order_lines" ADD CONSTRAINT "warehouse_order_lines_company_id_warehouse_id_item_id_fkey" FOREIGN KEY ("company_id", "warehouse_id", "item_id") REFERENCES "warehouse_items"("company_id", "warehouse_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Integrity rules ──────────────────────────────────────────────────
ALTER TABLE warehouses
  ADD CONSTRAINT warehouses_name CHECK (length(trim(name)) > 0);

ALTER TABLE warehouse_items
  ADD CONSTRAINT warehouse_items_code CHECK (length(trim(code)) > 0),
  ADD CONSTRAINT warehouse_items_unit CHECK (length(trim(unit)) > 0),
  ADD CONSTRAINT warehouse_items_balance CHECK (balance >= 0);
-- An item code identifies one active item of a warehouse, case-insensitively.
CREATE UNIQUE INDEX warehouse_items_code_active ON warehouse_items (company_id, warehouse_id, lower(code)) WHERE archived_at IS NULL;

ALTER TABLE warehouse_movements
  ADD CONSTRAINT warehouse_movements_sign CHECK (
    quantity <> 0
    AND (kind <> 'RECEIPT' OR quantity > 0)
    AND (kind <> 'ISSUE' OR quantity < 0)
  );

ALTER TABLE warehouse_orders
  ADD CONSTRAINT warehouse_orders_number CHECK (number > 0);

ALTER TABLE warehouse_order_lines
  ADD CONSTRAINT warehouse_order_lines_requested CHECK (requested_qty > 0),
  ADD CONSTRAINT warehouse_order_lines_confirmed CHECK (confirmed_qty IS NULL OR (confirmed_qty >= 0 AND confirmed_qty <= requested_qty)),
  ADD CONSTRAINT warehouse_order_lines_shipped CHECK (shipped_qty IS NULL OR (confirmed_qty IS NOT NULL AND shipped_qty >= 0 AND shipped_qty <= confirmed_qty)),
  ADD CONSTRAINT warehouse_order_lines_received CHECK (received_qty IS NULL OR (shipped_qty IS NOT NULL AND received_qty >= 0 AND received_qty <= shipped_qty));

-- Stock movements are append-only.
CREATE OR REPLACE FUNCTION warehouse_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER warehouse_movements_append_only
  BEFORE UPDATE OR DELETE ON warehouse_movements
  FOR EACH ROW EXECUTE FUNCTION warehouse_append_only();

-- The balance is never written directly: a new item starts at zero and only
-- a movement changes it. A movement below zero fails on the CHECK above.
CREATE OR REPLACE FUNCTION warehouse_items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'warehouse items cannot be deleted (archive instead)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.balance := 0;
    RETURN NEW;
  END IF;
  IF NEW.balance <> OLD.balance AND current_setting('sk.warehouse_movement', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'the stock balance changes only through a stock movement' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.warehouse_id <> OLD.warehouse_id OR NEW.company_id <> OLD.company_id OR NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'an item cannot move to another warehouse' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON warehouse_items
  FOR EACH ROW EXECUTE FUNCTION warehouse_items_guard();

CREATE OR REPLACE FUNCTION warehouse_movements_apply() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('sk.warehouse_movement', 'on', true);
  UPDATE warehouse_items SET balance = balance + NEW.quantity
   WHERE id = NEW.item_id AND company_id = NEW.company_id AND warehouse_id = NEW.warehouse_id;
  PERFORM set_config('sk.warehouse_movement', 'off', true);
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_movements_apply
  AFTER INSERT ON warehouse_movements
  FOR EACH ROW EXECUTE FUNCTION warehouse_movements_apply();

-- Order life cycle: only the allowed steps; a closed order never changes;
-- the warehouse, site and project are fixed once the order is submitted.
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
    OR (OLD.status = 'SHIPPED' AND NEW.status = 'RECEIVED')
  ) THEN
    RAISE EXCEPTION 'warehouse order cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_orders_guard
  BEFORE INSERT OR UPDATE OR DELETE ON warehouse_orders
  FOR EACH ROW EXECUTE FUNCTION warehouse_orders_guard();

-- Lines are added, removed and re-quantified only while the order is a draft.
CREATE OR REPLACE FUNCTION warehouse_order_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s "WarehouseOrderStatus";
BEGIN
  SELECT status INTO s FROM warehouse_orders WHERE id = COALESCE(NEW.order_id, OLD.order_id) AND company_id = COALESCE(NEW.company_id, OLD.company_id);
  IF TG_OP IN ('INSERT', 'DELETE') OR NEW.requested_qty <> OLD.requested_qty OR NEW.item_id <> OLD.item_id THEN
    IF s IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'order lines change only while the order is a draft' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warehouse_order_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON warehouse_order_lines
  FOR EACH ROW EXECUTE FUNCTION warehouse_order_lines_guard();

-- ── Row-level security (ADR 0022) ────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouses', 'warehouse_items', 'warehouse_movements', 'warehouse_orders', 'warehouse_order_lines'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO sk_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- ── Permissions and the Customer warehouse role ──────────────────────
INSERT INTO permissions (key, category, description, is_sensitive) VALUES
  ('warehouse.view', 'warehouse', 'View the project''s warehouses, stock balances and warehouse orders', false),
  ('warehouse.order', 'warehouse', 'Create and submit warehouse orders and acknowledge their receipt on site', false),
  ('warehouse.approve', 'warehouse', 'Approve or reject submitted warehouse orders (logistics manager)', false),
  ('warehouse.manage', 'warehouse', 'Set up warehouses and items, record stock and act for the warehouse when it does not use the system', false),
  ('portal.warehouse', 'portal', 'Customer''s warehouse: confirm and ship warehouse orders and keep the warehouse''s stock', false)
ON CONFLICT (key) DO NOTHING;

-- Every existing company gets the new external CUSTOMER_WAREHOUSE system role.
INSERT INTO roles (id, company_id, key, template_key, name, project_access, is_system, created_at, updated_at)
SELECT gen_random_uuid(), c.id, 'CUSTOMER_WAREHOUSE', 'CUSTOMER_WAREHOUSE',
       CASE WHEN c.default_locale = 'en' THEN 'Customer warehouse' ELSE 'Asiakkaan varasto' END,
       'ASSIGNED', true, now(), now()
FROM companies c
ON CONFLICT (company_id, key) DO NOTHING;

INSERT INTO role_permissions (company_id, role_id, permission_key, created_at)
SELECT r.company_id, r.id, g.permission_key, now()
FROM roles r
JOIN (VALUES
  ('CEO', 'warehouse.view'), ('CEO', 'warehouse.order'), ('CEO', 'warehouse.approve'), ('CEO', 'warehouse.manage'),
  ('PROJECT_DIRECTOR', 'warehouse.view'), ('PROJECT_DIRECTOR', 'warehouse.order'), ('PROJECT_DIRECTOR', 'warehouse.approve'), ('PROJECT_DIRECTOR', 'warehouse.manage'),
  ('PROJECT_MANAGER', 'warehouse.view'), ('PROJECT_MANAGER', 'warehouse.order'), ('PROJECT_MANAGER', 'warehouse.manage'),
  ('SITE_MANAGER', 'warehouse.view'), ('SITE_MANAGER', 'warehouse.order'),
  ('SUPERVISOR', 'warehouse.view'), ('SUPERVISOR', 'warehouse.order'),
  ('LOGISTICS_COORDINATOR', 'warehouse.view'), ('LOGISTICS_COORDINATOR', 'warehouse.order'), ('LOGISTICS_COORDINATOR', 'warehouse.approve'), ('LOGISTICS_COORDINATOR', 'warehouse.manage'),
  ('CUSTOMER_WAREHOUSE', 'project.view'), ('CUSTOMER_WAREHOUSE', 'warehouse.view'), ('CUSTOMER_WAREHOUSE', 'portal.warehouse')
) AS g(template_key, permission_key) ON g.template_key = r.template_key
ON CONFLICT DO NOTHING;

INSERT INTO audit_events (id, occurred_at, organization_id, company_id, actor_type, action, entity_type, after, metadata)
SELECT gen_random_uuid(), now(), c.organization_id, c.id, 'SYSTEM', 'role.permissions_migration', 'role',
       jsonb_build_object('release', 'warehouse-orders', 'createdRole', 'CUSTOMER_WAREHOUSE', 'granted', jsonb_build_object(
         'CEO', jsonb_build_array('warehouse.view', 'warehouse.order', 'warehouse.approve', 'warehouse.manage'),
         'PROJECT_DIRECTOR', jsonb_build_array('warehouse.view', 'warehouse.order', 'warehouse.approve', 'warehouse.manage'),
         'PROJECT_MANAGER', jsonb_build_array('warehouse.view', 'warehouse.order', 'warehouse.manage'),
         'SITE_MANAGER', jsonb_build_array('warehouse.view', 'warehouse.order'),
         'SUPERVISOR', jsonb_build_array('warehouse.view', 'warehouse.order'),
         'LOGISTICS_COORDINATOR', jsonb_build_array('warehouse.view', 'warehouse.order', 'warehouse.approve', 'warehouse.manage'),
         'CUSTOMER_WAREHOUSE', jsonb_build_array('project.view', 'warehouse.view', 'portal.warehouse'))),
       jsonb_build_object('migration', '20261211090000_warehouse_orders')
FROM companies c;
