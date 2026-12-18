"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { warehouseItemService, warehouseOrderService, warehouseService } from "@/modules/warehouse/service";
import type { ItemInput, OrderInput, StockMovementInput, WarehouseInput, WarehouseUpdateInput } from "@/modules/warehouse/schemas";
import { formInput, runAction, type ActionState } from "@/app/_lib/action";
import { requireCompanyContext } from "@/app/_lib/context";

const root = (slug: string) => `/c/${slug}/warehouse`;
const refresh = (slug: string) => revalidatePath(root(slug), "layout");
const str = (formData: FormData, key: string) => {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
};

/** Order lines from the form: parallel `itemId` and `quantity` fields; empty rows are skipped. */
function orderInput(formData: FormData): OrderInput {
  const items = formData.getAll("itemId").map(String);
  const quantities = formData.getAll("quantity").map(String);
  const lines = items.map((itemId, i) => ({ itemId, quantity: quantities[i] ?? "" })).filter((l) => l.itemId || l.quantity.trim());
  return { siteId: str(formData, "siteId"), warehouseId: str(formData, "warehouseId"), neededBy: str(formData, "neededBy"), note: str(formData, "note"), lines };
}

/** Per-line quantities from fields named `lines.<lineId>` (and notes `notes.<lineId>`). */
function lineInput(formData: FormData) {
  const lines: { lineId: string; quantity: string; note: string }[] = [];
  for (const [k, v] of formData.entries()) {
    if (typeof v === "string" && k.startsWith("lines.")) {
      const lineId = k.slice(6);
      lines.push({ lineId, quantity: v, note: str(formData, `notes.${lineId}`) });
    }
  }
  return lines;
}

export async function createOrderAction(slug: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  let id: string | null = null;
  const r = await runAction(formData, async () => {
    id = (await warehouseOrderService.create(ctx, orderInput(formData))).id;
  });
  refresh(slug);
  if (r.ok && id) redirect(`${root(slug)}/orders/${id}`);
  return r;
}

export async function updateOrderAction(slug: string, orderId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseOrderService.update(ctx, orderId, orderInput(formData)).then(() => undefined));
  refresh(slug);
  if (r.ok) redirect(`${root(slug)}/orders/${orderId}`);
  return r;
}

type Step = "submit" | "approve" | "reject" | "decline" | "cancel" | "closeRemainder";

/** Status steps without quantities (with an optional or required note). */
export async function orderStepAction(slug: string, orderId: string, step: Step, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const note = str(formData, "note");
  const r = await runAction(formData, async () => {
    if (step === "submit") await warehouseOrderService.submit(ctx, orderId);
    else if (step === "approve") await warehouseOrderService.approve(ctx, orderId, { note });
    else if (step === "reject") await warehouseOrderService.reject(ctx, orderId, { note });
    else if (step === "decline") await warehouseOrderService.decline(ctx, orderId, { note });
    else if (step === "closeRemainder") await warehouseOrderService.closeRemainder(ctx, orderId, { note });
    else await warehouseOrderService.cancel(ctx, orderId, { note });
  });
  refresh(slug);
  return r;
}

export async function confirmOrderAction(slug: string, orderId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () =>
    warehouseOrderService
      .confirm(ctx, orderId, { deliveryDate: str(formData, "deliveryDate"), note: str(formData, "note"), lines: lineInput(formData).map(({ lineId, quantity }) => ({ lineId, quantity })) })
      .then(() => undefined),
  );
  refresh(slug);
  return r;
}

/** Photos from a multi-file input (empty picks are skipped). */
async function readPhotos(formData: FormData, name = "photos") {
  const out: { fileName: string; bytes: Uint8Array }[] = [];
  for (const f of formData.getAll(name)) {
    if (typeof f === "string" || f.size === 0) continue;
    out.push({ fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  return out;
}

export async function shipOrderAction(slug: string, orderId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () =>
    warehouseOrderService.ship(ctx, orderId, { note: str(formData, "note"), final: str(formData, "final"), lines: lineInput(formData).map(({ lineId, quantity }) => ({ lineId, quantity })) }).then(() => undefined),
  );
  refresh(slug);
  return r;
}

export async function receiveOrderAction(slug: string, orderId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, async () => {
    await warehouseOrderService.receive(ctx, orderId, { note: str(formData, "note"), createBatches: str(formData, "createBatches"), lines: lineInput(formData) }, await readPhotos(formData));
  });
  refresh(slug);
  return r;
}

// ── warehouses and stock ─────────────────────────────────────────────
export async function createWarehouseAction(slug: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  let id: string | null = null;
  const r = await runAction(formData, async () => {
    id = (await warehouseService.create(ctx, formInput<WarehouseInput>(formData))).id;
  });
  refresh(slug);
  if (r.ok && id) redirect(`${root(slug)}/${id}`);
  return r;
}

export async function updateWarehouseAction(slug: string, warehouseId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseService.update(ctx, warehouseId, formInput<WarehouseUpdateInput>(formData)).then(() => undefined));
  refresh(slug);
  return r;
}

export async function archiveWarehouseAction(slug: string, warehouseId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseService.archive(ctx, warehouseId).then(() => undefined));
  refresh(slug);
  if (r.ok) redirect(root(slug));
  return r;
}

export async function createItemAction(slug: string, warehouseId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseItemService.create(ctx, warehouseId, formInput<ItemInput>(formData)).then(() => undefined));
  refresh(slug);
  return r;
}

export async function stockMovementAction(slug: string, itemId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseItemService.recordMovement(ctx, itemId, formInput<StockMovementInput>(formData)).then(() => undefined));
  refresh(slug);
  return r;
}

export async function archiveItemAction(slug: string, itemId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () => warehouseItemService.archive(ctx, itemId).then(() => undefined));
  refresh(slug);
  return r;
}

export async function bookGateSlotAction(slug: string, orderId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, () =>
    warehouseOrderService.bookGateSlot(ctx, orderId, { gateId: str(formData, "gateId"), date: str(formData, "date"), startTime: str(formData, "startTime"), slots: str(formData, "slots") }).then(() => undefined),
  );
  refresh(slug);
  revalidatePath(`/c/${slug}/logistics`, "layout");
  return r;
}

/** More photos of an arrived shipment (damage, waybill). */
export async function addReceiptPhotosAction(slug: string, shipmentId: string, _: ActionState | null, formData: FormData): Promise<ActionState> {
  const ctx = await requireCompanyContext(slug);
  const r = await runAction(formData, async () => {
    await warehouseOrderService.addReceiptPhotos(ctx, shipmentId, await readPhotos(formData));
  });
  refresh(slug);
  return r;
}
