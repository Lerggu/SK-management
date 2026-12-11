import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { warehouseOrderService } from "@/modules/warehouse/service";
import { PageHeader } from "@/ui/components/page";
import { isoDate } from "@/ui/format";
import { loadOr404, requireCompanyContext } from "@/app/_lib/context";
import { OrderForm } from "../../../_components/order-form";
import { updateOrderAction } from "../../../actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("warehouse"))("edit") };
}

export default async function EditWarehouseOrderPage({ params }: { params: Promise<{ companySlug: string; orderId: string }> }) {
  const { companySlug, orderId } = await params;
  const ctx = await requireCompanyContext(companySlug);
  const [t, order, options] = await Promise.all([getTranslations("warehouse"), loadOr404(warehouseOrderService.get(ctx, orderId)), warehouseOrderService.options(ctx)]);
  if (!order.can.edit) notFound();
  return (
    <>
      <PageHeader title={t("editOrder", { code: order.code })} backHref={`/c/${companySlug}/warehouse/orders/${order.id}`} backLabel={order.code} />
      <div className="max-w-2xl rounded-xl border bg-card p-4 md:p-5">
        <OrderForm
          action={updateOrderAction.bind(null, companySlug, order.id)}
          options={options}
          submitLabel={t("saveChanges")}
          initial={{
            siteId: order.site.id,
            warehouseId: order.warehouse.id,
            neededBy: isoDate(order.neededBy),
            note: order.note ?? "",
            lines: order.lines.map((l) => ({ itemId: l.item.id, quantity: l.requestedQty })),
          }}
        />
      </div>
    </>
  );
}
