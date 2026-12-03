import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, MembershipStatus, Prisma } from '@prisma/client';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';

/** At most this many companies in a group: each group report reads every company's balances in turn. */
export const MAX_GROUP_COMPANIES = 20;

/** A company as group pages show it. */
export type GroupCompany = { companyId: string; code: string; name: string; baseCurrency: string | null };

export type GroupView = {
  id: string;
  name: string;
  baseCurrency: string | null;
  parent: GroupCompany;
  /** Every company in the group, the parent first, then by code. */
  members: (GroupCompany & { isParent: boolean; addedAt: string })[];
};

/** What the group page shows: the group this company owns, or the group it is in, owned by another company. */
export type GroupState = { group: GroupView | null; memberOf: { name: string; parent: { code: string; name: string } } | null };

/** One of the person's other companies, and why it cannot be added when it cannot. */
export type GroupCandidate = { companyId: string; code: string; name: string; baseCurrency: string | null; reason: string | null };

/**
 * Company groups for consolidated reports (accounting roadmap 2, slice 10.2a). The parent company owns its group and
 * lists the companies in it, itself included; a company is in at most one group. Adding a company needs the right to
 * close the books in the parent and in that company, so no one pulls in a company's figures without the say of
 * someone who runs its books. Every company keeps its books in the parent's currency.
 */
