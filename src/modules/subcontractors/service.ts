import { readClient, runInTransaction, isUniqueViolation } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { writeAudit } from "@/platform/audit";
import { parseInput } from "@/platform/http/validation";
import { canAccessProject, hasPermission, projectIdsWithPermission, projectPermissions, type RequestContext } from "@/platform/authz";
import { requireTakt } from "@/modules/takt/access";
import { spansFor, workingCalendarFor } from "@/modules/takt/plan.service";
import { toIsoDate } from "@/modules/takt/calendar";
import { TaktRepo } from "@/modules/takt/repo";
import { linkSchema, reportDoneSchema, subcontractorSchema, type LinkInput, type ReportDoneInput, type SubcontractorInput } from "./schemas";

/**
 * Subcontractor task list (docs/adr/0039-subcontractor-tasks.md).
 *
 * The company keeps a register of subcontractors (`takt.manage`). An
 * external member with the Subcontractor role is linked to the subcontractor
 * they represent (`company.members.manage`). A takt activity names the
 * subcontractor that does the work (`takt.manage`). In the portal the
 * subcontractor sees only its own activities, accepts them and reports them
 * done (`portal.subcontractor`); progress is still recorded by the site.
 */
const anyTakt = (ctx: RequestContext, key: "takt.view" | "takt.manage") => hasPermission(ctx, key) || [...ctx.projectGrants.values()].some((g) => g.has(key));

function requireRegister(ctx: RequestContext, write: boolean) {
  if (ctx.external) throw new NotFoundError();
  const ok = write ? anyTakt(ctx, "takt.manage") : anyTakt(ctx, "takt.view") || hasPermission(ctx, "company.members.manage");
  if (!ok) throw new ForbiddenError(write ? "Missing permission takt.manage" : "Missing permission takt.view");
}

async function loadSubcontractor(ctx: RequestContext, id: string) {
  const s = await readClient().subcontractor.findFirst({ where: { id, companyId: ctx.company.id, archivedAt: null } });
  if (!s) throw new NotFoundError();
  return s;
}

function conflictOnName(e: unknown): never {
  if (isUniqueViolation(e) || (e instanceof Error && e.message.includes("subcontractors_name_active"))) throw new ConflictError("Subcontractor name in use", "name");
  throw e;
}

