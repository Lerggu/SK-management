import type { Tx } from "@/platform/db";
import type { PermissionKey } from "@/platform/authz";

/**
 * Company-scoped repository: every query is filtered by the company id given
 * at construction time (taken from the RequestContext, never from input).
 */
export class CompanyScopedRepo {
  constructor(
    private readonly tx: Tx,
    readonly companyId: string,
  ) {}

  /** Active employees with an e-mail address and no user account linked yet. */
  listEmployeesWithoutUser() {
    return this.tx.employee.findMany({
      where: { companyId: this.companyId, archivedAt: null, status: "ACTIVE", userId: null, email: { not: null } },
      select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });
  }

  /**
   * Links the person's employee card to their user account when the e-mail matches exactly one
   * unlinked card and the user has no card yet. Returns the linked employee id, else null.
   */
  async linkEmployeeByEmail(userId: string, email: string, actorId: string) {
    if (await this.tx.employee.findFirst({ where: { companyId: this.companyId, userId, archivedAt: null }, select: { id: true } })) return null;
    const matches = await this.tx.employee.findMany({
      where: { companyId: this.companyId, archivedAt: null, userId: null, email: { equals: email, mode: "insensitive" } },
      select: { id: true },
      take: 2,
    });
    if (matches.length !== 1) return null;
    await this.tx.employee.update({ where: { id: matches[0].id }, data: { userId, updatedById: actorId } });
    return matches[0].id;
  }

  findMemberUserByEmail(email: string) {
    return this.tx.companyMembership.findFirst({
      where: { companyId: this.companyId, user: { email: { equals: email, mode: "insensitive" } } },
      select: { id: true, userId: true, roles: { select: { role: { select: { templateKey: true } } } } },
    });
  }

  getCompany() {
    return this.tx.company.findFirst({ where: { id: this.companyId, archivedAt: null } });
  }

  updateCompany(data: { name: string; businessId: string | null; defaultLocale: string }, userId: string) {
    return this.tx.company.update({ where: { id: this.companyId }, data: { ...data, updatedById: userId } });
  }

  listMembers() {
    return this.tx.companyMembership.findMany({
      where: { companyId: this.companyId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        invitedAt: true,
        acceptedAt: true,
        user: { select: { id: true, email: true, name: true, lastSignInAt: true, phone: true, organization: true, jobTitle: true, registeredAt: true } },
        roles: { select: { role: { select: { id: true, key: true, name: true, templateKey: true } } } },
        extraPermissions: { select: { permissionKey: true }, orderBy: { permissionKey: "asc" } },
        _count: { select: { projectMemberships: { where: { archivedAt: null } } } },
      },
    });
  }

  /** Active projects of this company among `ids` (invitation project picker). */
  findOpenProjects(ids: string[]) {
    return this.tx.project.findMany({ where: { companyId: this.companyId, id: { in: ids }, archivedAt: null }, select: { id: true, code: true, name: true } });
  }

  listOpenProjects() {
    return this.tx.project.findMany({ where: { companyId: this.companyId, archivedAt: null }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } });
  }

  createProjectMembership(projectId: string, userId: string, roleId: string, actorId: string) {
    return this.tx.projectMembership.create({ data: { companyId: this.companyId, projectId, userId, roleId, createdById: actorId, updatedById: actorId } });
  }

  replaceMemberPermissions(membershipId: string, keys: string[], userId: string) {
    return this.tx.membershipPermission
      .deleteMany({ where: { companyId: this.companyId, membershipId } })
      .then(() => (keys.length ? this.tx.membershipPermission.createMany({ data: keys.map((permissionKey) => ({ companyId: this.companyId, membershipId, permissionKey, createdById: userId })) }) : null));
  }

  findMembership(membershipId: string) {
    return this.tx.companyMembership.findFirst({
      where: { id: membershipId, companyId: this.companyId },
      include: { roles: { include: { role: true } }, user: { select: { id: true, email: true } } },
    });
  }

  findMembershipByUser(userId: string) {
    return this.tx.companyMembership.findFirst({ where: { companyId: this.companyId, userId } });
  }

  listRoles() {
    return this.tx.role.findMany({
      where: { companyId: this.companyId, archivedAt: null },
      orderBy: [{ isSystem: "desc" }, { createdAt: "asc" }],
      include: { permissions: { select: { permissionKey: true } } },
    });
  }

  findRolesByIds(roleIds: string[]) {
    return this.tx.role.findMany({ where: { companyId: this.companyId, id: { in: roleIds }, archivedAt: null } });
  }

  findRole(roleId: string) {
    return this.tx.role.findFirst({
      where: { id: roleId, companyId: this.companyId, archivedAt: null },
      include: { permissions: { select: { permissionKey: true } } },
    });
  }

  async replaceMembershipRoles(membershipId: string, roleIds: string[], userId: string) {
    await this.tx.membershipRole.deleteMany({ where: { companyId: this.companyId, membershipId } });
    await this.tx.membershipRole.createMany({
      data: roleIds.map((roleId) => ({ companyId: this.companyId, membershipId, roleId, createdById: userId })),
    });
  }

  async replaceRolePermissions(roleId: string, keys: PermissionKey[], userId: string) {
    await this.tx.rolePermission.deleteMany({ where: { companyId: this.companyId, roleId } });
    await this.tx.rolePermission.createMany({
      data: keys.map((permissionKey) => ({ companyId: this.companyId, roleId, permissionKey, createdById: userId })),
    });
  }

  setMembershipStatus(membershipId: string, status: "ACTIVE" | "DISABLED", userId: string) {
    return this.tx.companyMembership.update({ where: { id: membershipId }, data: { status, updatedById: userId } });
  }

  /** Active members holding `permission` through any company role. */
  countActiveMembersWithPermission(permission: PermissionKey) {
    return this.tx.companyMembership.count({
      where: {
        companyId: this.companyId,
        status: "ACTIVE",
        OR: [{ roles: { some: { role: { archivedAt: null, permissions: { some: { permissionKey: permission } } } } } }, { extraPermissions: { some: { permissionKey: permission } } }],
      },
    });
  }

  listAuditEvents(filter: { entityType: string | null; limit: number }) {
    return this.tx.auditEvent.findMany({
      where: { companyId: this.companyId, ...(filter.entityType ? { entityType: filter.entityType } : {}) },
      orderBy: { occurredAt: "desc" },
      take: filter.limit,
    });
  }

  findUsersByIds(ids: string[]) {
    return this.tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  }
}
