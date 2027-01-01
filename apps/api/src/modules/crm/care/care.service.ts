import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmStatusKind, type Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { managesShop, visiblePeriods, visibleTickets, type CrmScope } from '../access/crm-access';
import { valuesFor } from '../campaigns/campaign-words';
import { assignees } from '../leads/lead-assignment';
import { LeadsService } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup, Priority } from '../setup/crm-setup.schema';
import { CareSweep } from './care-sweep.service';
import { CARE_LIMITS, asks } from './care-kinds';
import type { CareRuleDto, ComplaintChangeDto, ComplaintDto } from './care.dto';
import { deadline, makeTicket, openedAgain } from './tickets';

const CUSTOMER = { select: { id: true, customerName: true, phone: true } } as const;
const COMPLAINT = { customer: CUSTOMER, contact: { select: { id: true, name: true, phone: true } }, feedback: { select: { rating: true } } } satisfies Prisma.CrmComplaintInclude;
const RULE = { template: { select: { id: true, title: true } } } satisfies Prisma.CrmCareRuleInclude;
type Rule = Prisma.CrmCareRuleGetPayload<{ include: typeof RULE }>;
const who = (one: { id: string; customerName: string; phone: string | null }) => ({ id: one.id, name: one.customerName, phone: one.phone });
type Ticket = Prisma.CrmComplaintGetPayload<{ include: typeof COMPLAINT }>;
/** Whom a ticket is about: the customer, or somebody who is none yet. */
const personOf = ({ customer, contact }: Ticket) => (customer ? who(customer) : contact ?? { id: '', name: 'Somebody', phone: null });
const ruleJson = (row: Rule) => ({ id: row.id, name: row.name, shopId: row.shopId, kind: row.kind, category: row.category, days: row.days, active: row.active, stopReason: row.stopReason, template: row.template });

/**
 * After the sale (#1098): tasks and complaints are for whoever works in the shop and may see its customers; the
 * rules behind them for whoever manages it.
 */
