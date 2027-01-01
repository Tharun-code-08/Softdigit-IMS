import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmStageKind, CrmStatusKind, MembershipStatus, Prisma, type CrmDeal, type CrmDealItem, type CrmDealRole } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { holdSave, rememberSave, savedId, saveSlot } from '../../../common/utils/saves';
import { PrismaService } from '../../../prisma/prisma.service';
import { type CrmScope, managesShop, visibleContacts, visibleDeals } from '../access/crm-access';
import { cleanAnswers } from '../leads/answers';
import { holdStep, rememberStep, stepSlot, wasTaken } from '../access/one-step';
import { changesOf } from '../leads/changes';
import { LeadsService } from '../leads/leads.service';
import { assertChecks } from '../setup/checks';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { addDealEvent } from './deal-events';
import { assertNeeds, moveIn } from './deal-move';
import { discountOf, measure } from './deal-rules';
import { DealApprovalService } from './deal-approval.service';
import { DealPricesService } from './deal-prices.service';
import { scoreDeal, type DealScore } from './deal-score';
import { quotationsOfDeal } from './deal-quotations.service';
import type { ChangeDealDto, CreateDealDto, DealFilterDto, DealItemDto, DealListDto, MoveDealDto } from './deals.dto';

type Tx = Prisma.TransactionClient;
type Pipeline = CrmSetup['pipelines'][number];
type Opened = { scope: CrmScope; setup: CrmSetup };
type Work = (tx: Tx, deal: CrmDeal, opened: Opened) => Promise<void>;

/** Cards shown in one column; the column's count and sum are of all its deals. */
const MOST_CARDS = 50;
/** People with a role in one deal. */
const MOST_PEOPLE = 20;

export const DEAL_ROW = {
  owner: { select: { id: true, name: true, email: true } },
  shop: { select: { id: true, shopName: true } },
  contact: { select: { id: true, name: true, phone: true, organisation: { select: { name: true } } } },
  lead: { select: { nextFollowUpAt: true, deletedAt: true } },
} satisfies Prisma.CrmDealInclude;
type Row = Prisma.CrmDealGetPayload<{ include: typeof DEAL_ROW }>;

/** The lead of a deal, unless it is in the Bin: a deal that was lost before stays without it. */
const leadOf = (row: Row) => (row.lead && !row.lead.deletedAt ? { leadId: row.leadId, nextFollowUpAt: row.lead.nextFollowUpAt } : { leadId: null, nextFollowUpAt: null });

