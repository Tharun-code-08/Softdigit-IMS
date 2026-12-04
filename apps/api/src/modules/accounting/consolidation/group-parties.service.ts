import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlPartyType } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CompanyGroupsService } from './company-groups.service';

/** A customer or supplier of this company that is another company of its group. */
export type GroupPartyLink = {
  partyType: GlPartyType;
  partyId: string;
  code: string;
  name: string;
  groupCompanyId: string;
  /** Null when the linked company has left the group: the link stays but group reports ignore it. */
  company: { code: string; name: string } | null;
};

export type GroupParties = {
  /** The group this company is in (as its parent or a member), or null. */
  group: { name: string } | null;
  /** The group's other companies: what a customer or supplier can be linked to. */
  companies: { companyId: string; code: string; name: string }[];
  links: GroupPartyLink[];
};

/**
 * Customers and suppliers that are other companies of the group (accounting roadmap 2, slice 10.2b). Each company
 * links its own parties; group reports then take out what those parties' ledger lines show between the companies.
 * Linking posts nothing and changes no balance of the company's own.
 */
@Injectable()
export class GroupPartiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: CompanyGroupsService,
    private readonly audit: AuditService,
  ) {}

  /** The group `companyId` is in, whoever owns it: its id, name and companies. Read across companies. */
  async groupOf(companyId: string): Promise<{ id: string; name: string; companyIds: string[] } | null> {
    return TenantContext.runWithSystemAccess(async () => {
      const row = await this.prisma.companyGroupMember.findUnique({
        where: { memberCompanyId: companyId },
        select: { group: { select: { id: true, name: true, members: { select: { memberCompanyId: true } } } } },
      });
      return row ? { id: row.group.id, name: row.group.name, companyIds: row.group.members.map((m) => m.memberCompanyId) } : null;
    });
  }

  async list(companyId: string): Promise<GroupParties> {
    const group = await this.groupOf(companyId);
    const others = group ? (await this.groups.companies(group.companyIds.filter((id) => id !== companyId))).sort((a, b) => a.code.localeCompare(b.code)) : [];
    const [customers, suppliers] = await Promise.all([
      this.prisma.customer.findMany({
        where: { shop: { companyId }, groupCompanyId: { not: null } },
        select: { id: true, customerCode: true, customerName: true, groupCompanyId: true },
        orderBy: { customerCode: 'asc' },
      }),
      this.prisma.supplier.findMany({
        where: { companyId, groupCompanyId: { not: null }, deletedAt: null },
        select: { id: true, supplierCode: true, supplierName: true, groupCompanyId: true },
        orderBy: { supplierCode: 'asc' },
      }),
    ]);
    const known = new Map(others.map((c) => [c.companyId, { code: c.code, name: c.name }]));
    const company = (id: string) => known.get(id) ?? null;
    return {
      group: group ? { name: group.name } : null,
      companies: others.map(({ companyId: id, code, name }) => ({ companyId: id, code, name })),
      links: [
        ...customers.map((c) => ({ partyType: GlPartyType.CUSTOMER, partyId: c.id, code: c.customerCode, name: c.customerName, groupCompanyId: c.groupCompanyId!, company: company(c.groupCompanyId!) })),
        ...suppliers.map((s) => ({ partyType: GlPartyType.SUPPLIER, partyId: s.id, code: s.supplierCode, name: s.supplierName, groupCompanyId: s.groupCompanyId!, company: company(s.groupCompanyId!) })),
      ],
    };
  }

  /**
   * Links a customer or supplier of this company to another company of its group, or (null) unlinks it. Only a
   * company in the same group, never this company itself. Each change is audited; saving what is already there is a
   * no-op.
   */
  async link(user: RequestUser, companyId: string, input: { partyType: GlPartyType; partyId: string; groupCompanyId: string | null }): Promise<GroupParties> {
    CompanyGroupsService.assertPerson(user);
    const party = await this.party(companyId, input.partyType, input.partyId);
    if (input.groupCompanyId) {
      if (input.groupCompanyId === companyId) throw new BadRequestException('A customer or supplier cannot be this company itself');
      const group = await this.groupOf(companyId);
      if (!group) throw new BadRequestException('This company is in no group. Make a company group first');
      if (!group.companyIds.includes(input.groupCompanyId)) throw new BadRequestException('That company is not in this company’s group');
    }
    if (party.groupCompanyId === input.groupCompanyId) return this.list(companyId);

    if (input.partyType === GlPartyType.CUSTOMER) {
      await this.prisma.customer.update({ where: { id: party.id }, data: { groupCompanyId: input.groupCompanyId } });
    } else {
      await this.prisma.supplier.update({ where: { id: party.id }, data: { groupCompanyId: input.groupCompanyId } });
    }
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: input.partyType === GlPartyType.CUSTOMER ? 'CUSTOMER_GROUP_COMPANY' : 'SUPPLIER_GROUP_COMPANY',
      entityId: party.id,
      oldValues: { groupCompanyId: party.groupCompanyId },
      newValues: { groupCompanyId: input.groupCompanyId },
    });
    return this.list(companyId);
  }

  /** The company's own customer or supplier (row security keeps others out; the company filter says so outright). */
  private async party(companyId: string, partyType: GlPartyType, partyId: string): Promise<{ id: string; groupCompanyId: string | null }> {
    const row =
      partyType === GlPartyType.CUSTOMER
        ? await this.prisma.customer.findFirst({ where: { id: partyId, shop: { companyId } }, select: { id: true, groupCompanyId: true } })
        : await this.prisma.supplier.findFirst({ where: { id: partyId, companyId, deletedAt: null }, select: { id: true, groupCompanyId: true } });
    if (!row) throw new NotFoundException(partyType === GlPartyType.CUSTOMER ? 'Customer not found' : 'Supplier not found');
    return row;
  }
}