@Injectable()
export class CareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly sweep: CareSweep,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private async open(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('This is not for API keys or support access');
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'care');
    if (!holdsPermission(user.permissions, 'shop:read')) throw new ForbiddenException('You may not see customers');
    return { scope, setup, where: { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.shopIds } }) } };
  }

  private async manage(user: RequestUser) {
    const found = await this.open(user);
    return { ...found, where: { companyId: found.scope.companyId, ...(found.scope.company ? {} : { shopId: { in: found.scope.managedShopIds } }) } };
  }

  private async customerIn(scope: CrmScope, id: string) {
    const row = await this.prisma.customer.findFirst({ where: { id, shop: { companyId: scope.companyId, ...(scope.company ? {} : { id: { in: scope.shopIds } }) } }, select: { id: true, shopId: true } });
    if (!row) throw new NotFoundException('Customer not found');
    return row;
  }

  async customers(user: RequestUser, q: string, shopId: string) {
    const { scope } = await this.open(user);
    if (!scope.company && !scope.shopIds.includes(shopId)) throw new ForbiddenException('You do not work in this shop');
    const digits = q.replace(/\D/g, '');
    const rows = await this.prisma.customer.findMany({
      where: { shopId, shop: { companyId: scope.companyId }, isActive: true, customerCode: { not: 'WALK-IN' }, OR: [{ customerName: { contains: q, mode: 'insensitive' } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] },
      orderBy: { customerName: 'asc' }, take: 10, ...CUSTOMER,
    });
    return rows.map(who);
  }

  // ── rules ─────────────────────────────────────────────────────────────────

  async rules(user: RequestUser) {
    const { where } = await this.manage(user);
    return (await this.prisma.crmCareRule.findMany({ where, include: RULE, orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(ruleJson);
  }

  private async ruleParts(user: RequestUser, dto: CareRuleDto) {
    const { scope, setup } = await this.manage(user);
    if (dto.kind === 'BIRTHDAY') assertFeature(setup, 'loyalty');
    if (dto.kind === 'SOLVED') assertFeature(setup, 'serviceDesk');
    if (!managesShop(scope, dto.shopId) || !(await this.prisma.shop.count({ where: { id: dto.shopId, companyId: scope.companyId, isActive: true } }))) throw new ForbiddenException('You do not manage this shop');
    const template = dto.templateId ? await this.prisma.crmWaTemplate.findFirst({ where: { id: dto.templateId, companyId: scope.companyId } }) : null;
    if (dto.templateId && !template) throw new NotFoundException('Message not found');
    const feedback = asks(dto.kind);
    if (template && !valuesFor(template.variables, { name: 'x', company: 'x', shop: 'x', about: 'x', date: 'x', ...(feedback ? { link: 'x' } : {}) })) throw new BadRequestException(`This message has a blank nobody can fill. Use {{name}}, {{company}}, {{shop}}, {{product}}, {{date}}${feedback ? ' and {{link}}' : ''}.`);
    if (feedback) {
      if (!template?.variables.some((one) => one.trim().toLowerCase() === 'link')) throw new BadRequestException('Choose a message with {{link}}: it takes the customer to the question');
      if (dto.active && !this.sweep.base()) throw new BadRequestException('Feedback cannot be asked yet: SoftDigit has to set the address of the page');
    }
    return { companyId: scope.companyId, data: { name: dto.name, kind: dto.kind, category: dto.kind === 'RENEWAL' || dto.kind === 'BIRTHDAY' || dto.kind === 'SOLVED' ? '' : (dto.category ?? ''), days: dto.days, templateId: template?.id ?? null } };
  }

  async addRule(user: RequestUser, dto: CareRuleDto) {
    const { companyId, data } = await this.ruleParts(user, dto);
    if ((await this.prisma.crmCareRule.count({ where: { companyId } })) >= CARE_LIMITS.rules) throw new BadRequestException(`There are ${CARE_LIMITS.rules} reminders already. Delete one first.`);
    const row = await this.prisma.crmCareRule.create({ data: { ...data, companyId, shopId: dto.shopId, active: dto.active, activeSince: dto.active ? new Date() : null, createdById: user.id }, include: RULE });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_care_rule', entityId: row.id, metadata: { name: row.name, active: row.active } });
    return ruleJson(row);
  }

  async changeRule(user: RequestUser, id: string, dto: CareRuleDto) {
    const before = await this.rule(user, id);
    if (before.shopId !== dto.shopId) throw new BadRequestException('A reminder stays with its shop');
    if (before.kind !== dto.kind) throw new BadRequestException('Make a new reminder for something else');
    const { data } = await this.ruleParts(user, dto);
    // Switched on again, it starts from now: what came up in between is over.
    const row = await this.prisma.crmCareRule.update({ where: { id }, data: { ...data, active: dto.active, stopReason: null, ...(dto.active && !before.active ? { activeSince: new Date() } : {}) }, include: RULE });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_care_rule', entityId: id, metadata: { name: row.name, active: row.active } });
    return ruleJson(row);
  }

  async removeRule(user: RequestUser, id: string) {
    const row = await this.rule(user, id);
    // What it had found and not dealt with goes with it; what was done stays on record.
    await this.prisma.$transaction([this.prisma.crmCareItem.deleteMany({ where: { ruleId: id, state: 'WAITING' } }), this.prisma.crmCareRule.delete({ where: { id } })]);
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_care_rule', entityId: id, metadata: { name: row.name } });
    return { id };
  }

  private async rule(user: RequestUser, id: string) {
    const { where } = await this.manage(user);
    const row = await this.prisma.crmCareRule.findFirst({ where: { ...where, id } });
    if (!row) throw new NotFoundException('Reminder not found');
    return row;
  }

  // ── what is to be done ────────────────────────────────────────────────────

  async items(user: RequestUser, view: 'todo' | 'all' = 'todo') {
    const { where } = await this.open(user);
    const rows = await this.prisma.crmCareItem.findMany({
      where: { ...where, ...(view === 'todo' ? { state: 'TASK' } : { state: { notIn: ['WAITING', 'TASK'] } }) }, orderBy: view === 'todo' ? [{ aboutDate: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }], take: 200,
      include: { customer: CUSTOMER, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { sentAt: true, deliveredAt: true, readAt: true, answeredAt: true } } },
    });
    return rows.map((row) => ({ id: row.id, kind: row.kind, state: row.state, about: row.about, aboutDate: row.aboutDate, note: row.note, doneAt: row.doneAt, customer: who(row.customer), message: row.messages[0] ?? null }));
  }

  async itemDone(user: RequestUser, id: string, note?: string) {
    const { where } = await this.open(user);
    const done = await this.prisma.crmCareItem.updateMany({ where: { ...where, id, state: 'TASK' }, data: { state: 'DONE', doneAt: new Date(), doneById: user.id, ...(note ? { note } : {}) } });
    if (done.count === 0) throw new NotFoundException('This is not open any more');
    return { id };
  }

  // ── complaints, and with the service desk every other ticket ───────────────

  async complaints(user: RequestUser, chatId?: string) {
    const { scope, setup } = await this.open(user);
    const where: Prisma.CrmComplaintWhereInput = { AND: [visibleTickets(scope), chatId ? { periodId: chatId, period: visiblePeriods(scope) } : {}] };
    // Open ones first, the oldest of them on top; solved ones after them, the newest on top.
    const [open, solved] = await Promise.all([
      this.prisma.crmComplaint.findMany({ where: { AND: [where, { state: { not: 'SOLVED' } }] }, include: COMPLAINT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 200 }),
      this.prisma.crmComplaint.findMany({ where: { AND: [where, { state: 'SOLVED' }] }, include: COMPLAINT, orderBy: [{ solvedAt: 'desc' }, { id: 'desc' }], take: 50 }),
    ]);
    return this.complaintsJson(scope, setup, [...open, ...solved]);
  }

  private async complaintsJson(scope: CrmScope, setup: CrmSetup, rows: Ticket[]) {
    const [people, chats] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => row.ownerId ?? []) } }, select: { id: true, name: true, email: true } }),
      // The chat is told only to who may read it: a ticket is the shop's, a chat is not.
      this.prisma.crmPeriod.findMany({ where: { AND: [visiblePeriods(scope), { id: { in: rows.flatMap((row) => row.periodId ?? []) } }] }, select: { id: true } }),
    ]);
    const owners = new Map(people.map((one) => [one.id, one.name || one.email]));
    const readable = new Set(chats.map((one) => one.id));
    const now = new Date();
    return rows.map((row) => ({
      id: row.id, shopId: row.shopId, customer: personOf(row), text: row.text, state: row.state, rating: row.feedback?.rating ?? null, solution: row.solution, createdAt: row.createdAt, solvedAt: row.solvedAt,
      owner: row.ownerId ? { id: row.ownerId, name: owners.get(row.ownerId) ?? 'Somebody who left' } : null,
      number: row.number, kind: row.kind, priority: row.priority, customerNote: row.customerNote, chatId: row.periodId && readable.has(row.periodId) ? row.periodId : null,
      // Of a time before the desk was switched off, a deadline says nothing.
      dueAt: setup.features.serviceDesk ? row.dueAt : null, late: setup.features.serviceDesk && row.state !== 'SOLVED' && row.dueAt !== null && row.dueAt < now,
    }));
  }

  /** Who can take a complaint of this shop. */
  async people(user: RequestUser, shopId: string) {
    const { scope } = await this.open(user);
    if (!scope.company && !scope.shopIds.includes(shopId)) throw new ForbiddenException('You do not work in this shop');
    return assignees(this.prisma, scope.companyId, shopId);
  }

  async addComplaint(user: RequestUser, dto: ComplaintDto) {
    const { scope, setup } = await this.open(user);
    if (Boolean(dto.customerId) === Boolean(dto.chatId)) throw new BadRequestException('Say who it is about: a customer, or a chat');
    if (dto.chatId || dto.kind || dto.priority) assertFeature(setup, 'serviceDesk');
    const about = dto.chatId ? await this.fromChat(scope, dto.chatId) : await this.customerIn(scope, dto.customerId!).then((one) => ({ shopId: one.shopId, customerId: one.id }));
    const { id } = await this.prisma.$transaction((tx) => makeTicket(tx, setup, { ...about, companyId: scope.companyId, text: dto.text, createdById: user.id, kind: dto.kind, priority: dto.priority }));
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_complaint', entityId: id, metadata: {} });
    return this.complaint(scope, setup, id);
  }

  /** A ticket about whoever writes in this chat or mail, and the way back to it. */
  private async fromChat(scope: CrmScope, chatId: string) {
    const chat = await this.prisma.crmPeriod.findFirst({ where: { AND: [visiblePeriods(scope), { id: chatId }] }, include: { contact: { select: { id: true, customerId: true } } } });
    if (!chat) throw new NotFoundException('Chat not found');
    if (chat.endedAt) throw new ConflictException({ code: 'HANDED_OVER', message: 'This chat was handed to another shop' });
    if (!chat.shopId || !chat.contact) throw new BadRequestException('Give the chat to a shop first');
    return { shopId: chat.shopId, contactId: chat.contact.id, customerId: chat.contact.customerId, periodId: chat.id };
  }

  private async complaint(scope: CrmScope, setup: CrmSetup, id: string) {
    return (await this.complaintsJson(scope, setup, [await this.prisma.crmComplaint.findUniqueOrThrow({ where: { id }, include: COMPLAINT })]))[0];
  }

  async changeComplaint(user: RequestUser, id: string, dto: ComplaintChangeDto) {
    const { scope, setup } = await this.open(user);
    if (dto.kind || dto.priority) assertFeature(setup, 'serviceDesk');
    const row = await this.prisma.crmComplaint.findFirst({ where: { AND: [visibleTickets(scope), { id }] } });
    if (!row) throw new NotFoundException('Complaint not found');
    if (dto.ownerId && !(await assignees(this.prisma, scope.companyId, row.shopId)).some((one) => one.id === dto.ownerId)) throw new BadRequestException('This person does not work in the shop of the complaint');
    const solution = dto.solution ?? row.solution;
    const state = dto.state ?? row.state;
    if (state === 'SOLVED' && !solution) throw new BadRequestException('Write what was done about it');
    const now = new Date();
    const priority = dto.priority ?? (row.priority as Priority);
    const timing = state === 'SOLVED'
      // Solved after its time, and nobody was told yet: it still counts as late.
      ? { solvedAt: row.solvedAt ?? now, ...(row.state !== 'SOLVED' && row.dueAt && row.dueAt < now ? { raisedAt: row.raisedAt ?? now } : {}) }
      : row.state === 'SOLVED' ? await openedAgain(this.prisma, setup, { companyId: row.companyId, priority }, now)
        : priority !== row.priority ? { dueAt: await deadline(this.prisma, setup, row.companyId, priority, row.openedAt ?? row.createdAt), raisedAt: null } : {};
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.crmComplaint.updateMany({
        where: { id, updatedAt: row.updatedAt },
        data: { state, solution, kind: dto.kind, priority, ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}), ...timing },
      });
      if (changed.count === 0) throw new ConflictException({ code: 'CHANGED', message: 'Somebody changed this complaint in the meantime. Load it again.' });
      if (setup.features.serviceDesk && dto.ownerId && dto.ownerId !== row.ownerId && dto.ownerId !== user.id) {
        const by = await tx.user.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
        await this.outbox.emit(tx, { eventType: 'crm.ticket-given', eventVersion: 1, aggregateType: 'crm_complaint', aggregateId: id, companyId: row.companyId, payload: { userId: dto.ownerId, ticketId: id, ...(row.number ? { number: row.number } : {}), by: by?.name || by?.email || 'A colleague', text: row.text.slice(0, 200) } });
      }
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_complaint', entityId: id, metadata: { state } });
    return this.complaint(scope, setup, id);
  }

  // ── referrals ─────────────────────────────────────────────────────────────

  /** Customers who sent others, and how many of those bought. Counted over the shops this person manages. */
  async referrals(user: RequestUser) {
    const { scope } = await this.manage(user);
    const rows = await this.prisma.crmReferral.findMany({ where: { companyId: scope.companyId, lead: { deletedAt: null, ...(scope.company ? {} : { shopId: { in: scope.managedShopIds } }) } }, include: { customer: CUSTOMER, lead: { select: { id: true, statusKind: true, contact: { select: { name: true } } } } }, orderBy: { createdAt: 'desc' }, take: 5_000 });
    const by = new Map<string, { customer: ReturnType<typeof who>; sent: number; became: number; leads: { id: string; name: string }[] }>();
    for (const { customer, lead } of rows) {
      const one = by.get(customer.id) ?? { customer: who(customer), sent: 0, became: 0, leads: [] };
      one.sent += 1;
      if (lead.statusKind === CrmStatusKind.CONVERTED) one.became += 1;
      // The latest ones; the count has them all.
      if (one.leads.length < 10) one.leads.push({ id: lead.id, name: lead.contact.name });
      by.set(customer.id, one);
    }
    return [...by.values()].sort((a, b) => b.sent - a.sent || a.customer.name.localeCompare(b.customer.name)).slice(0, 100);
  }

  /** Who sent this lead. The lead has to be one the person may see, by the same rule as everywhere. */
  async referralOf(user: RequestUser, leadId: string) {
    await this.open(user);
    await this.leads.visible(user, leadId);
    const row = await this.prisma.crmReferral.findUnique({ where: { leadId }, include: { customer: CUSTOMER } });
    return { customer: row ? who(row.customer) : null };
  }

  async setReferral(user: RequestUser, leadId: string, customerId: string | null) {
    await this.open(user);
    const { scope, row: lead } = await this.leads.visible(user, leadId);
    if (customerId === null) await this.prisma.crmReferral.deleteMany({ where: { leadId } });
    else {
      const customer = await this.customerIn(scope, customerId);
      if (customer.shopId !== lead.shopId) throw new BadRequestException('Choose a customer of the shop the lead is in');
      if (customer.id === lead.customerId) throw new BadRequestException('Nobody can send themselves');
      await this.prisma.crmReferral.upsert({ where: { leadId }, create: { companyId: scope.companyId, leadId, customerId, createdById: user.id }, update: { customerId, createdById: user.id } });
    }
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_referral', entityId: leadId, metadata: { set: customerId !== null } });
    return this.referralOf(user, leadId);
  }

  // ── feedback ──────────────────────────────────────────────────────────────

  async feedback(user: RequestUser) {
    const { where: here } = await this.open(user);
    // Whether a ticket was solved stands on the ticket, and is no mark for the shop.
    const where = { ...here, item: { kind: 'FEEDBACK' } };
    const answered = { ...where, answeredAt: { not: null } };
    const [asked, sums, rows] = await Promise.all([
      this.prisma.crmFeedback.count({ where }),
      this.prisma.crmFeedback.aggregate({ where: answered, _count: { _all: true }, _avg: { rating: true } }),
      this.prisma.crmFeedback.findMany({ where: answered, orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }], take: 100, include: { customer: CUSTOMER, item: { select: { about: true } } } }),
    ]);
    return { asked, answered: sums._count._all, average: sums._avg.rating === null ? null : Math.round(sums._avg.rating * 10) / 10, answers: rows.map((row) => ({ id: row.id, customer: who(row.customer), about: row.item.about, rating: row.rating!, words: row.words, answeredAt: row.answeredAt! })) };
  }
}