export const dealJson = (row: Row) => ({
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
  ...leadOf(row),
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
    private readonly approvals: DealApprovalService,
    private readonly prices: DealPricesService,
  ) {}

  // ── reading ───────────────────────────────────────────────────────────────

  /** The deals that fit, of those this person may see. */
  async where(user: RequestUser, query: DealListDto): Promise<{ where: Prisma.CrmDealWhereInput; setup: CrmSetup }> {
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'deals');
    const and = this.filtered(scope, query);
    if (query.pipeline) and.push({ pipelineKey: query.pipeline });
    if (query.stage) and.push({ stageKey: query.stage });
    else if (!query.closed) and.push({ stageKind: CrmStageKind.OPEN });
    return { where: { AND: and }, setup };
  }

  async list(user: RequestUser, query: DealListDto) {
    const { where } = await this.where(user, query);
    const [page, limit] = [query.page ?? 1, query.limit ?? 25];
    const [rows, total] = await Promise.all([
      this.prisma.crmDeal.findMany({ where, include: DEAL_ROW, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.crmDeal.count({ where }),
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
    const { scope, setup } = await this.leads.open(user);
    const row = await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id }] }, include: { ...DEAL_ROW, items: { orderBy: { position: 'asc' } }, contacts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { contact: { select: { id: true, name: true, phone: true } } } }, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } });
    if (!row) throw notFound();
    const actors = await this.prisma.user.findMany({ where: { id: { in: row.events.flatMap((one) => one.actorId ?? []) } }, select: { id: true, name: true, email: true } });
    const who = new Map(actors.map((one) => [one.id, one.name ?? one.email]));
    return {
      ...dealJson(row),
      answers: row.answers,
      score: row.stageKind === CrmStageKind.OPEN ? await this.score(row, setup) : null,
      items: await this.withStock(user, row.shopId, row.items),
      people: row.contacts.map(({ role, contact }) => ({ ...contact, role, main: contact.id === row.contactId })),
      quotations: await quotationsOfDeal(this.prisma, row),
      approval: await this.approvals.waiting(user, row),
      events: row.events.map((one) => ({ id: one.id, type: one.type, stageName: one.stageName, stageKind: one.stageKind, fromStageKey: one.fromStageKey, chance: one.chance, data: one.data, actor: one.actorId ? (who.get(one.actorId) ?? null) : null, createdAt: one.createdAt })),
    };
  }

  // ── changing ──────────────────────────────────────────────────────────────

  /** With a key, a send again gives back the deal the first one made. */
  async create(user: RequestUser, leadId: string, dto: CreateDealDto, key?: string) {
    const slot = saveSlot('crm-deal', user, key);
    const before = await savedId(this.prisma, slot);
    if (before) return this.get(user, before);
    const { scope, setup, row: lead } = await this.leads.visible(user, leadId);
    const shopId = lead.shopId;
    if (!shopId) throw new BadRequestException({ code: 'NO_SHOP', message: 'Give the lead to a shop first' });
    if (lead.statusKind === CrmStatusKind.CLOSED) throw new BadRequestException({ code: 'LEAD_CLOSED', message: 'This lead is closed. Open it again first' });
    const pipeline = this.pipeline(setup, dto.pipelineKey);
    const stage = pipeline.stages.find((one) => one.active && one.kind === CrmStageKind.OPEN)!;
    if (dto.ownerId) await this.leads.assertAssignable(scope, shopId, dto.ownerId);
    const answers = ownAnswers(setup, dto.answers);
    const items = await this.lines(scope.companyId, { shopId, customerId: lead.customerId }, dto.items ?? []);
    const made = await this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return held;
      await this.leads.lockVisible(tx, scope, leadId);
      const deal = await tx.crmDeal.create({
        data: {
          companyId: scope.companyId, shopId, contactId: lead.contactId, leadId, ownerId: dto.ownerId ?? lead.ownerId ?? user.id,
          title: dto.title || lead.need.slice(0, 120) || lead.contact.name, pipelineKey: pipeline.key, stageKey: stage.key, stageKind: stage.kind,
          value: dto.value ?? sumOf(items), expectedOn: dto.expectedOn ? new Date(dto.expectedOn) : null, createdById: user.id, answers,
          items: { create: items.map((one) => ({ ...one, companyId: scope.companyId })) },
        },
      });
      assertChecks(setup, 'deal', checkedValues(deal, items));
      await assertNeeds(tx, deal, stage);
      await addDealEvent(tx, setup, deal, 'CREATED', user.id);
      await rememberSave(tx, slot, deal.id);
      return deal.id;
    });
    return this.get(user, made);
  }

  async change(user: RequestUser, id: string, dto: ChangeDealDto) {
    // Asked before the deal is held: working out prices reads a lot and changes nothing.
    const priced = dto.items ? await this.repriced(user, id, dto.items) : null;
    await this.locked(user, id, async (tx, deal, { scope, setup }) => {
      const answers = ownAnswers(setup, dto.answers);
      const data: Prisma.CrmDealUncheckedUpdateInput = {};
      const measures = await measure(tx, deal);
      const was: Record<string, unknown> = { title: deal.title, expectedOn: deal.expectedOn, value: deal.value, ...(deal.answers as object) };
      const now: Record<string, unknown> = { ...answers };
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.expectedOn !== undefined) data.expectedOn = dto.expectedOn ? new Date(dto.expectedOn) : null;
      if (dto.value !== undefined) data.value = dto.value;
      if (dto.answers) data.answers = { ...(deal.answers as object), ...answers };
      if (priced) {
        const items = priced;
        const old = await tx.crmDealItem.findMany({ where: { dealId: id }, orderBy: { position: 'asc' } });
        was.items = linesText(old);
        now.items = linesText(items);
        const before = sumOf(old.map((one) => ({ quantity: Number(one.quantity), price: one.price === null ? null : Number(one.price) })));
        await tx.crmDealItem.deleteMany({ where: { dealId: id } });
        await tx.crmDealItem.createMany({ data: items.map((one) => ({ ...one, companyId: scope.companyId, dealId: id })) });
        // The products go on saying what it is worth only while the worth was their sum; an agreed figure stays.
        const sum = sumOf(items);
        const follows = deal.value === null || (before !== null && deal.value.equals(before));
        if (dto.value === undefined && follows && sum !== null) data.value = sum;
      }
      const changed = await tx.crmDeal.update({ where: { id: deal.id }, data });
      assertChecks(setup, 'deal', checkedValues(changed, priced ?? (await tx.crmDealItem.findMany({ where: { dealId: id } })).map((one) => ({ quantity: Number(one.quantity), price: one.price === null ? null : Number(one.price), listPrice: one.listPrice === null ? null : Number(one.listPrice) }))));
      const fields = [...Object.keys(dto).filter((key) => key !== 'answers' && dto[key as keyof ChangeDealDto] !== undefined), ...Object.keys(answers)];
      for (const key of ['title', 'expectedOn', 'value'] as const) if (data[key] !== undefined) now[key] = changed[key];
      if (fields.length > 0) await addDealEvent(tx, setup, changed, 'CHANGED', user.id, { data: { fields: fields.join(', '), changes: changesOf(was, now) } });
      if (dto.value !== undefined || dto.items) await this.approvals.changed(tx, setup, measures, changed, user);
    });
    return this.get(user, id);
  }

  /** With a key, a move sent again does not take the deal back from where a colleague has put it since. */
  async move(user: RequestUser, id: string, dto: MoveDealDto, key?: string) {
    const slot = stepSlot(user, key);
    if (await wasTaken(this.prisma, slot, id)) return this.get(user, id);
    await this.locked(user, id, async (tx, deal, { setup }) => {
      if (await holdStep(tx, slot, id)) return;
      await rememberStep(tx, slot, id);
      const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === dto.stageKey && one.active);
      if (!stage) throw new BadRequestException('This stage does not exist');
      if (stage.key === deal.stageKey) return;
      const lost = stage.kind === CrmStageKind.LOST;
      if (lost && !setup.lostReasons.some((one) => one.active && one.key === dto.lostReason)) throw new BadRequestException({ code: 'LOST_REASON', message: 'Say why the sale was lost' });
      await assertNeeds(tx, deal, stage);
      // The approver moving it is the approval; anybody else asks, and the deal waits.
      const asked = await this.approvals.needed(tx, setup, deal, stage, user);
      if (asked.people.length > 0) return this.approvals.ask(tx, setup, deal, stage, asked, user.id);
      await moveIn(tx, setup, deal, stage, user.id, { lostReason: dto.lostReason, lostNote: dto.lostNote });
    });
    return this.get(user, id);
  }

  /** Give a deal away, take a free one, or put it back. A colleague's is taken only by who manages the shop. */
  async give(user: RequestUser, id: string, ownerId: string | null) {
    await this.giveOne(await this.leads.open(user), id, ownerId);
    // A deal just given to somebody else may no longer be this person's to see.
    return this.get(user, id).catch((error: unknown) => {
      if (error instanceof NotFoundException) return { id, givenAway: true };
      throw error;
    });
  }

  async giveOne(opened: Opened, id: string, ownerId: string | null): Promise<void> {
    await this.lockedIn(opened, id, async (tx, deal, { scope, setup }) => {
      if (deal.ownerId === ownerId) return;
      const colleagues = deal.ownerId !== null && deal.ownerId !== scope.userId && (await tx.companyMembership.count({ where: { companyId: scope.companyId, userId: deal.ownerId, status: MembershipStatus.ACTIVE } })) > 0;
      if (colleagues && !managesShop(scope, deal.shopId)) throw new ForbiddenException('Only a manager takes a deal away');
      if (ownerId) await this.leads.assertAssignable(scope, deal.shopId, ownerId);
      const given = await tx.crmDeal.update({ where: { id }, data: { ownerId } });
      const nameOf = async (id: string | null) => { const one = id ? await tx.user.findUnique({ where: { id }, select: { name: true, email: true } }) : null; return one ? (one.name ?? one.email) : null; };
      await addDealEvent(tx, setup, given, 'CHANGED', scope.userId, { data: { owner: await nameOf(ownerId), ownerFrom: await nameOf(deal.ownerId) } });
    });
  }

  async setContact(user: RequestUser, id: string, contactId: string, role: CrmDealRole) {
    await this.locked(user, id, async (tx, deal, { scope, setup }) => {
      const contact = await tx.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id: contactId, shopId: deal.shopId }] }, select: { name: true } });
      if (!contact) throw new NotFoundException('Person not found');
      const known = await tx.crmDealContact.findUnique({ where: { dealId_contactId: { dealId: id, contactId } } });
      if (known?.role === role) return;
      if (!known && (await tx.crmDealContact.count({ where: { dealId: id } })) >= MOST_PEOPLE) throw new BadRequestException(`A deal has at most ${MOST_PEOPLE} people`);
      await tx.crmDealContact.upsert({ where: { dealId_contactId: { dealId: id, contactId } }, create: { companyId: deal.companyId, dealId: id, contactId, role }, update: { role } });
      await addDealEvent(tx, setup, deal, 'CHANGED', user.id, { data: { person: contact.name, role } });
    });
    return this.get(user, id);
  }

  async removeContact(user: RequestUser, id: string, contactId: string) {
    await this.locked(user, id, async (tx, deal, { setup }) => {
      const known = await tx.crmDealContact.findUnique({ where: { dealId_contactId: { dealId: id, contactId } }, include: { contact: { select: { name: true } } } });
      if (!known) return;
      await tx.crmDealContact.delete({ where: { id: known.id } });
      await addDealEvent(tx, setup, deal, 'CHANGED', user.id, { data: { person: known.contact.name, role: null } });
    });
    return this.get(user, id);
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** The products of a deal, with what the shop has free of each for who may see the shop's stock. */
  private async withStock(user: RequestUser, shopId: string, items: CrmDealItem[]) {
    const may = holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions, 'shop:read');
    const productIds = items.flatMap((one) => one.productId ?? []);
    const stock = may && productIds.length > 0 ? await this.prisma.stockSummary.findMany({ where: { shopId, productId: { in: productIds } }, select: { productId: true, currentStock: true, reservedQty: true } }) : [];
    const free = new Map(stock.map((one) => [one.productId, one.currentStock.sub(one.reservedQty)]));
    return items.map((one) => ({
      id: one.id, productId: one.productId, name: one.name, quantity: one.quantity.toString(), price: one.price?.toString() ?? null, listPrice: one.listPrice?.toString() ?? null,
      stock: may && one.productId ? (free.get(one.productId)?.toString() ?? '0') : null,
    }));
  }

  /** Changes one deal this person may see, kept from others until it is written. */
  private async locked(user: RequestUser, id: string, work: Work): Promise<void> {
    await this.lockedIn(await this.leads.open(user), id, work);
  }

  private async lockedIn(opened: Opened, id: string, work: Work): Promise<void> {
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

  /** The lines as typed, with what the price lists ask. A line that stays as it was keeps the price it was written with. */
  private async repriced(user: RequestUser, id: string, items: DealItemDto[]): Promise<Priced[]> {
    const { scope } = await this.leads.open(user);
    const deal = await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id }] }, select: { shopId: true, contact: { select: { customerId: true } }, items: { select: { productId: true, quantity: true, listPrice: true } } } });
    if (!deal) throw notFound();
    const lines = await this.lines(scope.companyId, { shopId: deal.shopId, customerId: deal.contact.customerId }, items);
    return lines.map((line) => {
      const was = deal.items.find((one) => one.productId === line.productId && Number(one.quantity) === line.quantity && one.listPrice !== null);
      return was ? { ...line, listPrice: Number(was.listPrice) } : line;
    });
  }

  private async score(row: Prisma.CrmDealGetPayload<{ include: { events: true } }>, setup: CrmSetup): Promise<DealScore> {
    const now = new Date();
    const [activity, tasks, planned, quotation, today] = await Promise.all([
      row.leadId ? this.prisma.crmActivity.findFirst({ where: { leadId: row.leadId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }) : null,
      this.prisma.crmTask.count({ where: { dealId: row.id, doneAt: null } }),
      row.leadId ? this.prisma.crmActivity.count({ where: { leadId: row.leadId, type: 'FOLLOW_UP', doneAt: null } }) : 0,
      this.prisma.salesQuotationHeader.findFirst({ where: { crmDealId: row.id, status: { in: ['SENT', 'ACCEPTED'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { status: true, validUntil: true } }),
      companyToday(this.prisma, row.companyId),
    ]);
    const lastAt = [activity?.createdAt, row.events.at(-1)?.createdAt, row.createdAt].reduce<Date>((last, one) => (one && one > last ? one : last), row.createdAt);
    return scoreDeal({
      chance: setup.pipelines.find((one) => one.key === row.pipelineKey)?.stages.find((one) => one.key === row.stageKey)?.chance ?? 0,
      value: row.value === null ? null : Number(row.value), expectedOn: row.expectedOn, today, stageAt: row.stageAt, lastAt, planned: tasks + planned > 0,
      quotation: !quotation ? null : quotation.status === 'ACCEPTED' ? 'ACCEPTED' : quotation.validUntil && quotation.validUntil < today ? 'EXPIRED' : 'SENT',
    }, now);
  }

  private async lines(companyId: string, who: { shopId: string; customerId: string | null }, items: DealItemDto[]): Promise<Priced[]> {
    const products = await this.prisma.product.findMany({ where: { companyId, id: { in: items.map((one) => one.productId) } }, select: { id: true, description: true } });
    const names = new Map(products.map((one) => [one.id, one.description]));
    const listed = products.length === 0 ? [] : await this.prices.of(companyId, who, items);
    return items.map((one, position) => {
      const name = names.get(one.productId);
      if (name === undefined) throw new BadRequestException('A product of this deal does not exist');
      return { productId: one.productId, name, quantity: one.quantity, price: one.price ?? null, listPrice: listed[position] ?? null, position };
    });
  }

}

type Priced = { productId: string; name: string; quantity: number; price: number | null; listPrice: number | null; position: number };

const ownAnswers = (setup: CrmSetup, given: Record<string, unknown> = {}) => cleanAnswers({ questions: [], fields: setup.moreFields.deal }, given);

/** What the shop's own rules look at. The discount is the one the approval rules know (`deal-rules.ts`). */
function checkedValues(deal: Pick<CrmDeal, 'answers' | 'value' | 'expectedOn'>, items: Pick<Priced, 'quantity' | 'price' | 'listPrice'>[]): Record<string, unknown> {
  return { ...(deal.answers as object), value: deal.value, expected_on: deal.expectedOn, discount: discountOf(items.map(({ quantity, price, listPrice }) => ({ quantity, price, normal: listPrice ?? 0 })), deal.value === null ? null : Number(deal.value)) };
}

/** The products in one line, for the history. */
const linesText = (items: { name: string; quantity: unknown }[]): string => items.map((one) => `${one.name} × ${Number(one.quantity)}`).join(', ');

/** What the products come to, when every one has a price. */
function sumOf(items: { quantity: number; price: number | null }[]): Prisma.Decimal | null {
  if (items.length === 0 || items.some((one) => one.price === null)) return null;
  return items.reduce((sum, one) => sum.plus(new Prisma.Decimal(one.price!).times(one.quantity)), new Prisma.Decimal(0)).toDecimalPlaces(2);
}
