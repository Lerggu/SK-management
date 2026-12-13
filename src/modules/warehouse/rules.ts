/**
 * Warehouse order rules (ADR 0038), pure so they are unit tested. The
 * database guard (migration 20261211090000) enforces the same life cycle.
 */
export const ORDER_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL", "RECEIVED", "REJECTED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const OPEN_STATUSES: readonly OrderStatus[] = ["DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED", "SHIPPED", "PARTIAL"];
export const CLOSED_STATUSES: readonly OrderStatus[] = ["RECEIVED", "REJECTED", "CANCELLED"];

/** Who acts next: the site, the logistics manager or the warehouse. */
export type OrderStep = "submit" | "approve" | "reject" | "confirm" | "decline" | "ship" | "receive" | "closeRemainder" | "cancel";

const NEXT: Record<OrderStep, { from: readonly OrderStatus[]; to: OrderStatus }> = {
  submit: { from: ["DRAFT"], to: "SUBMITTED" },
  approve: { from: ["SUBMITTED"], to: "APPROVED" },
  reject: { from: ["SUBMITTED"], to: "REJECTED" },
  confirm: { from: ["APPROVED"], to: "CONFIRMED" },
  // The warehouse cannot deliver at all.
  decline: { from: ["APPROVED"], to: "REJECTED" },
  // The first shipment, or the next one of a partly delivered order.
  ship: { from: ["CONFIRMED", "PARTIAL"], to: "SHIPPED" },
  // RECEIVED, or PARTIAL when something is still to come (see receiptStatus).
  receive: { from: ["SHIPPED"], to: "RECEIVED" },
  // Nothing more will come: the rest of a partly delivered order is closed.
  closeRemainder: { from: ["PARTIAL"], to: "RECEIVED" },
  // Until the goods have left the warehouse.
  cancel: { from: ["DRAFT", "SUBMITTED", "APPROVED", "CONFIRMED"], to: "CANCELLED" },
};

export function canStep(status: OrderStatus, step: OrderStep): boolean {
  return NEXT[step].from.includes(status);
}

export function nextStatus(status: OrderStatus, step: OrderStep): OrderStatus | null {
  return canStep(status, step) ? NEXT[step].to : null;
}

/** "VT-0042": the order number shown to people. */
export function orderCode(n: number): string {
  return `VT-${String(n).padStart(4, "0")}`;
}

/** Quantities are exact decimal strings (3 decimals); compared in thousandths. */
export function toMilli(q: string | number | { toString(): string }): number {
  const s = String(q);
  const [i, f = ""] = s.replace("-", "").split(".");
  const v = Number(i) * 1000 + Number((f + "000").slice(0, 3));
  return s.startsWith("-") ? -v : v;
}

export function fromMilli(m: number): string {
  const sign = m < 0 ? "-" : "";
  const a = Math.abs(m);
  const f = String(a % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${sign}${Math.floor(a / 1000)}${f ? `.${f}` : ""}`;
}

export type LineLimitError = "warehouse.lineMissing" | "warehouse.overLimit";

/**
 * Checks per-line quantities against an upper limit (requested when
 * confirming, confirmed when shipping, shipped when receiving). Every line of
 * the order must be given exactly once.
 */
export function checkLineQuantities(
  lines: readonly { id: string; limit: string | number | { toString(): string } }[],
  given: readonly { lineId: string; quantity: string }[],
): Record<string, LineLimitError> {
  const errors: Record<string, LineLimitError> = {};
  const byId = new Map(given.map((g) => [g.lineId, g.quantity]));
  for (const l of lines) {
    const q = byId.get(l.id);
    if (q === undefined) errors[l.id] = "warehouse.lineMissing";
    else if (toMilli(q) > toMilli(l.limit)) errors[l.id] = "warehouse.overLimit";
  }
  for (const g of given) if (!lines.some((l) => l.id === g.lineId)) errors[g.lineId] = "warehouse.lineMissing";
  return errors;
}

/** Lines where less arrived than was shipped (vajaus). */
export function shortages(lines: readonly { id: string; shippedQty: unknown; receivedQty: unknown }[]) {
  return lines.filter((l) => l.shippedQty != null && l.receivedQty != null && toMilli(String(l.receivedQty)) < toMilli(String(l.shippedQty))).map((l) => l.id);
}

/**
 * Quantities still to ship per line: confirmed minus shipped so far
 * (thousandths, never negative).
 */
export function remainingToShip(lines: readonly { id: string; confirmedQty: unknown; shippedQty: unknown }[]) {
  return new Map(lines.map((l) => [l.id, Math.max(0, toMilli(String(l.confirmedQty ?? 0)) - toMilli(String(l.shippedQty ?? 0)))]));
}

/**
 * The order's status after the site acknowledges a shipment: RECEIVED when
 * the shipment was the warehouse's last one or nothing confirmed is left to
 * ship, otherwise PARTIAL (osatoimitettu).
 */
export function receiptStatus(isFinal: boolean, lines: readonly { id: string; confirmedQty: unknown; shippedQty: unknown }[]): "RECEIVED" | "PARTIAL" {
  if (isFinal) return "RECEIVED";
  return [...remainingToShip(lines).values()].some((m) => m > 0) ? "PARTIAL" : "RECEIVED";
}

/** Adds two exact quantities ("12.5" + "3" = "15.5"). */
export function addQty(a: unknown, b: unknown): string {
  return fromMilli(toMilli(String(a ?? 0)) + toMilli(String(b ?? 0)));
}
