import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmTaskRepeat, type CrmTask, type Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, businessDate, startOfDayIn } from '../../../common/utils/business-date';
import { holdSave, rememberSave, savedId, saveSlot } from '../../../common/utils/saves';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { assertCrmShop, managesShop, visibleContacts, visibleDeals, visibleLeads, visibleOrganisations, visibleTasks, type CrmScope } from '../access/crm-access';
import { holdStep, rememberStep, stepSlot, wasTaken } from '../access/one-step';
import { assignees } from '../leads/lead-assignment';
import { LeadsService } from '../leads/leads.service';
import { dayOfMonth, nextDue } from './task-repeat';
import type { AddTaskDto, ChangeTaskDto, TaskListDto } from './tasks.dto';

type Tx = Prisma.TransactionClient;

const PERSON = { select: { id: true, name: true, email: true } } as const;
const TASK_ROW = {
  assignee: PERSON,
  createdBy: PERSON,
  shop: { select: { id: true, shopName: true } },
  lead: { select: { contact: { select: { name: true } } } },
  deal: { select: { title: true } },
  contact: { select: { name: true } },
  organisation: { select: { name: true } },
} satisfies Prisma.CrmTaskInclude;
type Row = Prisma.CrmTaskGetPayload<{ include: typeof TASK_ROW }>;

const RECORDS = ['leadId', 'dealId', 'contactId', 'organisationId'] as const;
export type Linked = Pick<AddTaskDto, (typeof RECORDS)[number]>;
const MOST_OF_A_DAY = 100;

const who = (one: { id: string; name: string | null; email: string } | null) => one && { id: one.id, name: one.name ?? one.email };
const notFound = () => new NotFoundException('Task not found');

