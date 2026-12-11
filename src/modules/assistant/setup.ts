/**
 * Guided project set-up (ADR 0031 phase 2): what a new project still lacks,
 * so the assistant can lead the person through the steps one at a time.
 * Read-only and with the person's own rights; names only, never rates or
 * identity codes.
 */
import { readClient } from "@/platform/db";
import { hasProjectPermission, type RequestContext } from "@/platform/authz";
import { todayInDisplayZone } from "@/platform/i18n/config";
import { projectService } from "@/modules/projects/service";

export const SETUP_STEPS = ["basics", "sites", "people", "logistics", "warehouse", "workforce", "schedule"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Roles a set-up usually needs in the project before work starts. */
const KEY_ROLES = ["PROJECT_MANAGER", "SITE_MANAGER"] as const;

export async function projectSetupStatus(ctx: RequestContext, projectId: string) {
  const project = await projectService.get(ctx, projectId);
  const db = readClient();
  const c = { companyId: ctx.company.id };
  const today = new Date(`${todayInDisplayZone()}T00:00:00Z`);
  const in14 = new Date(today.getTime() + 14 * 86_400_000);
  const [sites, members, warehouses, rotation, plans] = await Promise.all([
    db.site.findMany({
      where: { ...c, projectId: project.id, archivedAt: null },
      select: { id: true, name: true, logisticsLocations: { where: { archivedAt: null }, select: { kind: true, name: true } } },
      orderBy: { name: "asc" },
    }),
    db.projectMembership.findMany({ where: { ...c, projectId: project.id, archivedAt: null }, select: { role: { select: { key: true, name: true } }, membership: { select: { user: { select: { name: true } } } } } }),
    db.warehouse.count({ where: { ...c, projectId: project.id, archivedAt: null } }),
    db.rotationEntry.findMany({ where: { ...c, projectId: project.id, status: "WORK", day: { gte: today, lte: in14 } }, distinct: ["employeeId"], select: { employeeId: true } }),
    db.taktPlan.count({ where: { ...c, projectId: project.id, archivedAt: null } }),
  ]);
  const roleKeys = new Set(members.map((m) => m.role.key));
  const missingRoles = KEY_ROLES.filter((r) => !roleKeys.has(r));
  const sitesWithoutGate = sites.filter((s) => !s.logisticsLocations.some((l) => l.kind === "GATE")).map((s) => s.name);
  const done: Record<SetupStep, boolean> = {
    basics: Boolean(project.startDate && (project.customerName || project.customerId)),
    sites: sites.length > 0,
    people: missingRoles.length === 0,
    logistics: sites.length > 0 && sitesWithoutGate.length === 0,
    warehouse: warehouses > 0,
    workforce: rotation.length > 0,
    schedule: plans > 0,
  };
  return {
    project: { id: project.id, code: project.code, name: project.name, customerName: project.customerName, startDate: project.startDate, endDate: project.endDate },
    sites: sites.map((s) => ({ id: s.id, name: s.name, gates: s.logisticsLocations.filter((l) => l.kind === "GATE").map((l) => l.name), storage: s.logisticsLocations.filter((l) => l.kind === "STORAGE").map((l) => l.name) })),
    people: members.map((m) => ({ name: m.membership.user.name, role: m.role.name, roleKey: m.role.key })),
    missingRoles,
    sitesWithoutGate,
    warehouses,
    peopleInRotationNext14Days: rotation.length,
    taktPlans: plans,
    steps: SETUP_STEPS.map((key) => ({ key, done: done[key], optional: key === "warehouse" || key === "schedule" })),
    nextStep: SETUP_STEPS.find((k) => !done[k] && k !== "warehouse" && k !== "schedule") ?? null,
    canAssignPeople: hasProjectPermission(ctx, project.id, "project.members.manage"),
  };
}
