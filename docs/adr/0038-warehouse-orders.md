# ADR 0038 — Warehouse orders from the customer's warehouse

- Status: Accepted (owner request and decisions 2026-12-11).
- The owner asked whether logistics has warehouse management: an order to a warehouse that is "quoted", followed and acknowledged as received. It did not. Logistics requests (V4) and deliveries track gate slots and site storage, and material batches (V5) track material on site, but there was no warehouse, no stock and no order with lines.
- **Owner decisions (2026-12-11):**
  - the warehouse is the customer's external warehouse;
  - no prices;
  - the logistics manager and the warehouse approve;
  - stock balances are needed.

## Decision

### Model (migration `20261211090000_warehouse_orders`)
- **`warehouses`**: the customer's warehouse that supplies a project. It is owned by the company that records it (owner requirement 3); `owner_name` names the customer.
- **`warehouse_items`**: the items (nimikkeet) of a warehouse with code, name, unit and `balance`. The code is unique among the warehouse's active items, case-insensitively.
- **`warehouse_movements`** (append-only, trigger blocks UPDATE/DELETE): `RECEIPT` (+), `ISSUE` (−, from shipping an order) and `ADJUSTMENT` (±, inventory correction with a reason). A trigger applies each movement to the item's balance; the balance cannot be written directly and a CHECK keeps it at zero or above, so stock can never go negative.
- **`warehouse_orders`** and **`warehouse_order_lines`**: an order from one site to one warehouse of the same project, with requested, confirmed, shipped and received quantity per line. Numbered per company (`VT-0001`) under an advisory lock.
- Composite foreign keys keep the site, warehouse, items and movements in one company and the items in the order's warehouse. All five tables have row-level security (ADR 0022).

### Life cycle
`DRAFT → SUBMITTED → APPROVED → CONFIRMED → SHIPPED → RECEIVED`, plus `REJECTED` and `CANCELLED`.

| Step | Who | What |
|---|---|---|
| Create, edit, submit | site (`warehouse.order`) | lines only while a draft |
| Approve / reject | logistics manager (`warehouse.approve`) | rejection needs a reason |
| Confirm / decline | warehouse (`portal.warehouse`) | confirmed quantity ≤ requested per line, delivery date required; this is the "quote" without prices |
| Ship | warehouse | shipped ≤ confirmed; the shipped quantities are taken out of stock in the same transaction, and the step fails if the stock is not enough |
| Receive | site (`warehouse.order`) | received ≤ shipped per line; a shortage needs a line note; the order closes |
| Cancel | site while draft or submitted; logistics manager until shipped | reason required |

A database guard enforces the same transitions, keeps a closed order unchanged and fixes the site and warehouse once submitted. Every step is audited (`warehouse_order.*`, `warehouse_stock.movement`, `warehouse.*`, `warehouse_item.*`).

### Access
- New permissions, all project-level and not sensitive: `warehouse.view`, `warehouse.order`, `warehouse.approve`, `warehouse.manage`, and the external-only `portal.warehouse`.
- Grants: CEO, Project director and Logistics coordinator get all four; Project manager view, order and manage; Site manager and Supervisor view and order.
- **New external role template `CUSTOMER_WAREHOUSE` ("Asiakkaan varasto")**: `project.view`, `warehouse.view`, `portal.warehouse`, assigned per project. The warehouse staff confirm, decline and ship orders and keep their stock (items, receipts, corrections). They do not see site drafts, documents, money or any other project data, and they cannot order, approve or receive. They land on the warehouse orders instead of the portal.
- `warehouse.manage` may act for the warehouse (confirm, ship, keep stock) when the warehouse does not use the system, e.g. when the confirmation comes by e-mail.
- Stock balances on an order are shown to those who act for the warehouse.
- Orders waiting for approval appear in the dashboard box "Odottaa päätöstäsi" for `warehouse.approve`.

### User interface
- *Tuotannonohjaus → Varastotilaukset* (`/c/<yritys>/warehouse`): orders with filters (open, done, all), warehouses, and a form to set up a warehouse.
- New order on the phone: site, warehouse, item rows with quantity.
- The order page shows the lines and only the step that is next for the person.
- The warehouse page lists items with balances; the warehouse side records receipts and corrections there.
- User guide: `docs/WAREHOUSE_GUIDE.md`.

