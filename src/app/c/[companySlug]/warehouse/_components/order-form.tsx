"use client";

import { useContext, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/ui/components/button";
import { ActionForm, FormStateContext, SubmitButton, TextareaField, TextField } from "@/ui/components/form";
import type { FormState } from "@/ui/components/form";

type Item = { id: string; code: string; name: string; unit: string };
type Options = { sites: { id: string; name: string; projectId: string }[]; warehouses: { id: string; name: string; projectId: string; items: Item[] }[] };
type Line = { key: number; itemId: string; quantity: string };

/**
 * New or draft warehouse order (ADR 0038): pick the site, then the warehouse
 * of the same project, then items and quantities. Large touch targets; the
 * rows stay as typed when the server reports an error.
 */
export function OrderForm({
  action,
  options,
  initial,
  submitLabel,
}: {
  action: (state: FormState | null, formData: FormData) => Promise<FormState>;
  options: Options;
  initial?: { siteId: string; warehouseId: string; neededBy: string; note: string; lines: { itemId: string; quantity: string }[] };
  submitLabel: string;
}) {
  const t = useTranslations("warehouse");
  const [siteId, setSiteId] = useState(initial?.siteId ?? (options.sites.length === 1 ? options.sites[0].id : ""));
  const projectId = options.sites.find((s) => s.id === siteId)?.projectId ?? null;
  const warehouses = options.warehouses.filter((w) => w.projectId === projectId);
  const [warehouseId, setWarehouseId] = useState(initial?.warehouseId ?? "");
  const current = warehouses.find((w) => w.id === warehouseId) ?? (warehouses.length === 1 ? warehouses[0] : null);
  const [lines, setLines] = useState<Line[]>(() => (initial?.lines.length ? initial.lines : [{ itemId: "", quantity: "" }]).map((l, i) => ({ key: i, ...l })));
  const [nextKey, setNextKey] = useState(lines.length);
  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <ActionForm action={action} data-testid="warehouse-order-form">
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{t("site")}</span>
        <select
          name="siteId"
          value={siteId}
          onChange={(e) => {
            setSiteId(e.target.value);
            setWarehouseId("");
          }}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base md:h-9 md:text-sm"
          required
        >
          <option value="">{t("chooseSite")}</option>
          {options.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <FieldError name="siteId" />
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{t("warehouse")}</span>
        <select
          name="warehouseId"
          value={current?.id ?? ""}
          onChange={(e) => setWarehouseId(e.target.value)}
          disabled={!projectId}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base disabled:opacity-60 md:h-9 md:text-sm"
          required
        >
          <option value="">{t("chooseWarehouse")}</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <FieldError name="warehouseId" />

      <fieldset className="space-y-2" data-testid="order-lines">
        <legend className="text-sm font-medium">{t("lines")}</legend>
        {current && current.items.length === 0 && <p className="text-sm text-muted-foreground">{t("noItems")}</p>}
        {lines.map((l, i) => (
          <div key={l.key} className="flex flex-wrap items-end gap-2 rounded-lg border p-2 sm:flex-nowrap" data-line={i}>
            <label className="min-w-0 flex-1 basis-full space-y-1 text-xs text-muted-foreground sm:basis-auto">
              <span>{t("item")}</span>
              <select
                name="itemId"
                value={l.itemId}
                onChange={(e) => set(l.key, { itemId: e.target.value })}
                aria-label={`${t("item")} ${i + 1}`}
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground md:h-9 md:text-sm"
              >
                <option value="">{t("chooseItem")}</option>
                {(current?.items ?? []).map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.code} · {it.name} ({it.unit})
                  </option>
                ))}
              </select>
            </label>
            <label className="w-28 space-y-1 text-xs text-muted-foreground">
              <span>
                {t("quantity")}
                {current?.items.find((it) => it.id === l.itemId) ? ` (${current.items.find((it) => it.id === l.itemId)!.unit})` : ""}
              </span>
              <input
                name="quantity"
                inputMode="decimal"
                value={l.quantity}
                onChange={(e) => set(l.key, { quantity: e.target.value })}
                aria-label={`${t("quantity")} ${i + 1}`}
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground md:h-9 md:text-sm"
              />
            </label>
            <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={t("removeLine")} onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [{ ...ls[0], itemId: "", quantity: "" }]))}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <FieldError name="lines" />
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          onClick={() => {
            setLines((ls) => [...ls, { key: nextKey, itemId: "", quantity: "" }]);
            setNextKey((k) => k + 1);
          }}
        >
          <Plus aria-hidden /> {t("addLine")}
        </Button>
      </fieldset>

      <TextField name="neededBy" label={t("neededBy")} type="date" defaultValue={initial?.neededBy} />
      <TextareaField name="note" label={t("note")} defaultValue={initial?.note} />
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}

/** Field errors of the custom inputs above (and per-row errors of the lines). */
function FieldError({ name }: { name: string }) {
  const state = useContext(FormStateContext);
  const t = useTranslations();
  const keys = Object.entries(state?.fieldErrors ?? {})
    .filter(([k]) => k === name || k.startsWith(`${name}.`))
    .flatMap(([, v]) => v);
  if (!keys.length) return null;
  return (
    <p role="alert" className="text-xs font-medium text-destructive">
      {[...new Set(keys)].map((k) => t(k)).join(" ")}
    </p>
  );
}