export const subcontractorService = {
  /** The register with the linked members and how many activities each has. */
  async list(ctx: RequestContext) {
    requireRegister(ctx, false);
    const db = readClient();
    const rows = await db.subcontractor.findMany({
      where: { companyId: ctx.company.id, archivedAt: null },
      include: {
        members: { select: { id: true, user: { select: { name: true, email: true } } } },
        _count: { select: { activities: { where: { archivedAt: null } } } },
      },
      orderBy: { name: "asc" },
    });
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      businessId: s.businessId,
      notes: s.notes,
      members: s.members.map((m) => ({ membershipId: m.id, name: m.user.name, email: m.user.email })),
      activityCount: s._count.activities,
    }));
  },

  /** External Subcontractor members that can be linked (for the register page). */
  async linkableMembers(ctx: RequestContext) {
    if (ctx.external) throw new NotFoundError();
    if (!hasPermission(ctx, "company.members.manage")) throw new ForbiddenError("Missing permission company.members.manage");
    const rows = await readClient().companyMembership.findMany({
      where: { companyId: ctx.company.id, status: { in: ["ACTIVE", "INVITED"] }, roles: { some: { role: { templateKey: "SUBCONTRACTOR" } } } },
      select: { id: true, subcontractorId: true, user: { select: { name: true, email: true, organization: true } } },
    });
    return rows.map((m) => ({ membershipId: m.id, subcontractorId: m.subcontractorId, name: m.user.name, email: m.user.email, organization: m.user.organization }));
  },

  async create(ctx: RequestContext, input: SubcontractorInput) {
    requireRegister(ctx, true);
    const data = parseInput(subcontractorSchema, input);
    return runInTransaction(async (tx) => {
      const s = await tx.subcontractor.create({ data: { ...data, companyId: ctx.company.id, createdById: ctx.user.id, updatedById: ctx.user.id } }).catch(conflictOnName);
      await writeAudit(tx, ctx, { action: "subcontractor.create", entityType: "subcontractor", entityId: s.id, after: { name: s.name, businessId: s.businessId } });
      return { id: s.id };
    });
  },

  async update(ctx: RequestContext, id: string, input: SubcontractorInput) {
    requireRegister(ctx, true);
    const data = parseInput(subcontractorSchema, input);
    const before = await loadSubcontractor(ctx, id);
    return runInTransaction(async (tx) => {
      await tx.subcontractor.update({ where: { id: before.id, companyId: ctx.company.id }, data: { ...data, updatedById: ctx.user.id } }).catch(conflictOnName);
      await writeAudit(tx, ctx, { action: "subcontractor.update", entityType: "subcontractor", entityId: before.id, before: { name: before.name, businessId: before.businessId, notes: before.notes }, after: data, diff: true });
      return { id: before.id };
    });
  },

  /** Archives a subcontractor that no open activity uses; linked members are unlinked. */
  async archive(ctx: RequestContext, id: string) {
    requireRegister(ctx, true);
    const s = await loadSubcontractor(ctx, id);
    return runInTransaction(async (tx) => {
      const open = await tx.taktActivity.count({ where: { companyId: ctx.company.id, subcontractorId: s.id, archivedAt: null, execution: { not: "COMPLETE" } } });
      if (open > 0) throw new ValidationError({ _form: ["subcontractors.hasOpenActivities"] });
      await tx.companyMembership.updateMany({ where: { companyId: ctx.company.id, subcontractorId: s.id }, data: { subcontractorId: null } });
      await tx.subcontractor.update({ where: { id: s.id, companyId: ctx.company.id }, data: { archivedAt: new Date(), updatedById: ctx.user.id } });
      await writeAudit(tx, ctx, { action: "subcontractor.archive", entityType: "subcontractor", entityId: s.id, before: { name: s.name } });
      return { id: s.id };
    });
  },

  /** Links an external Subcontractor member to the subcontractor they represent (null unlinks). */
  async linkMember(ctx: RequestContext, membershipId: string, input: LinkInput) {
    if (ctx.external) throw new NotFoundError();
    if (!hasPermission(ctx, "company.members.manage")) throw new ForbiddenError("Missing permission company.members.manage");
    const { subcontractorId } = parseInput(linkSchema, input);
    return runInTransaction(async (tx) => {
      const m = await tx.companyMembership.findFirst({ where: { id: membershipId, companyId: ctx.company.id }, select: { id: true, subcontractorId: true, roles: { select: { role: { select: { templateKey: true } } } } } });
      if (!m) throw new NotFoundError();
      if (!m.roles.some((r) => r.role.templateKey === "SUBCONTRACTOR")) throw new ValidationError({ _form: ["subcontractors.notSubcontractorMember"] });
      if (subcontractorId) await loadSubcontractor(ctx, subcontractorId);
      await tx.companyMembership.update({ where: { id: m.id, companyId: ctx.company.id }, data: { subcontractorId, updatedById: ctx.user.id } });
      await writeAudit(tx, ctx, { action: "subcontractor.link_member", entityType: "company_membership", entityId: m.id, before: { subcontractorId: m.subcontractorId }, after: { subcontractorId } });
      return { id: m.id };
    });
  },

  /** Names the subcontractor of a takt activity (null removes it); acknowledgements start over. */
  async assignActivity(ctx: RequestContext, activityId: string, input: LinkInput) {
    const { subcontractorId } = parseInput(linkSchema, input);
    return runInTransaction(async (tx) => {
      const a = await tx.taktActivity.findFirst({ where: { id: activityId, companyId: ctx.company.id, archivedAt: null }, select: { id: true, projectId: true, subcontractorId: true } });
      if (!a) throw new NotFoundError();
      requireTakt(ctx, a.projectId, "takt.manage");
      if (subcontractorId) await loadSubcontractor(ctx, subcontractorId);
      if (a.subcontractorId === subcontractorId) return { id: a.id };
      await tx.taktActivity.update({
        where: { id: a.id, companyId: ctx.company.id },
        data: { subcontractorId, subAcceptedAt: null, subAcceptedById: null, subDoneReportedAt: null, subDoneReportedById: null, subDoneNote: null, updatedById: ctx.user.id },
      });
      await writeAudit(tx, ctx, { action: "takt_activity.subcontractor", entityType: "takt_activity", entityId: a.id, projectId: a.projectId, before: { subcontractorId: a.subcontractorId }, after: { subcontractorId } });
      return { id: a.id };
    });
  },
};

/** The subcontractor the external member represents in this company, or null. */
async function ownSubcontractorId(ctx: RequestContext) {
  const m = await readClient().companyMembership.findFirst({ where: { id: ctx.membershipId, companyId: ctx.company.id }, select: { subcontractorId: true } });
  return m?.subcontractorId ?? null;
}

async function loadOwnActivity(ctx: RequestContext, activityId: string) {
  const sub = await ownSubcontractorId(ctx);
  const a = await readClient().taktActivity.findFirst({ where: { id: activityId, companyId: ctx.company.id, archivedAt: null } });
  // Another subcontractor's or an unassigned activity does not exist for this member.
  if (!a || !sub || a.subcontractorId !== sub || !canAccessProject(ctx, a.projectId) || !projectPermissions(ctx, a.projectId).has("portal.subcontractor")) throw new NotFoundError();
  return a;
}

