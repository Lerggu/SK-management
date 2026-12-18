/**
 * Invitation e-mail: inviting a member sends how-to-sign-in instructions
 * (Microsoft for staff, e-mail link for external roles), never a sign-in
 * token; a missing or failing mailer never undoes the invitation; the
 * invitation can be resent while it is pending. Real PostgreSQL.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { MemoryMailer, setMailerForTests, type Mailer } from "@/platform/mail";
import { companyAdminService } from "@/modules/companies/service";
import { projectService } from "@/modules/projects/service";
import { portalService } from "@/modules/portal/service";
import { contextFor, createMember, createTenant, uniq, type Tenant } from "../helpers/fixtures";

let t: Tenant;
let mailer: MemoryMailer;
beforeAll(async () => {
  t = await createTenant("Invite");
});
afterEach(() => setMailerForTests(undefined));
const useMailer = () => {
  mailer = new MemoryMailer();
  setMailerForTests(mailer);
  return mailer;
};
const invite = async (key: Parameters<Tenant["roleId"]>[0], email = `${uniq("inv")}@example.test`) =>
  companyAdminService.inviteMember(t.ownerCtx, { email, name: "Urho Urakoitsija", roleIds: [await t.roleId(key)] });

describe("invitation e-mail", () => {
  it("tells a subcontractor to use the e-mail link, with the address prefilled and no token", async () => {
    useMailer();
    const email = `${uniq("sub")}@example.test`;
    const m = await invite("SUBCONTRACTOR", email);
    expect(m.email).toEqual({ sent: true, channel: "test" });
    expect(mailer.sent).toHaveLength(1);
    const [msg] = mailer.sent;
    expect(msg.to).toBe(email);
    expect(msg.subject).toContain("kutsui sinut");
    expect(msg.text).toContain(`/sign-in?email=${encodeURIComponent(email)}`);
    expect(msg.text).toContain("Lähetä kirjautumislinkki");
    expect(msg.text).not.toMatch(/token=/);
    const audit = await db.auditEvent.findFirst({ where: { companyId: t.companyId, action: "membership.invite_email", entityId: m.id } });
    expect(audit?.metadata).toMatchObject({ sent: true, signIn: "EMAIL_LINK" });
  });

  it("tells staff to sign in with Microsoft", async () => {
    useMailer();
    await invite("SITE_MANAGER");
    expect(mailer.sent[0].text).toContain("Kirjaudu Microsoft-tilillä");
    expect(mailer.sent[0].text).not.toContain("?email=");
  });

  it("keeps the invitation when there is no mailer or sending fails", async () => {
    setMailerForTests(null);
    const a = await invite("CLIENT");
    expect(a.email).toEqual({ sent: false, channel: "none" });
    const failing: Mailer = { kind: "test", send: async () => Promise.reject(new Error("smtp down")) };
    setMailerForTests(failing);
    const b = await invite("CLIENT");
    expect(b.email.sent).toBe(false);
    expect(await db.companyMembership.count({ where: { id: { in: [a.id, b.id] }, status: "INVITED" } })).toBe(2);
    await expect(companyAdminService.resendInvite(t.ownerCtx, b.id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("resends a pending invitation; not after sign-in, not without the permission, 404 for unknown", async () => {
    useMailer();
    const m = await invite("SUBCONTRACTOR");
    expect(await companyAdminService.resendInvite(t.ownerCtx, m.id)).toEqual({ sent: true, channel: "test" });
    expect(mailer.sent).toHaveLength(2);
    expect(await db.auditEvent.count({ where: { companyId: t.companyId, action: "membership.invite_resend", entityId: m.id } })).toBe(1);

    await db.companyMembership.update({ where: { id: m.id }, data: { status: "ACTIVE" } });
    await expect(companyAdminService.resendInvite(t.ownerCtx, m.id)).rejects.toBeInstanceOf(ValidationError);
    const pm = await createMember(t, "PROJECT_MANAGER");
    await expect(companyAdminService.resendInvite(pm, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(companyAdminService.resendInvite(t.ownerCtx, "01900000-0000-7000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("adds the invited person to the chosen projects so the portal is not empty", async () => {
    useMailer();
    const p1 = await projectService.create(t.ownerCtx, { code: uniq("P"), name: "Mikkeli" });
    const p2 = await projectService.create(t.ownerCtx, { code: uniq("P"), name: "Kouvola" });
    expect((await companyAdminService.invitableProjects(t.ownerCtx)).map((p) => p.id)).toEqual(expect.arrayContaining([p1.id, p2.id]));
    const roleIds = [await t.roleId("SITE_MANAGER"), await t.roleId("SUBCONTRACTOR")];
    const m = await companyAdminService.inviteMember(t.ownerCtx, { email: `${uniq("sub")}@example.test`, roleIds, projectIds: [p1.id] });
    const pms = await db.projectMembership.findMany({ where: { companyId: t.companyId, userId: m.userId }, include: { role: true } });
    expect(pms.map((x) => [x.projectId, x.role.templateKey])).toEqual([[p1.id, "SUBCONTRACTOR"]]);
    expect(await db.auditEvent.count({ where: { companyId: t.companyId, action: "project_member.assign", entityId: pms[0].id } })).toBe(1);

    await db.companyMembership.update({ where: { id: m.id }, data: { status: "ACTIVE" } }); // first sign-in
    const sub = await contextFor(t, m.userId);
    expect((await portalService.projects(sub)).map((p) => p.id)).toEqual([p1.id]);
    const listed = (await companyAdminService.listMembers(t.ownerCtx)).find((x) => x.id === m.id);
    expect(listed?.projectCount).toBe(1);
  });

  it("rejects unknown or archived projects and rolls the whole invitation back", async () => {
    const p = await projectService.create(t.ownerCtx, { code: uniq("P"), name: "Arkisto" });
    await projectService.archive(t.ownerCtx, p.id);
    const email = `${uniq("x")}@example.test`;
    for (const projectIds of [[p.id], ["01900000-0000-7000-8000-000000000000"]]) {
      await expect(companyAdminService.inviteMember(t.ownerCtx, { email, roleIds: [await t.roleId("CLIENT")], projectIds })).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it("invites employees from the register in one go and links their cards", async () => {
    useMailer();
    const { employeeService } = await import("@/modules/workforce/service");
    const { hrCardService } = await import("@/modules/hr/card.service");
    const mk = (n: string, email?: string) => employeeService.create(t.ownerCtx, { employeeNumber: uniq("E"), firstName: n, lastName: "Rekisteri", email });
    const a = await mk("Aino", `${uniq("aino")}@example.test`);
    const b = await mk("Bertta", `${uniq("bertta")}@Example.test`);
    const noMail = await mk("Cecilia");
    const list = await companyAdminService.employeesWithoutAccount(t.ownerCtx);
    expect(list.map((e) => e.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(list.map((e) => e.id)).not.toContain(noMail.id);

    // External roles are never given to own personnel.
    await expect(companyAdminService.inviteEmployees(t.ownerCtx, { employeeIds: [a.id], roleIds: [await t.roleId("SUBCONTRACTOR")] })).rejects.toBeInstanceOf(ValidationError);
    const pm2 = await createMember(t, "PROJECT_MANAGER");
    await expect(companyAdminService.inviteEmployees(pm2, { employeeIds: [a.id], roleIds: [await t.roleId("EMPLOYEE")] })).rejects.toBeInstanceOf(ForbiddenError);

    const res = await companyAdminService.inviteEmployees(t.ownerCtx, { employeeIds: [a.id, b.id], roleIds: [await t.roleId("EMPLOYEE")] });
    expect(res).toMatchObject({ invited: 2, linked: 0, mailed: 2, failed: [] });
    const rows = await db.employee.findMany({ where: { id: { in: [a.id, b.id] } }, select: { id: true, userId: true, email: true } });
    expect(rows.every((r) => r.userId)).toBe(true);
    expect(await db.auditEvent.count({ where: { companyId: t.companyId, action: "employee.link_user", entityId: { in: [a.id, b.id] } } })).toBe(2);
    expect((await companyAdminService.employeesWithoutAccount(t.ownerCtx)).map((e) => e.id)).not.toContain(a.id);

    // The invited person sees what is still missing from their own card.
    const ownUserId = rows.find((r) => r.id === a.id)!.userId!;
    await db.companyMembership.updateMany({ where: { companyId: t.companyId, userId: ownUserId }, data: { status: "ACTIVE", acceptedAt: new Date() } });
    const own = await contextFor(t, ownUserId);
    expect(await hrCardService.myMissing(own)).toEqual({ employeeId: a.id, missing: ["phone", "emergency", "sizes", "selfAssessment", "cards"] });
    expect(await hrCardService.myMissing(t.ownerCtx)).toBeNull();

    // HR can ask the person by e-mail to complete their details: section names and a link only.
    const sentBefore = mailer.sent.length;
    expect(await hrCardService.completionStatus(t.ownerCtx, a.id)).toMatchObject({ account: true });
    await hrCardService.requestCompletion(t.ownerCtx, a.id);
    const req = mailer.sent[sentBefore];
    expect(req.to).toBe(rows.find((r) => r.id === a.id)!.email);
    expect(req.subject).toContain("Täydennä omat tietosi");
    expect(req.text).toContain("- vaatekoot");
    expect(req.text).toContain(`/workforce/${a.id}`);
    expect(await db.auditEvent.count({ where: { companyId: t.companyId, action: "employee.completion_request", entityId: a.id } })).toBe(1);
    // No account: nothing to send to; not for other roles.
    await expect(hrCardService.requestCompletion(t.ownerCtx, noMail.id)).rejects.toBeInstanceOf(ValidationError);
    expect(await hrCardService.completionStatus(t.ownerCtx, noMail.id)).toMatchObject({ account: false });
    await expect(hrCardService.requestCompletion(own, a.id)).rejects.toBeInstanceOf(ForbiddenError);
    // To everyone at once: both invited people still miss something.
    const all = await hrCardService.requestCompletionAll(t.ownerCtx);
    expect(all.sent).toBeGreaterThanOrEqual(2);
    expect(all.failed).toBe(0);
  });

  it("links the card when a member's e-mail is added to an employee, or the member is invited later", async () => {
    setMailerForTests(null);
    const { employeeService } = await import("@/modules/workforce/service");
    const email = `${uniq("late")}@example.test`;
    const m = await invite("SUPERVISOR", email);
    const e = await employeeService.create(t.ownerCtx, { employeeNumber: uniq("E"), firstName: "Late", lastName: "Linkki", email: email.toUpperCase() });
    expect(e.userId).toBe(m.userId);
    // A second card with the same e-mail stays unlinked: one card per person.
    const e2 = await employeeService.create(t.ownerCtx, { employeeNumber: uniq("E"), firstName: "Late", lastName: "Kakkonen", email });
    expect(e2.userId).toBeNull();
    // External members are never linked to a personnel card.
    const extMail = `${uniq("ext")}@example.test`;
    const e3 = await employeeService.create(t.ownerCtx, { employeeNumber: uniq("E"), firstName: "Eka", lastName: "Ulkoinen", email: extMail });
    await invite("SUBCONTRACTOR", extMail);
    expect((await db.employee.findUniqueOrThrow({ where: { id: e3.id } })).userId).toBeNull();
  });
});
