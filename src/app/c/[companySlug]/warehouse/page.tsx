import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { warehouseCaps, warehouseOrderService, warehouseService } from "@/modules/warehouse/service";
import { projectService } from "@/modules/projects/service";
import { Button } from "@/ui/components/button";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/ui/components/form";
import { EmptyState, PageHeader, RowLink, RowList, Section } from "@/ui/components/page";
import { StatusBadge } from "@/ui/components/status-badge";
import { fmtDate } from "@/ui/format";
import { cn } from "@/ui/lib/utils";
import { requireCompanyContext } from "@/app/_lib/context";
import { createWarehouseAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("warehouse"))("title") };
}

const FILTERS = { open: "OPEN", closed: "CLOSED", all: "ALL" } as const;

/** Warehouse orders (ADR 0038): orders first, then the warehouses and their stock. */
export default async function WarehousePage({ params, searchParams }: { params: Promise<{ companySlug: string }>; searchParams: Promise<{ status?: string }> }) {
  const { companySlug } = await params;
  const { status } = await searchParams;
  const filter = (status && status in FILTERS ? status : "open") as keyof typeof FILTERS;
  const ctx = await requireCompanyContext(companySlug);
  const [t, format, orders, warehouses, options] = await Promise.all([
    getTranslations("warehouse"),
    getFormatter(),
    warehouseOrderService.list(ctx, { status: FILTERS[filter] }),
    warehouseService.list(ctx),
    warehouseOrderService.options(ctx),
  ]);
  // An external member with no warehouse to act for (client, subcontractor) has nothing here.
  if (ctx.external && warehouses.length === 0 && orders.length === 0) notFound();
  const base = `/c/${companySlug}/warehouse`;
  // Projects where the member may set up a warehouse.
  const manageable = ctx.external ? [] : (await projectService.list(ctx)).filter((p) => warehouseCaps(ctx, p.id).manage);
  const actsForWarehouse = warehouses.some((w) => w.can.warehouse && !w.can.order);
  return (
    <>
      <PageHeader
        title={t("title")}
        description={actsForWarehouse ? t("introWarehouse") : t("intro")}
        actions={
          options.sites.length > 0 && (
            <Button asChild size="lg">
              <Link href={`${base}/new`} data-testid="new-warehouse-order">
                <Plus aria-hidden /> {t("newOrder")}
              </Link>
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <Section title={t("orders")}>
          <nav className="mb-3 flex gap-2" aria-label={t("orders")}>
            {(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((k) => (
              <Link
                key={k}
                href={k === "open" ? base : `${base}?status=${k}`}
                aria-current={k === filter ? "page" : undefined}
                className={cn("inline-flex min-h-11 items-center rounded-full border px-4 text-sm md:min-h-8", k === filter ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                {t(k === "open" ? "filterOpen" : k === "closed" ? "filterClosed" : "filterAll")}
              </Link>
            ))}
          </nav>
          {orders.length === 0 ? (
            <EmptyState>{t("noOrders")}</EmptyState>
          ) : (
            <RowList>
              {orders.map((o) => (
                <RowLink
                  key={o.id}
                  href={`${base}/orders/${o.id}`}
                  title={`${o.code} · ${o.site}`}
                  subtitle={`${o.warehouse} · ${t("lineCount", { count: o.lineCount })}`}
                  meta={o.deliveryDate ? `${t("deliveryDate")} ${fmtDate(format, o.deliveryDate)}` : o.neededBy ? `${t("neededBy")} ${fmtDate(format, o.neededBy)}` : fmtDate(format, o.createdAt)}
                  badge={<StatusBadge status={o.status} label={t(`statuses.${o.status}`)} />}
                />
              ))}
            </RowList>
          )}
        </Section>

        <Section title={t("warehouses")}>
          {warehouses.length === 0 ? (
            <EmptyState>{t("noWarehouses")}</EmptyState>
          ) : (
            <RowList>
              {warehouses.map((w) => (
                <RowLink
                  key={w.id}
                  href={`${base}/${w.id}`}
                  title={w.name}
                  subtitle={[w.project.code, w.ownerName].filter(Boolean).join(" · ")}
                  meta={`${t("itemCount", { count: w.itemCount })} · ${t("openOrders", { count: w.openOrders })}`}
                />
              ))}
            </RowList>
          )}
        </Section>

        {manageable.length > 0 && (
          <Section title={t("newWarehouse")}>
            <ActionForm action={createWarehouseAction.bind(null, companySlug)} className="max-w-xl" data-testid="warehouse-form">
              <SelectField name="projectId" label={t("project")} options={manageable.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} required />
              <TextField name="name" label={t("name")} required />
              <TextField name="ownerName" label={t("ownerName")} />
              <TextField name="address" label={t("address")} />
              <SubmitButton>{t("create")}</SubmitButton>
            </ActionForm>
          </Section>
        )}
      </div>
    </>
  );
}
