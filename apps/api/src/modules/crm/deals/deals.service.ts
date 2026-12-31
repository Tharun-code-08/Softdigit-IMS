import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmStageKind, CrmStatusKind, MembershipStatus, Prisma, type CrmDeal } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { type CrmScope, managesShop, visibleDeals } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import type { ChangeDealDto, CreateDealDto, DealFilterDto, DealItemDto, DealListDto, MoveDealDto } from './deals.dto';

type Tx = Prisma.TransactionClient;
type Pipeline = CrmSetup['pipelines'][number];

/** Cards shown in one column; the column's count and sum are of all its deals. */
const MOST_CARDS = 50;

const DEAL_ROW = {
  owner: { select: { id: true, name: true, email: true } },
  shop: { select: { id: true, shopName: true } },
  contact: { select: { id: true, name: true, phone: true, organisation: { select: { name: true } } } },
  lead: { select: { nextFollowUpAt: true } },
} satisfies Prisma.CrmDealInclude;
type Row = Prisma.CrmDealGetPayload<{ include: typeof DEAL_ROW }>;

const dealJson = (row: Row) => ({
  id: row.id,
  title: row.title,
  pipelineKey: row.pipelineKey,
  stageKey: row.stageKey,
  stageKind: row.stageKind,
  value: row.value?.toString() ?? null,
  expectedOn: row.expectedOn?.toISOString().slice(0, 10) ?? null,
  lostReason: row.lostReason,
  lostNote: row.lostNote,
  stageAt: row.stageAt,
  closedAt: row.closedAt,
  createdAt: row.createdAt,
  leadId: row.leadId,
  nextFollowUpAt: row.lead?.nextFollowUpAt ?? null,
  owner: row.owner ? { id: row.owner.id, name: row.owner.name ?? row.owner.email } : null,
  shop: { id: row.shop.id, name: row.shop.shopName },
  contact: { id: row.contact.id, name: row.contact.name, phone: row.contact.phone, organisation: row.contact.organisation?.name ?? null },
});

const notFound = () => new NotFoundException('Deal not found');

