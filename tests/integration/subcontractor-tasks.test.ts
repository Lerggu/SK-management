/**
 * Subcontractor task list (ADR 0039). Real PostgreSQL.
 * Register → member linked to a subcontractor → activity assigned → the
 * subcontractor sees only its own activities, accepts and reports done.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import type { RequestContext } from "@/platform/authz";
import { projectService, siteService } from "@/modules/projects/service";
import { taktStructureService } from "@/modules/takt/structure.service";
import { taktPlanService } from "@/modules/takt/plan.service";
import { taktActivityService } from "@/modules/takt/activity.service";
import { subcontractorService, subcontractorTaskService } from "@/modules/subcontractors/service";
import { createMember, createTenant, type Tenant } from "../helpers/fixtures";

let t: Tenant;
let projectId: string;
let pm: RequestContext;
let subA: RequestContext; // Sähkö Oy
let subB: RequestContext; // Teline Oy
let activities: string[];
let sahko: string;
let teline: string;

const membershipOf = async (c: RequestContext) => c.membershipId;

beforeAll(async () => {
  t = await createTenant("Ali");
  const o = t.ownerCtx;
  projectId = (await projectService.create(o, { code: "ALI-1", name: "Aliurakkaprojekti" })).id;
  const site = await siteService.create(o, projectId, { name: "Halli" });
  const building = await taktStructureService.createBuilding(o, { siteId: site.id, name: "Rakennus" });
  const a1 = await taktStructureService.createArea(o, { buildingId: building.id, code: "A1", name: "Alue 1" });
  const a2 = await taktStructureService.createArea(o, { buildingId: building.id, code: "A2", name: "Alue 2" });
  const wp = await taktStructureService.createWorkPackage(o, projectId, { code: "KA", name: "Kaapelointi" });
  const plan = await taktPlanService.create(o, { siteId: site.id, name: "Tahti", startDate: "2026-12-14" });
  activities = [
    (await taktActivityService.create(o, plan.id, { workPackageId: wp.id, taktAreaId: a1.id })).id,
    (await taktActivityService.create(o, plan.id, { workPackageId: wp.id, taktAreaId: a2.id })).id,
  ];
  pm = await createMember(t, "PROJECT_MANAGER", [{ projectId }]);
  subA = await createMember(t, "SUBCONTRACTOR", [{ projectId }]);
  subB = await createMember(t, "SUBCONTRACTOR", [{ projectId }]);
  sahko = (await subcontractorService.create(pm, { name: "Sähkö Oy", businessId: "1234567-8" })).id;
  teline = (await subcontractorService.create(pm, { name: "Teline Oy" })).id;
});

describe("register and links", () => {
  it("keeps a register; names are unique; only planners change it", async () => {
    await expect(subcontractorService.create(pm, { name: "sähkö oy" })).rejects.toMatchObject({ status: 409 });
    await expect(subcontractorService.create(await createMember(t, "EMPLOYEE", [{ projectId }]), { name: "X" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(subcontractorService.list(subA)).rejects.toBeInstanceOf(NotFoundError);
    expect((await subcontractorService.list(pm)).map((s) => s.name)).toEqual(["Sähkö Oy", "Teline Oy"]);
  });

  it("links Subcontractor members only, by a member administrator", async () => {
    await expect(subcontractorService.linkMember(pm, await membershipOf(subA), { subcontractorId: sahko })).rejects.toBeInstanceOf(ForbiddenError);
    await subcontractorService.linkMember(t.ownerCtx, await membershipOf(subA), { subcontractorId: sahko });
    await subcontractorService.linkMember(t.ownerCtx, await membershipOf(subB), { subcontractorId: teline });
    await expect(subcontractorService.linkMember(t.ownerCtx, await membershipOf(pm), { subcontractorId: sahko })).rejects.toMatchObject({ fieldErrors: { _form: ["subcontractors.notSubcontractorMember"] } });
    const linkable = await subcontractorService.linkableMembers(t.ownerCtx);
    expect(linkable.find((m) => m.membershipId === subA.membershipId)?.subcontractorId).toBe(sahko);
    expect((await subcontractorService.list(pm)).find((s) => s.id === sahko)?.members.map((m) => m.membershipId)).toEqual([subA.membershipId]);
  });
});

describe("tasks in the portal", () => {
  it("the subcontractor sees only its own activities, accepts and reports done; the site sees it", async () => {
    await expect(subcontractorService.assignActivity(subA, activities[0], { subcontractorId: sahko })).rejects.toBeInstanceOf(NotFoundError);
    await subcontractorService.assignActivity(pm, activities[0], { subcontractorId: sahko });
    await subcontractorService.assignActivity(pm, activities[1], { subcontractorId: teline });

    const own = await subcontractorTaskService.list(subA);
    expect(own.map((a) => a.id)).toEqual([activities[0]]);
    expect(own[0]).toMatchObject({ area: "A1 Alue 1", workPackage: "KA Kaapelointi", acceptedAt: null });
    expect((await subcontractorTaskService.list(subB)).map((a) => a.id)).toEqual([activities[1]]);

    // Another subcontractor's activity does not exist for this member.
    await expect(subcontractorTaskService.accept(subA, activities[1])).rejects.toBeInstanceOf(NotFoundError);
    await subcontractorTaskService.accept(subA, activities[0]);
    await subcontractorTaskService.reportDone(subA, activities[0], { note: "Kaapelit vedetty ja merkitty" });
    await expect(subcontractorTaskService.reportDone(subA, activities[0])).rejects.toBeInstanceOf(ValidationError);
    // Reporting done does not record progress: the site does that.
    const a = await db.taktActivity.findUniqueOrThrow({ where: { id: activities[0] } });
    expect([a.progressPct, a.subDoneNote, a.subAcceptedById]).toEqual([0, "Kaapelit vedetty ja merkitty", subA.user.id]);
    const audit = (await db.auditEvent.findMany({ where: { entityId: activities[0] }, orderBy: { occurredAt: "asc" } })).map((e) => e.action);
    expect(audit).toEqual(expect.arrayContaining(["takt_activity.subcontractor", "takt_activity.sub_accept", "takt_activity.sub_done"]));
  });

  it("reporting done accepts too; reassigning starts the acknowledgements over", async () => {
    await subcontractorTaskService.reportDone(subB, activities[1]);
    expect((await db.taktActivity.findUniqueOrThrow({ where: { id: activities[1] } })).subAcceptedAt).not.toBeNull();
    await subcontractorService.assignActivity(pm, activities[1], { subcontractorId: sahko });
    const a = await db.taktActivity.findUniqueOrThrow({ where: { id: activities[1] } });
    expect([a.subAcceptedAt, a.subDoneReportedAt]).toEqual([null, null]);
    expect(await subcontractorTaskService.list(subB)).toEqual([]);
    expect((await subcontractorTaskService.list(subA)).map((x) => x.id).sort()).toEqual([...activities].sort());
  });

  it("a member without a link or without the portal sees nothing", async () => {
    const unlinked = await createMember(t, "SUBCONTRACTOR", [{ projectId }]);
    expect(await subcontractorTaskService.list(unlinked)).toEqual([]);
    await expect(subcontractorTaskService.accept(unlinked, activities[0])).rejects.toBeInstanceOf(NotFoundError);
    expect(await subcontractorTaskService.list(pm)).toEqual([]);
  });

  it("a subcontractor with open activities cannot be archived; the database refuses acknowledgements without one", async () => {
    await expect(subcontractorService.archive(pm, sahko)).rejects.toMatchObject({ fieldErrors: { _form: ["subcontractors.hasOpenActivities"] } });
    await expect(db.taktActivity.update({ where: { id: activities[0] }, data: { subcontractorId: null } })).rejects.toThrow(/takt_activities_sub_ack/);
    const empty = (await subcontractorService.create(pm, { name: "Tyhjä Oy" })).id;
    await subcontractorService.archive(pm, empty);
    expect((await subcontractorService.list(pm)).map((s) => s.name)).not.toContain("Tyhjä Oy");
  });
});