export const subcontractorTaskService = {
  /** The member's own activities in the portal: planned dates, progress and acknowledgements. */
  async list(ctx: RequestContext, input: { projectId?: string | null } = {}) {
    const sub = await ownSubcontractorId(ctx);
    const ids = projectIdsWithPermission(ctx, "portal.subcontractor");
    if (!sub || (ids && ids.length === 0)) return [];
    const scope = input.projectId ? (ids && !ids.includes(input.projectId) ? [] : [input.projectId]) : ids;
    const db = readClient();
    const rows = await db.taktActivity.findMany({
      where: { companyId: ctx.company.id, subcontractorId: sub, archivedAt: null, plan: { archivedAt: null }, ...(scope ? { projectId: { in: scope } } : {}) },
      select: {
        id: true,
        name: true,
        planId: true,
        execution: true,
        progressPct: true,
        subAcceptedAt: true,
        subDoneReportedAt: true,
        subDoneNote: true,
        taktArea: { select: { code: true, name: true } },
        workPackage: { select: { code: true, name: true } },
        plan: { select: { name: true, site: { select: { name: true } } } },
      },
    });
    // Planned dates from the baseline, else the open version.
    const repo = new TaktRepo(db, ctx.company.id);
    const spanByActivity = new Map<string, { start: string; end: string }>();
    for (const planId of new Set(rows.map((r) => r.planId))) {
      const plan = await repo.findPlan(planId);
      if (!plan) continue;
      const version = (await repo.findBaseline(plan.id)) ?? (await repo.findOpenVersion(plan.id));
      if (!version) continue;
      const cal = await workingCalendarFor(repo, plan);
      for (const [id, s] of spansFor(cal, plan, version, await repo.listAssignments(version.id))) spanByActivity.set(id, { start: toIsoDate(s.start), end: toIsoDate(s.end) });
    }
    return rows
      .map((r) => ({
        id: r.id,
        name: r.name,
        plan: r.plan.name,
        site: r.plan.site.name,
        area: `${r.taktArea.code} ${r.taktArea.name}`,
        workPackage: `${r.workPackage.code} ${r.workPackage.name}`,
        plannedStart: spanByActivity.get(r.id)?.start ?? null,
        plannedEnd: spanByActivity.get(r.id)?.end ?? null,
        execution: r.execution,
        progressPct: r.progressPct,
        acceptedAt: r.subAcceptedAt,
        doneReportedAt: r.subDoneReportedAt,
        doneNote: r.subDoneNote,
      }))
      .sort((a, b) => (a.plannedStart ?? "9999").localeCompare(b.plannedStart ?? "9999") || a.area.localeCompare(b.area));
  },

  /** The subcontractor accepts the activity (has seen it and will do it). */
  async accept(ctx: RequestContext, activityId: string) {
    const a = await loadOwnActivity(ctx, activityId);
    if (a.subAcceptedAt) return { id: a.id };
    return runInTransaction(async (tx) => {
      await tx.taktActivity.update({ where: { id: a.id, companyId: ctx.company.id }, data: { subAcceptedAt: new Date(), subAcceptedById: ctx.user.id } });
      await writeAudit(tx, ctx, { action: "takt_activity.sub_accept", entityType: "takt_activity", entityId: a.id, projectId: a.projectId, after: { subcontractorId: a.subcontractorId } });
      return { id: a.id };
    });
  },

  /** The subcontractor reports its work done; the site still records the progress. */
  async reportDone(ctx: RequestContext, activityId: string, input: ReportDoneInput = {}) {
    const { note } = parseInput(reportDoneSchema, input);
    const a = await loadOwnActivity(ctx, activityId);
    if (a.subDoneReportedAt) throw new ValidationError({ _form: ["subcontractors.alreadyReported"] });
    return runInTransaction(async (tx) => {
      const now = new Date();
      // Reporting done also accepts an activity that was not accepted yet.
      await tx.taktActivity.update({
        where: { id: a.id, companyId: ctx.company.id },
        data: { subAcceptedAt: a.subAcceptedAt ?? now, subAcceptedById: a.subAcceptedById ?? ctx.user.id, subDoneReportedAt: now, subDoneReportedById: ctx.user.id, subDoneNote: note },
      });
      await writeAudit(tx, ctx, { action: "takt_activity.sub_done", entityType: "takt_activity", entityId: a.id, projectId: a.projectId, after: { subcontractorId: a.subcontractorId, note } });
      return { id: a.id };
    });
  },
};
