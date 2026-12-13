import { readClient } from "@/platform/db";
import { resolvePermissions, type PermissionKey, type RequestContext } from "@/platform/authz";
import { getMailer } from "@/platform/mail";
import { appBaseUrl } from "@/platform/config/env";
import { translate } from "@/platform/i18n/translate";
import { orderCode, type OrderStep } from "./rules";

const roleSelect = { templateKey: true, projectAccess: true, permissions: { select: { permissionKey: true } } } as const;
const toGrant = (r: { templateKey: string | null; projectAccess: "ALL" | "ASSIGNED"; permissions: { permissionKey: string }[] }) => ({
  templateKey: r.templateKey,
  projectAccess: r.projectAccess,
  permissions: r.permissions.map((p) => p.permissionKey),
});

/** Active members holding `permission` in the project (capability, never role names). */
export async function membersWith(companyId: string, projectId: string, permission: PermissionKey) {
  const members = await readClient().companyMembership.findMany({
    where: { companyId, status: "ACTIVE", user: { status: "ACTIVE", archivedAt: null } },
    select: {
      userId: true,
      user: { select: { email: true, locale: true } },
      roles: { where: { role: { archivedAt: null } }, select: { role: { select: roleSelect } } },
      projectMemberships: { where: { projectId, archivedAt: null, role: { archivedAt: null } }, select: { projectId: true, role: { select: roleSelect } } },
      extraPermissions: { select: { permissionKey: true } },
    },
  });
  return members.filter((m) => {
    const r = resolvePermissions(
      m.roles.map((x) => toGrant(x.role)),
      m.projectMemberships.map((pm) => ({ projectId: pm.projectId, role: toGrant(pm.role) })),
      m.extraPermissions.map((x) => x.permissionKey),
    );
    if (r.projectAccess !== "ALL" && !r.projectGrants.has(projectId)) return false;
    return r.permissions.has(permission) || (r.projectGrants.get(projectId)?.has(permission) ?? false);
  });
}

/** Who hears about each step: the next party in the chain (ADR 0038). */
const NEXT_PARTY: Partial<Record<OrderStep, "approvers" | "warehouse" | "site">> = {
  submit: "approvers",
  approve: "warehouse",
  confirm: "site",
  decline: "site",
  ship: "site",
  reject: "site",
  cancel: "warehouse",
  receive: "warehouse",
  closeRemainder: "site",
};

/**
 * E-mails the next party of a warehouse order step. Runs after the step's
 * transaction commits; a mail failure never undoes the step. The message
 * carries the order number, site and status only, and a link.
 */
export async function notifyOrderStep(ctx: RequestContext, orderId: string, step: OrderStep) {
  const party = NEXT_PARTY[step];
  const mailer = getMailer();
  if (!party || !mailer) return { sent: 0 };
  try {
    const db = readClient();
    const order = await db.warehouseOrder.findFirst({
      where: { id: orderId, companyId: ctx.company.id },
      select: { id: true, number: true, status: true, projectId: true, approvedAt: true, createdById: true, submittedById: true, site: { select: { name: true } }, warehouse: { select: { name: true } } },
    });
    if (!order) return { sent: 0 };
    // The warehouse never saw an order cancelled before approval.
    if (step === "cancel" && !order.approvedAt) return { sent: 0 };
    let recipients: { userId: string; user: { email: string; locale: string | null } }[] = [];
    if (party === "approvers") recipients = await membersWith(ctx.company.id, order.projectId, "warehouse.approve");
    else if (party === "warehouse") recipients = await membersWith(ctx.company.id, order.projectId, "portal.warehouse");
    else {
      const ids = [...new Set([order.createdById, order.submittedById].filter((x): x is string => !!x))];
      const users = await db.user.findMany({ where: { id: { in: ids }, status: "ACTIVE", archivedAt: null }, select: { id: true, email: true, locale: true } });
      recipients = users.map((u) => ({ userId: u.id, user: { email: u.email, locale: u.locale } }));
    }
    const link = `${appBaseUrl()}/c/${ctx.company.slug}/warehouse/orders/${order.id}`;
    let sent = 0;
    for (const r of recipients.filter((x) => x.userId !== ctx.user.id)) {
      const params = { code: orderCode(order.number), site: order.site.name, warehouse: order.warehouse.name, status: translate(r.user.locale, `warehouse.statuses.${order.status}`), link };
      try {
        await mailer.send({ to: r.user.email, subject: translate(r.user.locale, "mail.warehouseOrderSubject", params), text: translate(r.user.locale, "mail.warehouseOrderBody", params) });
        sent += 1;
      } catch (e) {
        console.error("warehouse order notification failed", { orderId, step, error: (e as Error).message });
      }
    }
    return { sent };
  } catch (e) {
    console.error("warehouse order notification failed", { orderId, step, error: (e as Error).message });
    return { sent: 0 };
  }
}