@Injectable()
export class CompanyGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly audit: AuditService,
  ) {}

  /** Group work acts across companies on a person's memberships: not for API keys or support sessions. */
  static assertPerson(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('Company groups need a person signed in, not an API key or support session');
  }

  async state(companyId: string): Promise<GroupState> {
    const group = await this.view(companyId);
    if (group) return { group, memberOf: null };
    const row = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyGroupMember.findUnique({
        where: { memberCompanyId: companyId },
        select: { group: { select: { name: true, company: { select: { companyCode: true, companyName: true } } } } },
      }),
    );
    return { group: null, memberOf: row ? { name: row.group.name, parent: { code: row.group.company.companyCode, name: row.group.company.companyName } } : null };
  }

  /** The group the company owns, with its companies, or null. */
  async view(companyId: string): Promise<GroupView | null> {
    const group = await this.prisma.companyGroup.findUnique({
      where: { companyId },
      select: { id: true, name: true, members: { select: { memberCompanyId: true, addedAt: true } } },
    });
    if (!group) return null;
    const companies = await this.companies(group.members.map((m) => m.memberCompanyId));
    const addedAt = new Map(group.members.map((m) => [m.memberCompanyId, m.addedAt.toISOString()]));
    const members = companies
      .map((c) => ({ ...c, isParent: c.companyId === companyId, addedAt: addedAt.get(c.companyId)! }))
      .sort((a, b) => Number(b.isParent) - Number(a.isParent) || a.code.localeCompare(b.code));
    const parent = members.find((m) => m.isParent)!;
    return { id: group.id, name: group.name, baseCurrency: parent.baseCurrency, parent, members };
  }

  /** Companies' names and book currencies (null while their books are not set up), read across companies. */
  async companies(ids: string[]): Promise<GroupCompany[]> {
    if (!ids.length) return [];
    const rows = await TenantContext.runWithSystemAccess(() =>
      this.prisma.company.findMany({
        where: { id: { in: ids } },
        select: { id: true, companyCode: true, companyName: true, accountingSettings: { select: { baseCurrency: true } } },
      }),
    );
    return rows.map((r) => ({ companyId: r.id, code: r.companyCode, name: r.companyName, baseCurrency: r.accountingSettings?.baseCurrency ?? null }));
  }

  /** The person as they are in each company: their role's permissions there, or null with no active membership. */
  async asMemberOf(user: RequestUser, companyIds: string[]): Promise<Map<string, RequestUser | null>> {
    return TenantContext.runWithSystemAccess(async () => {
      const account = await this.prisma.user.findUnique({ where: { id: user.id }, include: { role: true } });
      const out = new Map<string, RequestUser | null>();
      for (const id of companyIds) {
        out.set(id, account && account.isActive ? await resolveRequestUser(this.prisma, account, id) : null);
      }
      return out;
    });
  }

  async create(user: RequestUser, companyId: string, name: string) {
    CompanyGroupsService.assertPerson(user);
    const [self] = await this.companies([companyId]);
    if (!self?.baseCurrency) throw new BadRequestException('Set up the books before making a company group');
    try {
      const group = await this.prisma.$transaction(async (tx) => {
        const created = await tx.companyGroup.create({ data: { companyId, name, createdById: user.id }, select: { id: true } });
        await tx.companyGroupMember.create({ data: { companyId, groupId: created.id, memberCompanyId: companyId, addedById: user.id } });
        return created;
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'COMPANY_GROUP', entityId: group.id, newValues: { name } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const state = await this.state(companyId);
        if (state.group) throw new ConflictException({ code: 'GROUP_EXISTS', message: 'This company already has a group' });
        if (state.memberOf) {
          throw new ConflictException({ code: 'COMPANY_IN_GROUP', message: `This company is in ${state.memberOf.name}, the group of ${state.memberOf.parent.code} ${state.memberOf.parent.name}` });
        }
      }
      throw e;
    }
    return this.state(companyId);
  }

  async rename(user: RequestUser, companyId: string, name: string) {
    CompanyGroupsService.assertPerson(user);
    const group = await this.owned(companyId);
    await this.prisma.companyGroup.update({ where: { id: group.id }, data: { name } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'COMPANY_GROUP', entityId: group.id, oldValues: { name: group.name }, newValues: { name } });
    return this.state(companyId);
  }

  /** Ends the group: its companies are free to join another. Their books are untouched. */
  async remove(user: RequestUser, companyId: string) {
    CompanyGroupsService.assertPerson(user);
    const group = await this.owned(companyId);
    const members = await this.prisma.companyGroupMember.findMany({ where: { groupId: group.id }, select: { memberCompanyId: true } });
    await this.prisma.companyGroup.delete({ where: { id: group.id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'COMPANY_GROUP', entityId: group.id, oldValues: { name: group.name } });
    for (const m of members) {
      if (m.memberCompanyId !== companyId) await this.memberAudit(user, m.memberCompanyId, AuditAction.DELETE, group, companyId);
    }
    return this.state(companyId);
  }

  /**
   * The person's other companies, each with why it cannot be added, if it cannot: the person must be able to close
   * its books, it must use accounting with its books set up in the group's currency, and be in no group yet.
   */
  async candidates(user: RequestUser, companyId: string): Promise<GroupCandidate[]> {
    CompanyGroupsService.assertPerson(user);
    const group = await this.owned(companyId);
    const memberships = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.findMany({ where: { userId: user.id, status: MembershipStatus.ACTIVE, companyId: { not: companyId } }, select: { companyId: true } }),
    );
    const ids = memberships.map((m) => m.companyId);
    const [companies, taken] = await Promise.all([
      this.companies(ids),
      TenantContext.runWithSystemAccess(() => this.prisma.companyGroupMember.findMany({ where: { memberCompanyId: { in: ids } }, select: { memberCompanyId: true, groupId: true } })),
    ]);
    const inGroup = new Map(taken.map((t) => [t.memberCompanyId, t.groupId]));
    const [parent] = await this.companies([companyId]);
    const out: GroupCandidate[] = [];
    for (const company of companies.sort((a, b) => a.code.localeCompare(b.code))) {
      const groupId = inGroup.get(company.companyId);
      const reason = groupId === group.id ? 'Already in this group' : groupId ? 'In another group' : await this.refusal(user, company, parent.baseCurrency);
      out.push({ ...company, reason });
    }
    return out;
  }

  async addMember(user: RequestUser, companyId: string, memberCompanyId: string) {
    CompanyGroupsService.assertPerson(user);
    const group = await this.owned(companyId);
    if (memberCompanyId === companyId) throw new BadRequestException('This company is already in its own group');
    if ((await this.prisma.companyGroupMember.count({ where: { groupId: group.id } })) >= MAX_GROUP_COMPANIES) {
      throw new BadRequestException(`A group can have at most ${MAX_GROUP_COMPANIES} companies`);
    }
    const [parent] = await this.companies([companyId]);
    const [member] = await this.companies([memberCompanyId]);
    // An unknown company and one the person does not belong to read the same, so neither tells which companies exist.
    const access = (await this.asMemberOf(user, [memberCompanyId])).get(memberCompanyId);
    if (!member || !access) throw new ForbiddenException('You can only add a company you belong to');
    const reason = await this.refusal(user, member, parent.baseCurrency, access);
    if (reason) throw new BadRequestException(`${member.code} ${member.name} cannot join the group: ${reason[0].toLowerCase()}${reason.slice(1)}`);
    try {
      await this.prisma.companyGroupMember.create({ data: { companyId, groupId: group.id, memberCompanyId, addedById: user.id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ code: 'COMPANY_IN_GROUP', message: `${member.code} ${member.name} is already in a group` });
      }
      throw e;
    }
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'COMPANY_GROUP', entityId: group.id, newValues: { added: member.code } });
    await this.memberAudit(user, memberCompanyId, AuditAction.CREATE, group, companyId);
    return this.state(companyId);
  }

  async removeMember(user: RequestUser, companyId: string, memberCompanyId: string) {
    CompanyGroupsService.assertPerson(user);
    const group = await this.owned(companyId);
    if (memberCompanyId === companyId) throw new BadRequestException('The parent company stays in its group; delete the group instead');
    const row = await this.prisma.companyGroupMember.findFirst({ where: { groupId: group.id, memberCompanyId }, select: { id: true } });
    if (!row) throw new NotFoundException('That company is not in this group');
    const [member] = await this.companies([memberCompanyId]);
    await this.prisma.companyGroupMember.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'COMPANY_GROUP', entityId: group.id, newValues: { removed: member?.code ?? memberCompanyId } });
    await this.memberAudit(user, memberCompanyId, AuditAction.DELETE, group, companyId);
    return this.state(companyId);
  }

  private async owned(companyId: string) {
    const group = await this.prisma.companyGroup.findUnique({ where: { companyId }, select: { id: true, name: true } });
    if (!group) throw new NotFoundException('This company has no group yet');
    return group;
  }

  /** Why a company the person belongs to cannot join, or null when it can. */
  private async refusal(user: RequestUser, company: GroupCompany, currency: string | null, known?: RequestUser | null): Promise<string | null> {
    const access = known === undefined ? (await this.asMemberOf(user, [company.companyId])).get(company.companyId) : known;
    if (!access || !holdsPermission(access.permissions, 'accounting:close')) return 'You need the right to close the books there';
    if (!(await this.modules.isEnabled(company.companyId, null, 'accounting'))) return 'Accounting is not turned on there';
    if (!company.baseCurrency) return 'Its books are not set up';
    if (company.baseCurrency !== currency) return `Its books are in ${company.baseCurrency}; the group's are in ${currency}`;
    return null;
  }

  /** The joining or leaving in the member company's own audit trail too. */
  private memberAudit(user: RequestUser, memberCompanyId: string, action: AuditAction, group: { id: string; name: string }, parentId: string) {
    // Written as the member company: its audit rows belong to it under row security.
    return TenantContext.run({ companyId: memberCompanyId, inRLSTx: false, systemAccess: false }, () =>
      this.audit.log({
        companyId: memberCompanyId,
        userId: user.id,
        action,
        entityType: 'COMPANY_GROUP_MEMBERSHIP',
        entityId: group.id,
        newValues: { group: group.name, parentCompanyId: parentId },
      }),
    );
  }
}