@Injectable()
export class DealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
  ) {}

  // ── reading ───────────────────────────────────────────────────────────────

  async list(user: RequestUser, query: DealListDto) {
    const { scope } = await this.leads.open(user);
    const and = this.filtered(scope, query);
    if (query.pipeline) and.push({ pipelineKey: query.pipeline });
    if (query.stage) and.push({ stageKey: query.stage });
    else if (!query.closed) and.push({ stageKind: CrmStageKind.OPEN });
    const [page, limit] = [query.page ?? 1, query.limit ?? 25];
    const [rows, total] = await Promise.all([
      this.prisma.crmDeal.findMany({ where: { AND: and }, include: DEAL_ROW, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.crmDeal.count({ where: { AND: and } }),
    ]);
    return { items: rows.map(dealJson), total, page, limit };
  }

  /** One pipeline, stage by stage. A stage switched off stays while deals stand in it. */
  async board(user: RequestUser, query: DealFilterDto) {
    const { scope, setup } = await this.leads.open(user);
    const pipeline = this.pipeline(setup, query.pipeline);
    const and = [...this.filtered(scope, query), { pipelineKey: pipeline.key }];
    const sums = await this.prisma.crmDeal.groupBy({ by: ['stageKey'], where: { AND: and }, _count: { _all: true }, _sum: { value: true } });
    const stages = await Promise.all(
      pipeline.stages.flatMap((stage) => {
        const sum = sums.find((one) => one.stageKey === stage.key);
        if (!stage.active && !sum) return [];
        const cards = this.prisma.crmDeal.findMany({ where: { AND: [...and, { stageKey: stage.key }] }, include: DEAL_ROW, orderBy: [{ stageAt: 'desc' }, { id: 'desc' }], take: MOST_CARDS });
        return [cards.then((rows) => ({ key: stage.key, name: stage.name, kind: stage.kind, chance: stage.chance, active: stage.active, count: sum?._count._all ?? 0, value: sum?._sum.value?.toString() ?? null, deals: rows.map(dealJson) }))];
      }),
    );
    return { pipeline: { key: pipeline.key, name: pipeline.name }, stages };
  }

  async ofLead(user: RequestUser, leadId: string) {
    const { scope } = await this.leads.visible(user, leadId);
    const rows = await this.prisma.crmDeal.findMany({ where: { AND: [visibleDeals(scope), { leadId }] }, include: DEAL_ROW, orderBy: { createdAt: 'desc' } });
    return rows.map(dealJson);
  }

  async get(user: RequestUser, id: string) {
    const { scope } = await this.leads.open(user);
    const row = await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id }] }, include: { ...DEAL_ROW, items: { orderBy: { position: 'asc' } }, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } });
    if (!row) throw notFound();
    const actors = await this.prisma.user.findMany({ where: { id: { in: row.events.flatMap((one) => one.actorId ?? []) } }, select: { id: true, name: true, email: true } });
    const who = new Map(actors.map((one) => [one.id, one.name ?? one.email]));
    return {
      ...dealJson(row),
      items: row.items.map((one) => ({ id: one.id, productId: one.productId, name: one.name, quantity: one.quantity.toString(), price: one.price?.toString() ?? null })),
      events: row.events.map((one) => ({ id: one.id, type: one.type, stageName: one.stageName, stageKind: one.stageKind, fromStageKey: one.fromStageKey, chance: one.chance, data: one.data, actor: one.actorId ? (who.get(one.actorId) ?? null) : null, createdAt: one.createdAt })),
    };
  }

  // ── changing ──────────────────────────────────────────────────────────────

  async create(user: RequestUser, leadId: string, dto: CreateDealDto) {
    const { scope, setup, row: lead } = await this.leads.visible(user, leadId);
    const shopId = lead.shopId;
    if (!shopId) throw new BadRequestException({ code: 'NO_SHOP', message: 'Give the lead to a shop first' });
    if (lead.statusKind === CrmStatusKind.CLOSED) throw new BadRequestException({ code: 'LEAD_CLOSED', message: 'This lead is closed. Open it again first' });
    const pipeline = this.pipeline(setup, dto.pipelineKey);
    const stage = pipeline.stages.find((one) => one.active && one.kind === CrmStageKind.OPEN)!;
    if (dto.ownerId) await this.leads.assertAssignable(scope, shopId, dto.ownerId);
    const made = await this.prisma.$transaction(async (tx) => {
      await this.leads.lockVisible(tx, scope, leadId);
      const items = await this.lines(tx, scope.companyId, dto.items ?? []);
      const deal = await tx.crmDeal.create({
        data: {
          companyId: scope.companyId, shopId, contactId: lead.contactId, leadId, ownerId: dto.ownerId ?? lead.ownerId ?? user.id,
          title: dto.title || lead.need.slice(0, 120) || lead.contact.name, pipelineKey: pipeline.key, stageKey: stage.key, stageKind: stage.kind,
          value: dto.value ?? sumOf(items), expectedOn: dto.expectedOn ? new Date(dto.expectedOn) : null, createdById: user.id,
          items: { create: items.map((one) => ({ ...one, companyId: scope.companyId })) },
        },
      });
      await this.event(tx, setup, deal, 'CREATED', user.id);
      return deal;
    });
    return this.get(user, made.id);
  }

  async change(user: RequestUser, id: string, dto: ChangeDealDto) {
    await this.locked(user, id, async (tx, deal, { scope, setup }) => {
      const data: Prisma.CrmDealUncheckedUpdateInput = {};
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.expectedOn !== undefined) data.expectedOn = dto.expectedOn ? new Date(dto.expectedOn) : null;
      if (dto.value !== undefined) data.value = dto.value;
      if (dto.items) {
        const items = await this.lines(tx, scope.companyId, dto.items);
        await tx.crmDealItem.deleteMany({ where: { dealId: id } });
        await tx.crmDealItem.createMany({ data: items.map((one) => ({ ...one, companyId: scope.companyId, dealId: id })) });
        // The products say what it is worth, unless somebody typed a figure or a price is missing.
        const sum = sumOf(items);
        if (dto.value === undefined && sum !== null) data.value = sum;
      }
      const changed = await tx.crmDeal.update({ where: { id: deal.id }, data });
      const fields = Object.keys(dto).filter((key) => dto[key as keyof ChangeDealDto] !== undefined);
      if (fields.length > 0) await this.event(tx, setup, changed, 'CHANGED', user.id, { data: { fields: fields.join(', ') } });
    });
    return this.get(user, id);
  }

  async move(user: RequestUser, id: string, dto: MoveDealDto) {
    await this.locked(user, id, async (tx, deal, { setup }) => {
      const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === dto.stageKey && one.active);
      if (!stage) throw new BadRequestException('This stage does not exist');
      if (stage.key === deal.stageKey) return;
      const lost = stage.kind === CrmStageKind.LOST;
      if (lost && !setup.lostReasons.some((one) => one.active && one.key === dto.lostReason)) throw new BadRequestException({ code: 'LOST_REASON', message: 'Say why the sale was lost' });
      const now = new Date();
      const moved = await tx.crmDeal.update({
        where: { id },
        data: { stageKey: stage.key, stageKind: stage.kind, stageAt: now, closedAt: stage.kind === CrmStageKind.OPEN ? null : now, lostReason: lost ? dto.lostReason! : null, lostNote: lost ? (dto.lostNote ?? null) : null },
      });
      await this.event(tx, setup, moved, 'STAGE', user.id, { fromStageKey: deal.stageKey, data: lost ? { lostReason: dto.lostReason! } : {} });
    });
    return this.get(user, id);
  }

  /** Give a deal away, take a free one, or put it back. A colleague's is taken only by who manages the shop. */
  async give(user: RequestUser, id: string, ownerId: string | null) {
    await this.locked(user, id, async (tx, deal, { scope, setup }) => {
      if (deal.ownerId === ownerId) return;
      const colleagues = deal.ownerId !== null && deal.ownerId !== scope.userId && (await tx.companyMembership.count({ where: { companyId: scope.companyId, userId: deal.ownerId, status: MembershipStatus.ACTIVE } })) > 0;
      if (colleagues && !managesShop(scope, deal.shopId)) throw new ForbiddenException('Only a manager takes a deal away');
      if (ownerId) await this.leads.assertAssignable(scope, deal.shopId, ownerId);
      const given = await tx.crmDeal.update({ where: { id }, data: { ownerId } });
      const owner = ownerId ? await tx.user.findUnique({ where: { id: ownerId }, select: { name: true, email: true } }) : null;
      await this.event(tx, setup, given, 'CHANGED', user.id, { data: { owner: owner ? (owner.name ?? owner.email) : null } });
    });
    // A deal just given to somebody else may no longer be this person's to see.
    return this.get(user, id).catch((error: unknown) => {
      if (error instanceof NotFoundException) return { id, givenAway: true };
      throw error;
    });
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** Changes one deal this person may see, kept from others until it is written. */
  private async locked(user: RequestUser, id: string, work: (tx: Tx, deal: CrmDeal, opened: { scope: CrmScope; setup: CrmSetup }) => Promise<void>): Promise<void> {
    const opened = await this.leads.open(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${id}::uuid FOR UPDATE`;
      const deal = await tx.crmDeal.findFirst({ where: { AND: [visibleDeals(opened.scope), { id }] } });
      if (!deal) throw notFound();
      await work(tx, deal, opened);
    });
  }

  private filtered(scope: CrmScope, filter: DealFilterDto): Prisma.CrmDealWhereInput[] {
    const and: Prisma.CrmDealWhereInput[] = [visibleDeals(scope)];
    if (filter.ownerId) and.push({ ownerId: filter.ownerId });
    if (filter.shopId) and.push({ shopId: filter.shopId });
    if (filter.q) {
      const has = { contains: filter.q, mode: 'insensitive' as const };
      and.push({ OR: [{ title: has }, { contact: { name: has } }, { contact: { organisation: { name: has } } }] });
    }
    return and;
  }

  private pipeline(setup: CrmSetup, key?: string): Pipeline {
    const found = setup.pipelines.find((one) => one.active && (!key || one.key === key));
    if (!found) throw new BadRequestException('This pipeline does not exist');
    return found;
  }

  private async lines(tx: Tx, companyId: string, items: DealItemDto[]) {
    const products = await tx.product.findMany({ where: { companyId, id: { in: items.map((one) => one.productId) } }, select: { id: true, description: true } });
    const names = new Map(products.map((one) => [one.id, one.description]));
    return items.map((one, position) => {
      const name = names.get(one.productId);
      if (name === undefined) throw new BadRequestException('A product of this deal does not exist');
      return { productId: one.productId, name, quantity: one.quantity, price: one.price ?? null, position };
    });
  }

  /** What happened, with the stage as it is called today. */
  private async event(tx: Tx, setup: CrmSetup, deal: CrmDeal, type: string, actorId: string, more: { fromStageKey?: string; data?: Prisma.InputJsonValue } = {}): Promise<void> {
    const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.stageKey);
    await tx.crmDealEvent.create({
      data: { companyId: deal.companyId, dealId: deal.id, type, pipelineKey: deal.pipelineKey, stageKey: deal.stageKey, stageName: stage?.name ?? deal.stageKey, stageKind: deal.stageKind, chance: stage?.chance ?? 0, value: deal.value, shopId: deal.shopId, ownerId: deal.ownerId, actorId, ...more },
    });
  }
}

/** What the products come to, when every one has a price. */
function sumOf(items: { quantity: number; price: number | null }[]): Prisma.Decimal | null {
  if (items.length === 0 || items.some((one) => one.price === null)) return null;
  return items.reduce((sum, one) => sum.plus(new Prisma.Decimal(one.price!).times(one.quantity)), new Prisma.Decimal(0)).toDecimalPlaces(2);
}
