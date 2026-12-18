import { z } from "zod";
import { optionalDate, optionalText, optionalUuid, text, uuid } from "@/platform/http/validation";

/** Quantity of an item (up to 3 decimals, never a float): "12", "2,5", "1 200". */
const quantity = (allowZero: boolean) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(/[\s ]/g, "").replace(",", "."))
    .refine((s) => /^\d{1,11}(\.\d{1,3})?$/.test(s), "validation.quantity")
    .refine((s) => allowZero || Number(s) > 0, "validation.quantityPositive");

/** Signed adjustment ("-3", "+2,5"); never zero. */
const signedQuantity = () =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(/[\s ]/g, "").replace(",", ".").replace(/^\+/, ""))
    .refine((s) => /^-?\d{1,11}(\.\d{1,3})?$/.test(s), "validation.quantity")
    .refine((s) => Number(s) !== 0, "validation.nonZero");

export const warehouseSchema = z.object({
  projectId: uuid(),
  name: text(120),
  ownerName: optionalText(160),
  address: optionalText(200),
  notes: optionalText(1000),
});
export type WarehouseInput = z.input<typeof warehouseSchema>;

export const warehouseUpdateSchema = warehouseSchema.omit({ projectId: true });
export type WarehouseUpdateInput = z.input<typeof warehouseUpdateSchema>;

export const itemSchema = z.object({
  code: text(40),
  name: text(160),
  unit: text(20),
  notes: optionalText(500),
});
export type ItemInput = z.input<typeof itemSchema>;

export const stockMovementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("RECEIPT"), quantity: quantity(false), note: optionalText(500) }),
  // An inventory correction always says why.
  z.object({ kind: z.literal("ADJUSTMENT"), quantity: signedQuantity(), note: text(500) }),
]);
export type StockMovementInput = z.input<typeof stockMovementSchema>;

export const orderListSchema = z.object({
  projectId: optionalUuid(),
  status: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(["OPEN", "CLOSED", "ALL", "DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL", "RECEIVED", "REJECTED", "CANCELLED"])).default("OPEN"),
});
export type OrderListInput = z.input<typeof orderListSchema>;

const orderLine = z.object({ itemId: uuid(), quantity: quantity(false) });

export const orderSchema = z
  .object({
    siteId: uuid(),
    warehouseId: uuid(),
    neededBy: optionalDate(),
    note: optionalText(1000),
    lines: z.array(orderLine).min(1, "warehouse.noLines").max(100),
  })
  .refine((v) => new Set(v.lines.map((l) => l.itemId)).size === v.lines.length, { path: ["lines"], message: "warehouse.duplicateItem" });
export type OrderInput = z.input<typeof orderSchema>;

export const decisionSchema = z.object({ note: optionalText(1000) });
export type DecisionInput = z.input<typeof decisionSchema>;

/** Rejecting or cancelling always says why. */
export const reasonSchema = z.object({ note: text(1000) });
export type ReasonInput = z.input<typeof reasonSchema>;

const lineQuantity = z.object({ lineId: uuid(), quantity: quantity(true) });

export const confirmSchema = z.object({
  deliveryDate: optionalDate().refine((d) => d !== null, "validation.required"),
  note: optionalText(1000),
  lines: z.array(lineQuantity).min(1).max(100),
});
export type ConfirmInput = z.input<typeof confirmSchema>;

const checkbox = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()).default(false);

export const shipSchema = z.object({
  note: optionalText(1000),
  /** The warehouse sends nothing more after this shipment (the rest will not come). */
  final: checkbox,
  lines: z.array(lineQuantity).min(1).max(100),
});
export type ShipInput = z.input<typeof shipSchema>;

export const receiveSchema = z.object({
  note: optionalText(1000),
  /** Also record the received lines as material batches on the site (V5 material flow). */
  createBatches: checkbox,
  lines: z.array(lineQuantity.extend({ note: optionalText(500) })).min(1).max(100),
});
export type ReceiveInput = z.input<typeof receiveSchema>;

/**
 * Gate slot for the next arrival of a confirmed order: gate, start time (HH:MM)
 * and 30-minute slots. The first arrival comes on the confirmed delivery date;
 * a later shipment needs its own date.
 */
export const gateSlotSchema = z.object({
  date: optionalDate(),
  gateId: uuid(),
  startTime: z.string().trim().regex(/^([01]?\d|2[0-3])[:.][0-5]\d$/, "validation.time").transform((s) => s.replace(".", ":").padStart(5, "0")),
  slots: z.preprocess((v) => (v === "" || v === undefined ? 1 : Number(v)), z.number().int().min(1).max(8)).optional().default(1),
});
export type GateSlotInput = z.input<typeof gateSlotSchema>;
