import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type CrmSegment, type Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { managesShop, type CrmScope } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import { AudienceService, type Audience } from './audience.service';
import { CAMPAIGN_LIMITS } from './campaign-limits';
import type { CrmSetup } from '../setup/crm-setup.schema';
import type { CountSegmentDto, SegmentDto } from './campaigns.dto';
import { ofLeads, readSegment, type LeadCondition, type SegmentCondition, type SegmentDefinition } from './segment-definition';

const FIRST = 10;
const conditions = (definition: SegmentDefinition): (SegmentCondition | LeadCondition)[] => definition.all;
const uses = (row: CrmSegment, fields: ReadonlySet<string>) => conditions(row.definition as SegmentDefinition).some((one) => one.kind === 'field' && fields.has(one.key));
const json = (row: CrmSegment) => ({ id: row.id, name: row.name, shopId: row.shopId, definition: row.definition as SegmentDefinition });

/** Groups of customers that update themselves (#1098). They are of one shop, and for whoever manages it. */
@Injectable()
export class SegmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audience: AudienceService,
    private readonly audit: AuditService,
  ) {}

  /** What this person may work with: the shops whose leads they manage. Customers are shop data, so that right is needed too. */
  async open(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('Campaigns are not for API keys or support access');
    const found = await this.leads.open(user);
    assertFeature(found.setup, 'campaigns');
    if (!holdsPermission(user.permissions, 'shop:read')) throw new ForbiddenException('You may not see customers');
    const { scope } = found;
    return { ...found, where: { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.managedShopIds } }) } satisfies Prisma.CrmSegmentWhereInput };
  }

  /** The same answer for a shop of another company and one the person does not manage. */
  async shop(scope: CrmScope, shopId: string): Promise<{ id: string; shopName: string }> {
    const shop = managesShop(scope, shopId) ? await this.prisma.shop.findFirst({ where: { id: shopId, companyId: scope.companyId, isActive: true }, select: { id: true, shopName: true } }) : null;
    if (!shop) throw new ForbiddenException('You do not manage this shop');
    return shop;
  }

  async list(user: RequestUser) {
    const { scope, where } = await this.open(user);
    const kept = await this.keptFrom(user, scope.companyId);
    const rows = await this.prisma.crmSegment.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: CAMPAIGN_LIMITS.segments });
    return rows.filter((row) => !uses(row, kept)).map(json);
  }

  /** Customer fields this person may not read. A group made of one would tell them who has which value. */
  private async keptFrom(user: RequestUser, companyId: string): Promise<ReadonlySet<string>> {
    const rows = await this.prisma.customFieldDefinition.findMany({ where: { companyId, moduleKey: 'customers', NOT: { readRoles: { isEmpty: true } } }, select: { fieldKey: true, readRoles: true } });
    return new Set(rows.filter((one) => !one.readRoles.includes(user.role)).map((one) => one.fieldKey));
  }

  async one(user: RequestUser, id: string): Promise<CrmSegment> {
    const { scope, where } = await this.open(user);
    const row = await this.prisma.crmSegment.findFirst({ where: { ...where, id } });
    if (!row || uses(row, await this.keptFrom(user, scope.companyId))) throw new NotFoundException('Group not found');
    return row;
  }

  /** What a condition can be made of in this shop. A custom field that is kept from this person is not offered. */
  async choices(user: RequestUser, shopId: string) {
    const { scope } = await this.open(user);
    await this.shop(scope, shopId);
    const companyId = scope.companyId;
    const [categories, groups, fields] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId }, distinct: ['category'], orderBy: { category: 'asc' }, select: { category: true }, take: 300 }),
      this.prisma.customerGroup.findMany({ where: { companyId, isActive: true, isGroup: false }, orderBy: { name: 'asc' }, select: { id: true, name: true }, take: 300 }),
      this.fields(user, companyId),
    ]);
    return { categories: categories.map((one) => one.category).filter(Boolean), groups, fields: fields.map((one) => ({ key: one.fieldKey, name: one.label })) };
  }

  private async fields(user: RequestUser, companyId: string) {
    const rows = await this.prisma.customFieldDefinition.findMany({ where: { companyId, moduleKey: 'customers', archivedAt: null }, orderBy: { sortOrder: 'asc' }, select: { fieldKey: true, label: true, readRoles: true } });
    return rows.filter((one) => one.readRoles.length === 0 || one.readRoles.includes(user.role));
  }

  /** How many are in it, and how many of them may be written to. */
  async count(user: RequestUser, dto: CountSegmentDto) {
    const { scope, setup } = await this.open(user);
    await this.shop(scope, dto.shopId);
    const definition = await this.usable(user, scope.companyId, setup, dto.definition);
    if (dto.channel === 'EMAIL') assertFeature(setup, 'emailCampaigns');
    return summary(await this.audience.of(scope, dto.shopId, definition, dto.channel ?? 'WHATSAPP'));
  }

  /** A field that is kept from this person must not be found out by counting. */
  private async usable(user: RequestUser, companyId: string, setup: CrmSetup, input: unknown): Promise<SegmentDefinition> {
    const definition = readSegment(input);
    if (ofLeads(definition)) assertFeature(setup, 'leadCampaigns');
    const used = conditions(definition).flatMap((one) => (one.kind === 'field' ? [one.key] : []));
    if (used.length > 0) {
      const known = new Set((await this.fields(user, companyId)).map((one) => one.fieldKey));
      if (used.some((key) => !known.has(key))) throw new BadRequestException('One of the customer fields does not exist');
    }
    return definition;
  }

  async create(user: RequestUser, dto: SegmentDto) {
    const { scope, setup } = await this.open(user);
    await this.shop(scope, dto.shopId);
    const definition = await this.usable(user, scope.companyId, setup, dto.definition);
    if ((await this.prisma.crmSegment.count({ where: { companyId: scope.companyId } })) >= CAMPAIGN_LIMITS.segments) throw new BadRequestException(`There are ${CAMPAIGN_LIMITS.segments} groups already. Delete one first.`);
    const row = await this.prisma.crmSegment.create({ data: { companyId: scope.companyId, shopId: dto.shopId, name: dto.name, definition, createdById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_segment', entityId: row.id, metadata: { name: row.name } });
    return json(row);
  }

  async change(user: RequestUser, id: string, dto: SegmentDto) {
    const before = await this.one(user, id);
    if (before.shopId !== dto.shopId) throw new BadRequestException('A group stays with its shop');
    const definition = await this.usable(user, before.companyId, (await this.open(user)).setup, dto.definition);
    const row = await this.prisma.crmSegment.update({ where: { id }, data: { name: dto.name, definition } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_segment', entityId: id, metadata: { name: row.name } });
    return json(row);
  }

  async remove(user: RequestUser, id: string) {
    const row = await this.one(user, id);
    await this.prisma.crmSegment.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_segment', entityId: id, metadata: { name: row.name } });
    return { id };
  }
}

export const summary = ({ customers, members, without }: Audience) => ({ customers, people: members.length, without, first: members.slice(0, FIRST).map((one) => one.name) });
