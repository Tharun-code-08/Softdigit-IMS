import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assignableNode, defaultNodeId } from './crm-nodes';
import { Prisma } from '@prisma/client';
import { memberOf } from '../../common/auth/company-members';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { isShopScopedRole, requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateDefaultableNodeDto, CreateSalesPersonDto, UpdateDefaultableNodeDto, UpdateSalesPersonDto } from './dto/crm-groups.dto';
import { leaderGains } from './teams';
import { makesLoop } from './tree';

export type TreeKind = 'customerGroup' | 'territory' | 'salesPerson';

const LABEL: Record<TreeKind, string> = { customerGroup: 'customer group', territory: 'territory', salesPerson: 'sales person' };
const FOLDERS: Record<TreeKind, string> = { customerGroup: 'groups', territory: 'territories', salesPerson: 'teams' };

type NodeDto = CreateDefaultableNodeDto & CreateSalesPersonDto;
type NodeRow = { id: string; companyId: string; name: string; parentId: string | null; isGroup: boolean; isDefault?: boolean; isActive: boolean; userId?: string | null };
/** The three tables share their shape; Prisma's delegates differ only in type. */
type TreeTable = {
  findMany(args: unknown): Promise<NodeRow[]>;
  findFirst(args: unknown): Promise<NodeRow | null>;
  create(args: unknown): Promise<NodeRow>;
  update(args: unknown): Promise<NodeRow>;
  updateMany(args: unknown): Promise<{ count: number }>;
  delete(args: unknown): Promise<NodeRow>;
};

/**
 * B2.2: customer groups, territories and sales persons, each a tree per company (folders hold
 * nodes; customers and documents name a node that is not a folder). One default customer group and
 * one default territory per company take new customers.
 */