## Consequences
- The authorization matrix, the external-boundary suite (now with the Customer warehouse role against every service) and the tenant-isolation suite cover the new services; integration tests are in `tests/integration/warehouse.test.ts`, E2E in `tests/e2e/warehouse.spec.ts`.
- **Addendum 2026-12-11 (follow-ups):**
  - **E-mail notifications** (`modules/warehouse/notify.ts`): each step e-mails the next party, chosen by capability:
    - submitted → `warehouse.approve`;
    - approved or cancelled after approval → `portal.warehouse` (the warehouse);
    - confirmed, declined, shipped or rejected → the site person who created or submitted the order;
    - received → the warehouse.

    The person who took the step is not e-mailed, and a mail failure never undoes the step.
  - **Receipt into material batches:** when acknowledging receipt, a site person with `material.manage` can also record the received lines as material batches on the site. There is one batch per line (code `VT-0001-1` …, status RECEIVED), so the goods continue in the V5 material flow. Batches keep one decimal; the exact quantity stays on the order.
- **Addendum 2026-12-13: gate slot.** Once the warehouse has confirmed the delivery date, the logistics manager (`warehouse.approve` and `delivery.manage`) books a gate slot from the order page.
  - The booking creates a normal delivery in the site's gate schedule on that date, with the warehouse as supplier and the order number and lines as the material.
  - Gate hours and overlaps are checked as for any delivery.
  - The order links to the delivery (`warehouse_orders.delivery_id`, one order per delivery), and the order page shows the gate and time.
  - Audited as `warehouse_order.gate_slot`.
- **Addendum 2026-12-14: partial deliveries and receipt photos** (migration `20261214090000_warehouse_partial_deliveries`).
  - An order arrives in one or more **shipments** (`warehouse_shipments`, `warehouse_shipment_lines`). Each shipment carries at most what is still to ship of the confirmed quantity. The order lines keep the running totals (`shipped_qty`, `received_qty`), so the existing CHECK constraints still hold.
  - The site acknowledges each shipment on its own, against what that shipment carried. A shortage still needs a note.
  - After a receipt, the order is RECEIVED when that shipment was marked the last one (*Viimeinen toimitus*) or nothing confirmed is left to ship. Otherwise it is **PARTIAL** (*Osatoimitettu*). From PARTIAL the warehouse ships the next shipment (→ SHIPPED). Or the warehouse or the logistics manager closes the rest with a reason (`closeRemainder` → RECEIVED; audited as `warehouse_order.close_remainder` with what was not delivered).
  - A PARTIAL order can no longer be cancelled, because part of the goods has arrived.
  - **Receipt photos** (`warehouse_receipt_photos`): the site person attaches photos when acknowledging a shipment, or adds them later (`addReceiptPhotos`), up to 10 per shipment. Photos are images only (type sniffed), stored through the storage adapter and served through an authorized, sandboxed route. They are append-only.
  - Everyone who sees the order sees the photos, including the customer's warehouse, because they are the evidence for a shortage or damage.
  - Material batches from a later shipment get the code `VT-0001-T2-1`.
  - Shipments and their lines are never deleted, what a shipment carried never changes, and a receipt is recorded once (database triggers).
  - Existing shipped orders were migrated to one final shipment each.
  - ~~**Not covered yet:** a gate slot is booked for the first delivery only.~~ Done 2026-12-18 (below).
- **Addendum 2026-12-18: a gate slot for every shipment** (migration `20261218090000_warehouse_gate_slot_per_shipment`).
  - A shipment has its own gate slot (`warehouse_shipments.delivery_id`, one shipment per delivery). The order's `delivery_id` now means the slot booked for the **next arrival** before it leaves the warehouse. Shipping moves it to the new shipment and clears it on the order.
  - The logistics manager (`warehouse.approve` and `delivery.manage`) books a slot for the arrival that is due:
    - the shipment on its way (shipped, not yet received), if it has no slot; or else
    - the next shipment of a CONFIRMED or PARTIAL order, if none is booked yet.
  - The first arrival comes on the confirmed delivery date, as before. A later shipment needs its own date (*Saapumispäivä*), because the warehouse confirmed only the first one.
  - The delivery in the gate schedule shows the shipment's code (`VT-0042/2`) and what it carries: the shipment's lines, or what is still to ship.
  - The order page shows each shipment's gate and time, and the next shipment's slot in the summary. Audited as `warehouse_order.gate_slot` with the shipment number and date.
  - Existing slots of shipped orders were moved to their first shipment.
  - **Not covered:** closing the rest of an order (`closeRemainder`) does not cancel a slot already booked for the next shipment; the logistics manager cancels it in the gate view.
