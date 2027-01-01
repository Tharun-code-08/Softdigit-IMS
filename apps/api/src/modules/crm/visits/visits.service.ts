import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CrmVisit, Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { managesShop, seesPlace, visibleContacts, visibleVisits, type CrmScope } from '../access/crm-access';
import { addEvent, applyFact, lockLead, qualifyIfReady } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import { TasksService } from '../tasks/tasks.service';
import type { AddVisitDto, ChangeVisitDto, CheckInDto, CheckOutDto, PlaceDto, VisitListDto, VisitOrderDto } from './visits.dto';

type Tx = Prisma.TransactionClient;
const PERSON = { select: { id: true, name: true, phone: true, city: true } } as const;
const ROW = {
  user: { select: { id: true, name: true, email: true } },
  shop: { select: { id: true, shopName: true } },
  lead: { select: { contact: PERSON } },
  contact: PERSON,
  customer: { select: { id: true, customerName: true, phone: true, city: true, shippingAddress: true } },
  places: true,
} satisfies Prisma.CrmVisitInclude;
type Row = Prisma.CrmVisitGetPayload<{ include: typeof ROW }>;

const MOST_A_DAY = 50;
const MOST = 500;
/** A phone without a signal sends its check-in later; older than this, nobody can say whether it is true. */
const LATEST = 12 * 3_600_000;
const EARLY = 5 * 60_000;
const notFound = () => new NotFoundException('Visit not found');
const dayText = (date: Date) => date.toISOString().slice(0, 10);
/** The 30th of February is no day. */
function dayOf(text: string): Date {
  const day = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || dayText(day) !== text) throw new BadRequestException('This day does not exist');
  return day;
}

/**
 * Visits at customers (#1176): a plan for each day, and check-in and check-out when they take place. Where somebody was is
 * asked for at those two moments only, kept apart, and seen by themselves and whoever manages the shop.
 */