@Injectable()
export class CrmGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private table(kind: TreeKind, db: Prisma.TransactionClient | PrismaService = this.prisma): TreeTable {
    return db[kind] as unknown as TreeTable;
  }

  list(user: RequestUser, kind: TreeKind) {
    const companyId = requireCompanyId(user);
    const counts =
      kind === 'customerGroup'
        ? { customers: true, children: true, priceLists: true, pricingRules: true }
        : kind === 'territory'
          ? { customers: true, children: true }
          : { customers: true, children: true, salesOrders: true, invoices: true };
    return this.table(kind).findMany({
      where: { companyId },
      include: { _count: { select: counts }, ...(kind === 'salesPerson' ? { user: { select: { id: true, name: true, email: true } } } : {}) },
      orderBy: { name: 'asc' },
    });
  }

  async create(user: RequestUser, kind: TreeKind, dto: NodeDto) {
    const companyId = requireCompanyId(user);
    const nodes = await this.nodes(companyId, kind);
    await this.check(companyId, kind, null, dto, nodes);
    return this.prisma
      .$transaction(async (tx) => {
        if (kind === 'salesPerson') await this.guardLeaders(tx, user, companyId, null, dto);
        if (dto.isDefault) await this.table(kind, tx).updateMany({ where: { companyId, isDefault: true }, data: { isDefault: false } });
        return this.table(kind, tx).create({ data: { companyId, createdById: user.id, ...this.columns(kind, dto) } });
      })
      .catch((e) => this.duplicate(kind, e));
  }

  async update(user: RequestUser, kind: TreeKind, id: string, dto: UpdateDefaultableNodeDto & UpdateSalesPersonDto) {
    const companyId = requireCompanyId(user);
    const nodes = await this.nodes(companyId, kind);
    const current = nodes.find((n) => n.id === id);
    if (!current) throw new NotFoundException(`${capital(LABEL[kind])} not found`);
    await this.check(companyId, kind, current, dto, nodes);
    return this.prisma
      .$transaction(async (tx) => {
        if (kind === 'salesPerson') await this.guardLeaders(tx, user, companyId, id, dto);
        if (dto.isDefault) await this.table(kind, tx).updateMany({ where: { companyId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
        return this.table(kind, tx).update({ where: { id }, data: this.columns(kind, dto) });
      })
      .catch((e) => this.duplicate(kind, e));
  }

  async remove(user: RequestUser, kind: TreeKind, id: string) {
    const companyId = requireCompanyId(user);
    const node = await this.table(kind).findFirst({ where: { id, companyId } });
    if (!node) throw new NotFoundException(`${capital(LABEL[kind])} not found`);
    const used = await this.usage(kind, id);
    if (used) throw new BadRequestException(`This ${LABEL[kind]} has ${used}; move them first, or switch it off instead`);
    await this.table(kind).delete({ where: { id } });
    return { id, deleted: true };
  }

  /**
   * The node a customer or document may name: the company's, active and not a folder. Null passes
   * through (clears it).
   */
  assignable(companyId: string, kind: TreeKind, id: string | null | undefined): Promise<string | null | undefined> {
    return assignableNode(this.prisma, companyId, kind, id);
  }

  /** The company's default customer group or territory, when it has an active one. */
  defaultId(companyId: string, kind: 'customerGroup' | 'territory'): Promise<string | null> {
    return defaultNodeId(this.prisma, companyId, kind);
  }

  private nodes(companyId: string, kind: TreeKind) {
    return this.table(kind).findMany({ where: { companyId } });
  }

  /** The whole node after this change, checked against the tree. */
  private async check(companyId: string, kind: TreeKind, current: NodeRow | null, dto: Partial<NodeDto>, nodes: NodeRow[]) {
    const parentId = dto.parentId !== undefined ? dto.parentId : (current?.parentId ?? null);
    const isGroup = dto.isGroup ?? current?.isGroup ?? false;
    const isDefault = dto.isDefault ?? current?.isDefault ?? false;
    if (parentId) {
      const parent = nodes.find((n) => n.id === parentId);
      if (!parent) throw new BadRequestException(`The folder must be one of this company's ${FOLDERS[kind]}`);
      if (!parent.isGroup) throw new BadRequestException(`“${parent.name}” is not a folder: mark it as holding other ${FOLDERS[kind]} first`);
      if (current && makesLoop(current.id, parentId, nodes)) throw new BadRequestException(`A ${LABEL[kind]} cannot sit inside itself or one of its own`);
    }
    if (kind !== 'salesPerson' && isDefault && isGroup) throw new BadRequestException('The default takes customers, so it cannot be a folder');
    if (current && isGroup && !current.isGroup) {
      const used = await this.usage(kind, current.id, true);
      if (used) throw new BadRequestException(`This ${LABEL[kind]} has ${used}, so it cannot become a folder`);
    }
    if (current && !isGroup && current.isGroup && nodes.some((n) => n.parentId === current.id)) {
      throw new BadRequestException(`This ${LABEL[kind]} holds other ${FOLDERS[kind]}; move them out first`);
    }
    if (kind === 'salesPerson' && dto.userId) {
      const member = await this.prisma.user.count({ where: { id: dto.userId, ...memberOf(companyId, { staff: 'include' }) } });
      if (!member) throw new BadRequestException('The user must be a member of this company');
    }
  }

  /** The parts of a sales person that decide who leads whom, after this change. */
  private node(current: NodeRow | null, dto: Partial<NodeDto>) {
    return {
      id: current?.id ?? 'new',
      parentId: dto.parentId === undefined ? (current?.parentId ?? null) : dto.parentId || null,
      isGroup: dto.isGroup ?? current?.isGroup ?? false,
      isActive: dto.isActive ?? current?.isActive ?? true,
      userId: dto.userId === undefined ? (current?.userId ?? null) : dto.userId || null,
    };
  }

  /**
   * One change of the sales person tree at a time, checked against the tree as it then is: two changes that each
   * open nothing could open a team's leads together.
   */
  private async guardLeaders(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, id: string | null, dto: Partial<NodeDto>) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sales-persons:${companyId}`}, 0))`;
    const before = await this.table('salesPerson', tx).findMany({ where: { companyId } });
    const after = id === null
      ? [...before, { ...this.node(null, dto), companyId, name: '' }]
      : before.map((one) => (one.id === id ? { ...one, ...this.node(one, dto) } : one));
    this.checkLeaders(user, before, after);
  }

  /** A team leader sees the leads of the team. Whoever may not see them all cannot open them to somebody, or to themselves, here. */
  private checkLeaders(user: RequestUser, before: NodeRow[], after: NodeRow[]) {
    if (!isShopScopedRole(user.role) && holdsPermission(user.permissions, 'crm_lead:company')) return;
    if (leaderGains(before, after)) throw new ForbiddenException('A team leader sees the leads of the team. Only somebody who sees the leads of all shops can give a leader more people');
  }

  /** What still points at the node, in words ("3 customers"), or null. `assignedOnly`: ignore sub-nodes. */
  private async usage(kind: TreeKind, id: string, assignedOnly = false): Promise<string | null> {
    const counts: [number, string][] = [];
    const children = assignedOnly ? 0 : await this.table(kind).findMany({ where: { parentId: id } }).then((r) => r.length);
    counts.push([children, FOLDERS[kind] === 'teams' ? 'team members' : FOLDERS[kind] + ' inside it']);
    if (kind === 'customerGroup') {
      counts.push([await this.prisma.customer.count({ where: { customerGroupId: id } }), 'customers']);
      if (!assignedOnly) {
        counts.push([await this.prisma.priceList.count({ where: { customerGroupId: id } }), 'price lists']);
        counts.push([await this.prisma.pricingRule.count({ where: { customerGroupId: id } }), 'pricing rules']);
      }
    } else if (kind === 'territory') {
      counts.push([await this.prisma.customer.count({ where: { territoryId: id } }), 'customers']);
    } else {
      counts.push([await this.prisma.customer.count({ where: { salesPersonId: id } }), 'customers']);
      counts.push([await this.prisma.salesOrderHeader.count({ where: { salesPersonId: id } }), 'sales orders']);
      counts.push([await this.prisma.invoiceHeader.count({ where: { salesPersonId: id } }), 'invoices']);
    }
    const parts = counts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
    return parts.length ? parts.join(', ') : null;
  }

  private columns(kind: TreeKind, dto: Partial<NodeDto>) {
    return {
      name: dto.name?.trim(),
      parentId: dto.parentId === undefined ? undefined : dto.parentId || null,
      isGroup: dto.isGroup,
      isActive: dto.isActive,
      ...(kind === 'salesPerson'
        ? { userId: dto.userId === undefined ? undefined : dto.userId || null, commissionRate: dto.commissionRate === undefined ? undefined : new Prisma.Decimal(dto.commissionRate) }
        : { isDefault: dto.isDefault }),
    };
  }

  private duplicate(kind: TreeKind, error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException(`A ${LABEL[kind]} with that name already exists`);
    throw error;
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
