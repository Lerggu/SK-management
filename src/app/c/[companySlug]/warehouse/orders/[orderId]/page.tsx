import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Pencil } from "lucide-react";
import { warehouseOrderService } from "@/modules/warehouse/service";
import { todayInDisplayZone } from "@/platform/i18n/config";
import { Button } from "@/ui/components/button";
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextareaField, TextField } from "@/ui/components/form";
import { DetailList, PageHeader, Section } from "@/ui/components/page";
import { StatusBadge } from "@/ui/components/status-badge";
import { fmtDate, fmtDateTime, isoDate } from "@/ui/format";
import { cn } from "@/ui/lib/utils";
import { loadOr404, requireCompanyContext } from "@/app/_lib/context";
import { bookGateSlotAction, confirmOrderAction, orderStepAction, receiveOrderAction, shipOrderAction } from "../../actions";
import { logisticsLocationService } from "@/modules/logistics/logistics.service";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("warehouse"))("title") };
}

const WAITING: Record<string, string> = { DRAFT: "whoSite", SUBMITTED: "whoApprover", APPROVED: "whoWarehouse", CONFIRMED: "whoShipment", SHIPPED: "whoReceipt" };

/** One warehouse order: its lines and the step that is next for this person (ADR 0038). */
export default async function WarehouseOrderPage({ params }: { params: Promise<{ companySlug: string; orderId: string }> }) {
  const { companySlug, orderId } = await params;
  const ctx = await requireCompanyContext(companySlug);
  const [o, t, format] = await Promise.all([loadOr404(warehouseOrderService.get(ctx, orderId)), getTranslations("warehouse"), getFormatter()]);
  const base = `/c/${companySlug}/warehouse`;
  const gates = o.can.bookGateSlot ? (await logisticsLocationService.list(ctx, o.site.id)).locations.filter((l) => l.kind === "GATE" && !l.archivedAt) : [];
  const step = (name: "submit" | "approve" | "reject" | "decline" | "cancel") => orderStepAction.bind(null, companySlug, o.id, name);
  const showBalance = o.lines.some((l) => l.balance !== null);
  const qty = (v: string | null, unit: string) => (v === null ? "–" : `${v.replace(".", ",")} ${unit}`);
  const history = [
    { label: t("createdAt"), at: o.createdAt },
    { label: t("submittedAt"), at: o.submittedAt },
    { label: t("approvedAt"), at: o.approvedAt },
    { label: t("confirmedAt"), at: o.confirmedAt },
    { label: t("shippedAt"), at: o.shippedAt },
    { label: t("receivedAt"), at: o.receivedAt },
    { label: t("closedAt"), at: o.status === "RECEIVED" ? null : o.closedAt },
  ].filter((h) => h.at);

  return (
    <>
      <PageHeader
        title={`${o.code} · ${o.site.name}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={o.status} label={t(`statuses.${o.status}`)} />
            {WAITING[o.status] && <span>{t("waitingFor", { who: t(WAITING[o.status]) })}</span>}
          </span>
        }
        backHref={base}
        backLabel={t("title")}
        actions={
          o.can.edit && (
            <Button asChild variant="outline">
              <Link href={`${base}/orders/${o.id}/edit`}>
                <Pencil aria-hidden /> {t("edit")}
              </Link>
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <Section title={o.code}>
          <DetailList
            items={[
              { label: t("site"), value: `${o.project.code} · ${o.site.name}` },
              { label: t("warehouse"), value: [o.warehouse.name, o.warehouse.ownerName].filter(Boolean).join(" · ") },
              { label: t("neededBy"), value: o.neededBy ? fmtDate(format, o.neededBy) : null },
              { label: t("deliveryDate"), value: o.deliveryDate ? fmtDate(format, o.deliveryDate) : null },
              { label: t("gateSlot"), value: o.delivery ? `${o.delivery.gate}, ${fmtDateTime(format, o.delivery.slotStart)}` : null },
              { label: t("note"), value: o.note },
              { label: t("decisionNote"), value: o.decisionNote },
              { label: t("warehouseNote"), value: o.warehouseNote },
              { label: t("receiptNote"), value: o.receiptNote },
            ].filter((i) => i.value)}
          />
        </Section>

        <Section title={t("lines")}>
          {o.shortages.length > 0 && <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">{t("shortages", { count: o.shortages.length })}</p>}
          <ul className="divide-y" data-testid="order-lines">
            {o.lines.map((l) => (
              <li key={l.id} className={cn("py-2", o.shortages.includes(l.id) && "bg-amber-50")} data-line={l.item.code}>
                <p className="font-medium">
                  {l.item.code} · {l.item.name}
                </p>
                <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm sm:grid-cols-5">
                  <Qty label={t("requested")} value={qty(l.requestedQty, l.item.unit)} />
                  <Qty label={t("confirmed")} value={qty(l.confirmedQty, l.item.unit)} />
                  <Qty label={t("shipped")} value={qty(l.shippedQty, l.item.unit)} />
                  <Qty label={t("received")} value={qty(l.receivedQty, l.item.unit)} />
                  {showBalance && <Qty label={t("balance")} value={qty(l.balance, l.item.unit)} />}
                </dl>
                {l.receiptNote && <p className="mt-1 text-sm text-amber-900">{l.receiptNote}</p>}
              </li>
            ))}
          </ul>
        </Section>

        {o.can.submit && (
          <div className="flex flex-wrap gap-2">
            <ActionButton action={step("submit")} variant="default">
              {t("submit")}
            </ActionButton>
          </div>
        )}

        {(o.can.approve || o.can.reject) && (
          <Section title={t("approve")}>
            <div className="grid gap-4 md:grid-cols-2">
              <ActionForm action={step("approve")} data-testid="approve-form">
                <TextareaField name="note" label={t("decisionNote")} rows={2} />
                <SubmitButton>{t("approve")}</SubmitButton>
              </ActionForm>
              <ActionForm action={step("reject")} data-testid="reject-form">
                <TextareaField name="note" label={t("reasonRequired")} rows={2} />
                <SubmitButton variant="outline">{t("reject")}</SubmitButton>
              </ActionForm>
            </div>
          </Section>
        )}

        {o.can.confirm && (
          <Section title={t("confirmTitle")}>
            <p className="mb-3 text-sm text-muted-foreground">{t("confirmHint")}</p>
            <ActionForm action={confirmOrderAction.bind(null, companySlug, o.id)} data-testid="confirm-form">
              <TextField name="deliveryDate" label={t("deliveryDate")} type="date" required defaultValue={isoDate(o.neededBy) || todayInDisplayZone()} />
              {o.lines.map((l) => (
                <TextField key={l.id} name={`lines.${l.id}`} label={`${l.item.code} · ${l.item.name} (${l.item.unit}) · ${t("requested")} ${l.requestedQty.replace(".", ",")}`} inputMode="decimal" defaultValue={l.requestedQty} />
              ))}
              <TextareaField name="note" label={t("warehouseNote")} rows={2} />
              <SubmitButton>{t("confirm")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {o.can.ship && (
          <Section title={t("shipTitle")}>
            <p className="mb-3 text-sm text-muted-foreground">{t("shipHint")}</p>
            <ActionForm action={shipOrderAction.bind(null, companySlug, o.id)} data-testid="ship-form">
              {o.lines.map((l) => (
                <TextField key={l.id} name={`lines.${l.id}`} label={`${l.item.code} · ${l.item.name} (${l.item.unit}) · ${t("balance")} ${(l.balance ?? "–").replace(".", ",")}`} inputMode="decimal" defaultValue={l.confirmedQty ?? "0"} />
              ))}
              <TextareaField name="note" label={t("warehouseNote")} rows={2} defaultValue={o.warehouseNote} />
              <SubmitButton>{t("ship")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {o.can.bookGateSlot && (
          <Section title={t("gateSlot")}>
            <p className="mb-3 text-sm text-muted-foreground">{t("gateSlotHint")}</p>
            {gates.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noGates")}</p>
            ) : (
              <ActionForm action={bookGateSlotAction.bind(null, companySlug, o.id)} className="grid gap-2 sm:grid-cols-[1fr_8rem_10rem_auto] sm:items-end" data-testid="gate-slot-form">
                <SelectField name="gateId" label={t("gate")} options={gates.map((g) => ({ value: g.id, label: g.name }))} defaultValue={gates[0].id} />
                <TextField name="startTime" label={t("startTime")} type="time" step={1800} defaultValue="08:00" required />
                <SelectField name="slots" label={t("slots")} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n * 30} min` }))} defaultValue="1" />
                <SubmitButton>{t("bookSlot")}</SubmitButton>
              </ActionForm>
            )}
          </Section>
        )}

        {o.can.receive && (
          <Section title={t("receiveTitle")}>
            <p className="mb-3 text-sm text-muted-foreground">{t("receiveHint")}</p>
            <ActionForm action={receiveOrderAction.bind(null, companySlug, o.id)} data-testid="receive-form">
              {o.lines.map((l) => (
                <div key={l.id} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[10rem_1fr]">
                  <TextField name={`lines.${l.id}`} label={`${l.item.code} (${l.item.unit})`} hint={`${t("shipped")} ${(l.shippedQty ?? "0").replace(".", ",")}`} inputMode="decimal" defaultValue={l.shippedQty ?? "0"} />
                  <TextField name={`notes.${l.id}`} label={t("lineNote")} />
                </div>
              ))}
              <TextareaField name="note" label={t("receiptNote")} rows={2} />
              {o.can.createBatches && <CheckboxField name="createBatches" label={t("createBatches")} defaultChecked />}
              <SubmitButton>{t("receive")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {o.can.decline && (
          <Section title={t("decline")}>
            <ActionForm action={step("decline")} className="max-w-xl" data-testid="decline-form">
              <TextareaField name="note" label={t("reasonRequired")} rows={2} />
              <SubmitButton variant="outline">{t("decline")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {o.can.cancel && (
          <Section title={t("cancelTitle")}>
            <ActionForm action={step("cancel")} className="max-w-xl" data-testid="cancel-form">
              <TextareaField name="note" label={t("reasonRequired")} rows={2} />
              <SubmitButton variant="outline">{t("cancel")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        <Section title={t("history")}>
          <DetailList items={history.map((h) => ({ label: h.label, value: fmtDateTime(format, h.at) }))} />
        </Section>
      </div>
    </>
  );
}

function Qty({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 sm:block">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
