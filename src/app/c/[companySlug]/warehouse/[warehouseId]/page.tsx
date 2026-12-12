import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { warehouseItemService, warehouseService } from "@/modules/warehouse/service";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/ui/components/form";
import { DetailList, EmptyState, PageHeader, Section } from "@/ui/components/page";
import { fmtDateTime } from "@/ui/format";
import { loadOr404, requireCompanyContext } from "@/app/_lib/context";
import { archiveItemAction, archiveWarehouseAction, createItemAction, stockMovementAction, updateWarehouseAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("warehouse"))("warehouses") };
}

/** A customer's warehouse: items with stock balances; the warehouse side records stock (ADR 0038). */
export default async function WarehouseDetailPage({ params, searchParams }: { params: Promise<{ companySlug: string; warehouseId: string }>; searchParams: Promise<{ item?: string }> }) {
  const { companySlug, warehouseId } = await params;
  const { item: openItem } = await searchParams;
  const ctx = await requireCompanyContext(companySlug);
  const [w, t, format] = await Promise.all([loadOr404(warehouseService.get(ctx, warehouseId)), getTranslations("warehouse"), getFormatter()]);
  const movements = openItem && w.items.some((i) => i.id === openItem) ? await warehouseItemService.movements(ctx, openItem) : null;
  const base = `/c/${companySlug}/warehouse`;
  return (
    <>
      <PageHeader title={w.name} description={[w.project.code, w.ownerName, w.address].filter(Boolean).join(" · ")} backHref={base} backLabel={t("title")} />
      <div className="space-y-4">
        <Section title={t("items")}>
          {w.items.length === 0 ? (
            <EmptyState>{t("noItems")}</EmptyState>
          ) : (
            <ul className="divide-y" data-testid="warehouse-items">
              {w.items.map((i) => (
                <li key={i.id} className="py-2" data-item={i.code}>
                  <div className="flex items-baseline justify-between gap-3">
                    <a href={`${base}/${w.id}?item=${i.id}#item-${i.id}`} id={`item-${i.id}`} className="min-w-0 font-medium hover:underline">
                      {i.code} · {i.name}
                    </a>
                    <span className="shrink-0 text-lg font-semibold tabular-nums" data-testid="item-balance">
                      {i.balance.replace(".", ",")} {i.unit}
                    </span>
                  </div>
                  {w.can.warehouse && (
                    <details className="mt-2 rounded-lg border p-2" open={openItem === i.id}>
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium md:min-h-8">{t("stockMovement")}</summary>
                      <ActionForm action={stockMovementAction.bind(null, companySlug, i.id)} showSuccess className="mt-2 grid gap-2 sm:grid-cols-3" data-testid="stock-form">
                        <SelectField
                          name="kind"
                          label={t("movementKind")}
                          options={[
                            { value: "RECEIPT", label: t("receipt") },
                            { value: "ADJUSTMENT", label: t("adjustment") },
                          ]}
                          defaultValue="RECEIPT"
                        />
                        <TextField name="quantity" label={`${t("quantity")} (${i.unit})`} inputMode="decimal" required hint={t("adjustmentHint")} />
                        <TextField name="note" label={t("note")} />
                        <SubmitButton className="sm:col-span-3">{t("record")}</SubmitButton>
                      </ActionForm>
                      {i.balance === "0" && (
                        <ActionButton action={archiveItemAction.bind(null, companySlug, i.id)} className="mt-2">
                          {t("archiveItem")}
                        </ActionButton>
                      )}
                    </details>
                  )}
                  {openItem === i.id && movements && (
                    <div className="mt-2">
                      <p className="text-xs font-medium uppercase text-muted-foreground">{t("movements")}</p>
                      {movements.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t("noMovements")}</p>
                      ) : (
                        <ul className="text-sm">
                          {movements.map((m) => (
                            <li key={m.id} className="flex justify-between gap-2 py-0.5">
                              <span>
                                {fmtDateTime(format, m.movedAt)} · {t(`kinds.${m.kind}`)}
                                {m.note ? ` · ${m.note}` : ""}
                              </span>
                              <span className="tabular-nums">{m.quantity.replace(".", ",")}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        {w.can.warehouse && (
          <Section title={t("newItem")}>
            <ActionForm action={createItemAction.bind(null, companySlug, w.id)} showSuccess className="grid max-w-2xl gap-2 sm:grid-cols-3" data-testid="item-form">
              <TextField name="code" label={t("code")} required />
              <TextField name="name" label={t("name")} required />
              <TextField name="unit" label={t("unit")} required placeholder="kpl" />
              <SubmitButton className="sm:col-span-3">{t("addItem")}</SubmitButton>
            </ActionForm>
          </Section>
        )}

        {w.can.manage && (
          <Section title={t("editWarehouse")}>
            <ActionForm action={updateWarehouseAction.bind(null, companySlug, w.id)} showSuccess className="max-w-xl">
              <TextField name="name" label={t("name")} defaultValue={w.name} required />
              <TextField name="ownerName" label={t("ownerName")} defaultValue={w.ownerName} />
              <TextField name="address" label={t("address")} defaultValue={w.address} />
              <TextField name="notes" label={t("notes")} defaultValue={w.notes} />
              <SubmitButton>{t("saveChanges")}</SubmitButton>
            </ActionForm>
            <div className="mt-4">
              <ActionButton action={archiveWarehouseAction.bind(null, companySlug, w.id)} confirm={t("archiveConfirm")}>
                {t("archive")}
              </ActionButton>
            </div>
          </Section>
        )}

        {!w.can.warehouse && !w.can.manage && w.notes && (
          <Section title={t("notes")}>
            <DetailList items={[{ label: t("notes"), value: w.notes }]} />
          </Section>
        )}
      </div>
    </>
  );
}
