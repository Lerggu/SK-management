-- Warehouse orders (ADR 0038 follow-up, 2026-12-18): a gate slot for every
-- shipment, not only the first one. The order keeps the slot booked for its
-- next arrival; shipping moves it to the shipment, so a partly delivered
-- order can book a slot for the next shipment.
-- AlterTable
ALTER TABLE "warehouse_shipments" ADD COLUMN     "delivery_id" UUID;

-- AddForeignKey
ALTER TABLE "warehouse_shipments" ADD CONSTRAINT "warehouse_shipments_company_id_delivery_id_fkey" FOREIGN KEY ("company_id", "delivery_id") REFERENCES "deliveries"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One shipment per delivery.
CREATE UNIQUE INDEX warehouse_shipments_delivery ON warehouse_shipments (company_id, delivery_id) WHERE delivery_id IS NOT NULL;

-- Existing slots of shipped orders belong to their first shipment.
UPDATE warehouse_shipments s
   SET delivery_id = o.delivery_id
  FROM warehouse_orders o
 WHERE s.order_id = o.id AND s.company_id = o.company_id AND s.number = 1 AND o.delivery_id IS NOT NULL;

UPDATE warehouse_orders o
   SET delivery_id = NULL
 WHERE o.delivery_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM warehouse_shipments s WHERE s.order_id = o.id AND s.company_id = o.company_id AND s.delivery_id = o.delivery_id);