/** Work to be done by a day, by anybody of a shop (#1171). A follow-up is the next contact with a lead; a task is any other work. */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly outbox: OutboxService,
  ) {}

  async list(user: RequestUser, { of = 'mine', done = false, page = 1, limit = 25, ...asked }: TaskListDto) {
    const { scope } = await this.leads.open(user);
    const linked = Object.fromEntries(RECORDS.flatMap((key) => (asked[key] ? [[key, asked[key]]] : [])));
    const where: Prisma.CrmTaskWhereInput = {
      AND: [
        visibleTasks(scope), linked, { doneAt: done ? { not: null } : null },
        of === 'mine' ? { assigneeId: scope.userId } : of === 'given' ? { createdById: scope.userId, NOT: { assigneeId: scope.userId } } : {},
      ],
    };
    const orderBy: Prisma.CrmTaskOrderByWithRelationInput[] = done ? [{ doneAt: 'desc' }, { id: 'desc' }] : [{ dueAt: 'asc' }, { id: 'asc' }];
    const [rows, total] = await Promise.all([this.prisma.crmTask.findMany({ where, include: TASK_ROW, orderBy, skip: (page - 1) * limit, take: limit }), this.prisma.crmTask.count({ where })]);
    return { items: await this.json(scope, rows), total, page, limit };
  }

  /** The person's own open tasks that are late, and those of today. */
  async ofToday(user: RequestUser) {
    const { scope } = await this.leads.open(user);
    const timeZone = await this.zone(scope.companyId);
    const today = businessDate(new Date(), timeZone);
    const [start, end] = [today, new Date(today.getTime() + 86_400_000)].map((day) => startOfDayIn(day.toISOString().slice(0, 10), timeZone));
    const rows = await this.prisma.crmTask.findMany({ where: { AND: [visibleTasks(scope), { assigneeId: scope.userId, doneAt: null, dueAt: { lt: end } }] }, include: TASK_ROW, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: MOST_OF_A_DAY });
    const tasks = await this.json(scope, rows);
    return { overdue: tasks.filter((one) => one.dueAt < start!), today: tasks.filter((one) => one.dueAt >= start!) };
  }

  /** Who of a shop can be given a task or named in a comment: everybody who works with its leads. */
  async staff(user: RequestUser, shopId: string) {
    const { scope } = await this.leads.open(user);
    assertCrmShop(scope, shopId);
    return assignees(this.prisma, scope.companyId, shopId);
  }

  /** With a key, a send again gives back the task the first one made. */
  async add(user: RequestUser, dto: AddTaskDto, key?: string) {
    const { scope } = await this.leads.open(user);
    const slot = saveSlot('crm-task', user, key);
    const before = await savedId(this.prisma, slot);
    if (before) return this.getIfStillSeen(scope, before);
    const linked = Object.fromEntries(RECORDS.flatMap((key) => (dto[key] ? [[key, dto[key]]] : []))) as Linked;
    if (Object.keys(linked).length > 1) throw new BadRequestException('A task belongs to one record');
    const shopId = await this.shopFor(scope, linked, dto.shopId);
    const assigneeId = dto.assigneeId ?? scope.userId;
    await this.assertWorksIn(scope.companyId, shopId, assigneeId);
    const dueAt = new Date(dto.dueAt);
    const repeat = dto.repeat ?? CrmTaskRepeat.NONE;
    const monthDay = repeat === CrmTaskRepeat.MONTHLY ? dayOfMonth(dueAt, await this.zone(scope.companyId)) : null;
    const made = await this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return held;
      const task = await tx.crmTask.create({ data: { companyId: scope.companyId, shopId, title: dto.title, note: dto.note || null, dueAt, repeat, repeatDay: monthDay, assigneeId, createdById: scope.userId, ...linked } });
      await this.tell(tx, task, scope.userId);
      await rememberSave(tx, slot, task.id);
      return task.id;
    });
    return this.getIfStillSeen(scope, made);
  }

  async change(user: RequestUser, id: string, dto: ChangeTaskDto, key?: string) {
    const { scope } = await this.leads.open(user);
    const slot = stepSlot(user, key);
    if (await wasTaken(this.prisma, slot, id)) return this.getIfStillSeen(scope, id);
    const timeZone = await this.zone(scope.companyId);
    const before = await this.prisma.crmTask.findFirst({ where: { AND: [visibleTasks(scope), { id }] }, select: { shopId: true, assigneeId: true } });
    if (!before) throw notFound();
    if (dto.assigneeId && dto.assigneeId !== before.assigneeId) await this.assertWorksIn(scope.companyId, before.shopId, dto.assigneeId);
    await this.prisma.$transaction(async (tx) => {
      if (await holdStep(tx, slot, id)) return;
      await rememberStep(tx, slot, id);
      const task = await this.locked(tx, scope, id);
      const dueAt = dto.dueAt ? new Date(dto.dueAt) : task.dueAt;
      const repeat = dto.repeat ?? task.repeat;
      const now = await tx.crmTask.update({
        where: { id },
        data: {
          title: dto.title, note: dto.note === undefined ? undefined : dto.note || null, assigneeId: dto.assigneeId, repeat,
          // Another time is a new reminder, and for a monthly one another day of the month.
          ...(dto.dueAt ? { dueAt, remindedAt: null } : {}),
          ...(dto.dueAt || dto.repeat ? { repeatDay: repeat === CrmTaskRepeat.MONTHLY ? dayOfMonth(dueAt, timeZone) : null } : {}),
        },
      });
      if (now.assigneeId !== task.assigneeId) await this.tell(tx, now, scope.userId);
      if (dto.done === true && !task.doneAt) await this.finish(tx, now, scope.userId, timeZone);
      if (dto.done === false && task.doneAt) await this.reopen(tx, id);
    });
    return this.getIfStillSeen(scope, id);
  }

  async remove(user: RequestUser, id: string) {
    const { scope } = await this.leads.open(user);
    await this.prisma.$transaction(async (tx) => {
      const task = await this.locked(tx, scope, id);
      if (task.createdById !== scope.userId && !managesShop(scope, task.shopId)) throw new ForbiddenException('Only whoever made a task, or a manager, deletes it');
      await tx.crmTask.delete({ where: { id } });
    });
    return { id };
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** Given to a colleague, it may no longer be this person's to see. */
  private async getIfStillSeen(scope: CrmScope, id: string) {
    return this.get(scope, id).catch((error: unknown) => {
      if (error instanceof NotFoundException) return { id, givenAway: true };
      throw error;
    });
  }

  private async get(scope: CrmScope, id: string) {
    const row = await this.prisma.crmTask.findFirst({ where: { AND: [visibleTasks(scope), { id }] }, include: TASK_ROW });
    if (!row) throw notFound();
    return (await this.json(scope, [row]))[0]!;
  }

  private async locked(tx: Tx, scope: CrmScope, id: string): Promise<CrmTask> {
    await tx.$queryRaw`SELECT 1 FROM crm_tasks WHERE id = ${id}::uuid FOR UPDATE`;
    const task = await tx.crmTask.findFirst({ where: { AND: [visibleTasks(scope), { id }] } });
    if (!task) throw notFound();
    return task;
  }

  /** Ticked off. A repeating one comes again. */
  private async finish(tx: Tx, task: CrmTask, actorId: string, timeZone: string): Promise<void> {
    const now = new Date();
    await tx.crmTask.update({ where: { id: task.id }, data: { doneAt: now, doneById: actorId } });
    if (task.repeat === CrmTaskRepeat.NONE) return;
    const { companyId, shopId, title, note, repeat, repeatDay, assigneeId, createdById, leadId, dealId, contactId, organisationId } = task;
    await tx.crmTask.create({ data: { companyId, shopId, title, note, repeat, repeatDay, assigneeId, createdById, leadId, dealId, contactId, organisationId, previousId: task.id, dueAt: nextDue(task.dueAt, repeat, repeatDay, timeZone, now) } });
  }

  /** The tick taken back. The one that came after it goes away again, unless it was done meanwhile. */
  private async reopen(tx: Tx, id: string): Promise<void> {
    await tx.crmTask.update({ where: { id }, data: { doneAt: null, doneById: null } });
    await tx.crmTask.deleteMany({ where: { previousId: id, doneAt: null } });
  }

  private async tell(tx: Tx, task: CrmTask, actorId: string): Promise<void> {
    if (!task.assigneeId || task.assigneeId === actorId) return;
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    await this.outbox.emit(tx, { eventType: 'crm.task-given', eventVersion: 1, aggregateType: 'crm_task', aggregateId: task.id, companyId: task.companyId, payload: { userId: task.assigneeId, taskId: task.id, title: task.title, by: actor?.name ?? actor?.email ?? 'A colleague' } });
  }

  /** The shop of the record it hangs on, which the person must be able to see; or the one that was chosen. Meetings ask here too. */
  async shopFor(scope: CrmScope, { leadId, dealId, contactId, organisationId }: Linked, chosen?: string): Promise<string> {
    const select = { shopId: true } as const;
    const record = leadId ? await this.prisma.crmLead.findFirst({ where: { AND: [visibleLeads(scope), { id: leadId }] }, select })
      : dealId ? await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id: dealId }] }, select })
        : contactId ? await this.prisma.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id: contactId }] }, select })
          : organisationId ? await this.prisma.crmOrganisation.findFirst({ where: { AND: [visibleOrganisations(scope), { id: organisationId }] }, select }) : undefined;
    if (record === null) throw new NotFoundException('This record was not found');
    const shopId = record ? record.shopId : (chosen ?? (scope.shopIds.length === 1 ? scope.shopIds[0]! : null));
    if (!shopId) throw new BadRequestException(record ? 'Give it to a shop first' : 'Choose a shop');
    if (!record) assertCrmShop(scope, shopId);
    return shopId;
  }

  async assertWorksIn(companyId: string, shopId: string, ...userIds: string[]): Promise<void> {
    const able = new Set((await assignees(this.prisma, companyId, shopId)).map((one) => one.id));
    if (userIds.some((id) => !able.has(id))) throw new BadRequestException('This person does not work with the leads of this shop');
  }

  async zone(companyId: string): Promise<string> {
    return (await companyTimeZone(this.prisma, companyId)) ?? DEFAULT_TIME_ZONE;
  }

  /** Of the records these rows hang on, the ones this person may open. */
  async mayOpen(scope: CrmScope, rows: Partial<Record<(typeof RECORDS)[number], string | null>>[]): Promise<Set<string>> {
    const ids = (key: (typeof RECORDS)[number]) => [...new Set(rows.flatMap((row) => row[key] ?? []))];
    const seen = async (key: (typeof RECORDS)[number], find: (id: { in: string[] }) => Promise<{ id: string }[]>) => (ids(key).length > 0 ? (await find({ in: ids(key) })).map((one) => one.id) : []);
    const select = { id: true } as const;
    return new Set((await Promise.all([
      seen('leadId', (id) => this.prisma.crmLead.findMany({ where: { AND: [visibleLeads(scope), { id }] }, select })),
      seen('dealId', (id) => this.prisma.crmDeal.findMany({ where: { AND: [visibleDeals(scope), { id }] }, select })),
      seen('contactId', (id) => this.prisma.crmContact.findMany({ where: { AND: [visibleContacts(scope), { id }] }, select })),
      seen('organisationId', (id) => this.prisma.crmOrganisation.findMany({ where: { AND: [visibleOrganisations(scope), { id }] }, select })),
    ])).flat());
  }

  /** What a task is about is told only to whoever may open it: a colleague can be given a task about a lead that is not theirs. */
  private async json(scope: CrmScope, rows: Row[]) {
    const open = await this.mayOpen(scope, rows);
    const about = (row: Row) => {
      const found = row.leadId ? { kind: 'lead' as const, id: row.leadId, name: row.lead!.contact.name }
        : row.dealId ? { kind: 'deal' as const, id: row.dealId, name: row.deal!.title }
          : row.contactId ? { kind: 'person' as const, id: row.contactId, name: row.contact!.name }
            : row.organisationId ? { kind: 'company' as const, id: row.organisationId, name: row.organisation!.name } : null;
      return found && open.has(found.id) ? found : null;
    };
    return rows.map((row) => ({
      id: row.id, title: row.title, note: row.note, dueAt: row.dueAt, repeat: row.repeat, doneAt: row.doneAt, createdAt: row.createdAt,
      assignee: who(row.assignee), createdBy: who(row.createdBy), shop: { id: row.shop.id, name: row.shop.shopName }, about: about(row),
      mayDelete: row.createdById === scope.userId || managesShop(scope, row.shopId),
    }));
  }
}
