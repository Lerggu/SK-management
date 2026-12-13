-- Warehouse orders (ADR 0038 follow-up, 2026-12-13): the logistics manager
-- books a gate slot for a confirmed order; the order keeps a link to that
-- delivery in the site's gate schedule.
ALTER TABLE "warehouse_orders" ADD COLUMN     "delivery_id" UUID;

ALTER TABLE "warehouse_orders" ADD CONSTRAINT "warehouse_orders_company_id_site_id_delivery_id_fkey" FOREIGN KEY ("company_id", "site_id", "delivery_id") REFERENCES "deliveries"("company_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One order per delivery.
CREATE UNIQUE INDEX warehouse_orders_delivery ON warehouse_orders (company_id, delivery_id) WHERE delivery_id IS NOT NULL;