@Injectable()
export class VisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly tasks: TasksService,
  ) {}

  async list(user: RequestUser, { of = 'mine', from, to, userId, contactId, leadId }: VisitListDto) {
    const { scope } = await this.leads.open(user);
    const first = from ? dayOf(from) : businessDate(new Date(), await this.tasks.zone(scope.companyId));
    const last = to ? dayOf(to) : first;
    const which: Prisma.CrmVisitWhereInput = leadId ? { leadId } : contactId ? { OR: [{ contactId }, { lead: { contactId } }] } : { onDay: { gte: first, lte: last }, ...(userId ? { userId } : of === 'mine' ? { userId: scope.userId } : {}) };
    const rows = await this.prisma.crmVisit.findMany({ where: { AND: [visibleVisits(scope), which] }, include: ROW, orderBy: [{ onDay: leadId || contactId ? 'desc' : 'asc' }, { userId: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: MOST });
    return this.json(user, scope, rows);
  }

  async add(user: RequestUser, dto: AddVisitDto) {
    const { scope } = await this.leads.open(user);
    const linked = Object.fromEntries((['leadId', 'contactId', 'customerId'] as const).flatMap((key) => (dto[key] ? [[key, dto[key]]] : []))) as Pick<AddVisitDto, 'leadId' | 'contactId' | 'customerId'>;
    if (Object.keys(linked).length !== 1) throw new BadRequestException('Choose whom to visit');
    const shopId = dto.customerId ? await this.shopOfCustomer(user, scope, dto.customerId) : await this.tasks.shopFor(scope, linked);
    const userId = dto.userId ?? scope.userId;
    if (!this.mayPlan(scope, { userId, shopId })) throw new ForbiddenException('Only a manager plans the visits of others');
    await this.tasks.assertWorksIn(scope.companyId, shopId, userId);
    const onDay = dayOf(dto.onDay);
    const { id } = await this.prisma.$transaction(async (tx) => tx.crmVisit.create({ data: { companyId: scope.companyId, shopId, userId, onDay, position: await this.lastOf(tx, scope.companyId, userId, onDay), purpose: dto.purpose ?? '', createdById: scope.userId, ...linked } }));
    return this.get(user, scope, id);
  }

  async change(user: RequestUser, id: string, dto: ChangeVisitDto) {
    const { scope } = await this.leads.open(user);
    const before = await this.prisma.crmVisit.findFirst({ where: { AND: [visibleVisits(scope), { id }] } });
    if (!before) throw notFound();
    const userId = dto.userId ?? before.userId;
    if (!this.mayPlan(scope, before) || !this.mayPlan(scope, { ...before, userId })) throw new ForbiddenException('Only a manager plans the visits of others');
    if (userId !== before.userId) await this.tasks.assertWorksIn(scope.companyId, before.shopId, userId);
    await this.prisma.$transaction(async (tx) => {
      const visit = await this.locked(tx, scope, id);
      if (visit.checkedInAt && (dto.onDay || dto.userId)) throw new BadRequestException('This visit has begun already');
      const onDay = dto.onDay ? dayOf(dto.onDay) : visit.onDay;
      const moved = userId !== visit.userId || onDay.getTime() !== visit.onDay.getTime();
      await tx.crmVisit.update({ where: { id }, data: { purpose: dto.purpose, userId, onDay, ...(moved ? { position: await this.lastOf(tx, scope.companyId, userId, onDay) } : {}) } });
    });
    // Given to a colleague, it may no longer be this person's to see.
    return this.get(user, scope, id).catch((error: unknown) => {
      if (error instanceof NotFoundException) return { id, givenAway: true };
      throw error;
    });
  }

  /** The order of one person's day. */
  async order(user: RequestUser, { ids }: VisitOrderDto) {
    const { scope } = await this.leads.open(user);
    const rows = await this.prisma.crmVisit.findMany({ where: { AND: [visibleVisits(scope), { id: { in: ids } }] } });
    const [first] = rows;
    if (!first || rows.length !== new Set(ids).size) throw notFound();
    if (rows.some((row) => row.userId !== first.userId || row.onDay.getTime() !== first.onDay.getTime())) throw new BadRequestException('These visits are not of one person on one day');
    if (rows.some((row) => !this.mayPlan(scope, row))) throw new ForbiddenException('Only a manager plans the visits of others');
    await this.prisma.$transaction(async (tx) => {
      for (const [position, id] of ids.entries()) await tx.crmVisit.updateMany({ where: { id, userId: first.userId, onDay: first.onDay }, data: { position } });
    });
    return { ids };
  }

  async remove(user: RequestUser, id: string) {
    const { scope } = await this.leads.open(user);
    await this.prisma.$transaction(async (tx) => {
      const visit = await this.locked(tx, scope, id);
      if (!this.mayPlan(scope, visit)) throw new ForbiddenException('Only a manager plans the visits of others');
      if (visit.checkedInAt) throw new BadRequestException('This visit took place. It stays');
      await tx.crmVisit.delete({ where: { id } });
    });
    return { id };
  }

  /** Arrived. Sent twice, such as by a phone that heard no answer, it is the first one that counts. */
  async checkIn(user: RequestUser, id: string, dto: CheckInDto) {
    const scope = await this.onesOwn(user);
    const at = this.momentOf(dto.at);
    const onDay = businessDate(at, await this.tasks.zone(scope.companyId));
    await this.prisma.$transaction(async (tx) => {
      const visit = await this.mine(tx, scope, id);
      if (visit.checkedInAt) return;
      await tx.crmVisit.update({ where: { id }, data: { checkedInAt: at, onDay } });
      await this.keepPlace(tx, visit, 'IN', at, dto.place);
    });
    return this.get(user, scope, id);
  }

  /** Left again, with what came of it, and what is to be done next. */
  async checkOut(user: RequestUser, id: string, { at: when, place, outcome, met = false, task }: CheckOutDto) {
    const { setup } = await this.leads.open(user);
    const scope = await this.onesOwn(user);
    const at = this.momentOf(when);
    const done = await this.prisma.$transaction(async (tx) => {
      const visit = await this.mine(tx, scope, id);
      if (!visit.checkedInAt) throw new BadRequestException('Check in first');
      if (visit.checkedOutAt) return null;
      if (at < visit.checkedInAt) throw new BadRequestException('The visit cannot end before it began');
      const now = await tx.crmVisit.update({ where: { id }, data: { checkedOutAt: at, outcome: outcome || null } });
      await this.keepPlace(tx, visit, 'OUT', at, place);
      if (visit.leadId) {
        await addEvent(tx, { id: visit.leadId, companyId: scope.companyId }, 'VISIT', scope.userId, { data: { met, ...(outcome ? { outcome } : {}) } });
        const lead = met ? await lockLead(tx, visit.leadId) : null;
        if (lead) await qualifyIfReady(tx, setup, await applyFact(tx, setup, lead, 'answered', scope.userId, 'A visit took place'), scope.userId);
      }
      return now;
    });
    // Only by the check-out that counted, so that sending it twice makes one task.
    if (done && task) await this.nextTask(user, scope, done, task);
    return this.get(user, scope, id);
  }

  // ── inside ────────────────────────────────────────────────────────────────

  private mayPlan(scope: CrmScope, { userId, shopId }: { userId: string; shopId: string }): boolean {
    return userId === scope.userId || scope.teamUserIds.includes(userId) || managesShop(scope, shopId);
  }

  private async onesOwn(user: RequestUser): Promise<CrmScope> {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('People check in themselves');
    return (await this.leads.open(user)).scope;
  }

  private momentOf(at?: string): Date {
    if (!at) return new Date();
    const moment = new Date(at);
    const ago = Date.now() - moment.getTime();
    if (ago > LATEST || ago < -EARLY) throw new BadRequestException('This time is too long ago, or still to come');
    return moment;
  }

  private async shopOfCustomer(user: RequestUser, scope: CrmScope, customerId: string): Promise<string> {
    const row = await this.prisma.customer.findFirst({ where: { id: customerId, customerCode: { not: 'WALK-IN' }, shop: { companyId: scope.companyId, ...(scope.company ? {} : { id: { in: scope.shopIds } }) } }, select: { shopId: true } });
    if (!row) throw new NotFoundException('Customer not found');
    if (!this.seesCustomers(user, row.shopId)) throw new ForbiddenException('You may not see customers');
    return row.shopId;
  }

  private seesCustomers(user: RequestUser, shopId: string): boolean {
    return holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions, 'shop:read');
  }

  /** The place behind the last visit of that day. */
  private async lastOf(tx: Tx, companyId: string, userId: string, onDay: Date): Promise<number> {
    const day = await tx.crmVisit.aggregate({ where: { companyId, userId, onDay }, _max: { position: true }, _count: { _all: true } });
    if (day._count._all >= MOST_A_DAY) throw new BadRequestException(`A day can have ${MOST_A_DAY} visits`);
    return (day._max.position ?? -1) + 1;
  }

  private async nextTask(user: RequestUser, scope: CrmScope, visit: CrmVisit, task: NonNullable<CheckOutDto['task']>): Promise<void> {
    const open = await this.tasks.mayOpen(scope, [visit]);
    // At a customer: the person of the CRM who stands for them, if there is one this colleague may open.
    const person = visit.customerId ? await this.prisma.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { customerId: visit.customerId, shopId: visit.shopId }] }, orderBy: { createdAt: 'asc' }, select: { id: true } }) : null;
    const contactId = person?.id ?? (visit.contactId && open.has(visit.contactId) ? visit.contactId : null);
    const on = visit.leadId && open.has(visit.leadId) ? { leadId: visit.leadId } : contactId ? { contactId } : { shopId: visit.shopId };
    await this.tasks.add(user, { title: task.title, dueAt: task.dueAt, ...on });
  }

  private async keepPlace(tx: Tx, { id, companyId }: CrmVisit, at: 'IN' | 'OUT', takenAt: Date, place?: PlaceDto): Promise<void> {
    if (place) await tx.crmVisitPlace.createMany({ data: [{ companyId, visitId: id, at, latitude: place.latitude, longitude: place.longitude, accuracy: place.accuracy, takenAt }], skipDuplicates: true });
  }

  private async locked(tx: Tx, scope: CrmScope, id: string): Promise<CrmVisit> {
    await tx.$queryRaw`SELECT 1 FROM crm_visits WHERE id = ${id}::uuid FOR UPDATE`;
    const visit = await tx.crmVisit.findFirst({ where: { AND: [visibleVisits(scope), { id }] } });
    if (!visit) throw notFound();
    return visit;
  }

  private async mine(tx: Tx, scope: CrmScope, id: string): Promise<CrmVisit> {
    const visit = await this.locked(tx, scope, id);
    if (visit.userId !== scope.userId) throw new ForbiddenException('Only whoever goes there checks in and out');
    return visit;
  }

  private async get(user: RequestUser, scope: CrmScope, id: string) {
    const row = await this.prisma.crmVisit.findFirst({ where: { AND: [visibleVisits(scope), { id }] }, include: ROW });
    if (!row) throw notFound();
    return (await this.json(user, scope, [row]))[0]!;
  }

  /** Whom a visit is at is told to whoever goes there, and else only to who may open the record. Customers are for people with that right, as on their own pages. */
  private async json(user: RequestUser, scope: CrmScope, rows: Row[]) {
    // Where a colleague was is for people, not for another system nor for support.
    const inPerson = !user.apiKeyId && !user.supportSessionId;
    const open = await this.tasks.mayOpen(scope, rows);
    const placeOf = (row: Row, at: string) => {
      const place = row.places.find((one) => one.at === at);
      return place ? { latitude: place.latitude, longitude: place.longitude, accuracy: Math.round(place.accuracy) } : null;
    };
    return rows.map((row) => {
      const person = row.lead?.contact ?? row.contact;
      const recordId = row.leadId ?? row.contactId;
      const mayOpen = recordId !== null && open.has(recordId);
      const told = row.customerId === null ? mayOpen || row.userId === scope.userId : inPerson && (row.userId === scope.userId || this.seesCustomers(user, row.shopId));
      return {
        id: row.id, onDay: dayText(row.onDay), position: row.position, purpose: row.purpose, checkedInAt: row.checkedInAt, checkedOutAt: row.checkedOutAt, outcome: row.outcome,
        who: { id: row.user.id, name: row.user.name ?? row.user.email }, shop: { id: row.shop.id, name: row.shop.shopName },
        about: !told ? null : row.customer
          ? { kind: 'customer' as const, id: row.customer.id, name: row.customer.customerName, phone: row.customer.phone, address: row.customer.shippingAddress ?? row.customer.city }
          : { kind: row.leadId ? 'lead' as const : 'person' as const, id: mayOpen ? recordId : null, name: person!.name, phone: person!.phone, address: person!.city },
        mine: row.userId === scope.userId, mayPlan: this.mayPlan(scope, row), places: inPerson && seesPlace(scope, row) ? { in: placeOf(row, 'IN'), out: placeOf(row, 'OUT') } : null,
      };
    });
  }
}
