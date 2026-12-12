import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { warehouseOrderService } from "@/modules/warehouse/service";
import { PageHeader } from "@/ui/components/page";
import { requireCompanyContext } from "@/app/_lib/context";
import { OrderForm } from "../_components/order-form";
import { createOrderAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("warehouse"))("newOrder") };
}

export default async function NewWarehouseOrderPage({ params }: { params: Promise<{ companySlug: string }> }) {
  const { companySlug } = await params;
  const ctx = await requireCompanyContext(companySlug);
  const [t, options] = await Promise.all([getTranslations("warehouse"), warehouseOrderService.options(ctx)]);
  if (options.sites.length === 0) notFound();
  return (
    <>
      <PageHeader title={t("newOrder")} description={t("intro")} backHref={`/c/${companySlug}/warehouse`} backLabel={t("title")} />
      <div className="max-w-2xl rounded-xl border bg-card p-4 md:p-5">
        <OrderForm action={createOrderAction.bind(null, companySlug)} options={options} submitLabel={t("saveDraft")} />
      </div>
    </>
  );
}
