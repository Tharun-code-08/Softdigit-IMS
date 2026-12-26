import { type HttpException, Injectable } from '@nestjs/common';
import { AuditAction, type HrRequestStepKind, type HrRequestStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, recordHrChanges, type HrChange, type LeaveAction } from '../employees/hr-history';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpenDay, firstOpenDay, inWords, period, refused } from '../hr-setup/refusals';
import { rosterDays, type RosterHoliday, type RosterPerson } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { isFor } from './credits';
import { leaveCount, type LeaveCount } from './leave-count';
import { countHalves, sharedHalf, type LeaveAsk, type NotCounted } from './leave-halves';
import { hasBalance, type TypeFacts } from './leave-rules';
import {
  alreadyCancelled, hasClosedDays, noSuchLeave, noSuchPerson, notEnoughLeave, nothingToCount, notWorkingThen, overlaps, ownDaysUntilToday, sentBefore, typeNotOffered, typeNotTheirs,
} from './leave-refusals';
import type { CancelLeaveDto, ChangeLeaveDto, LeaveLineDto, LeaveRecordedDto, RecordLeaveDto, TakeOutDaysDto } from './leave-requests.dto';
import { settle, type Settled, type StoredHalf } from './leave-settle';
import { countChanges, isNothing, saveSettled, type Counted, type StepBefore } from './leave-writes';
import { leaveFactsOf, loadApprovedLeave, loadLeavePeople, loadStoredHalves, lockLeave, readLeaveFacts, type ApprovedLeave, type LeaveFacts, type LeaveStaff } from './leave.loader';

type Tx = Prisma.TransactionClient;
const MOST_DAYS = 190;

/** Leave that is recorded, before somebody is chosen. */
type Entry = { key: string; typeId: string; ask: LeaveAsk; reason: string };
type Sent = Pick<Prisma.HrRequestGetPayload<{ include: { leave: true } }>, 'id' | 'employeeId' | 'key' | 'status' | 'reason' | 'leave'>;
type Context = {
  facts: LeaveFacts;
  roster: { people: Map<string, RosterPerson>; holidays: RosterHoliday[] };
  refuses: boolean;
  others: Map<string, ApprovedLeave[]>;
  stored: Map<string, StoredHalf[]>;
  /** What was recorded with this key before. */
  before: Map<string, Sent>;
};
/** What becomes of one person. `isNew`: there is something to save. */
type Planned = { person: LeaveStaff; requestId: string; settled: Settled; count: LeaveCount; isNew: boolean };

/** Leave that HR records and changes. Each half of it is paid from the balance, or unpaid. */
@Injectable()
export class LeaveRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** For one person or many, each with an answer of their own: one who cannot get it does not stop the others. */
  async record(user: RequestUser, { employeeIds: sent, typeId, preview, ...dto }: RecordLeaveDto): Promise<LeaveRecordedDto> {
    const companyId = requireCompanyId(user);
    const employeeIds = sent.map((id) => id.toLowerCase());
    const [from, to] = period(dto, MOST_DAYS);
    const entry: Entry = { key: dto.key ?? randomUUID(), typeId, reason: dto.reason ?? '', ask: { from, to, part: dto.part, takenOut: [] } };
    if (preview) {
      const facts = await leaveFactsOf(this.prisma, companyId);
      assertAsk(entry, facts);
      return answered(await this.planAll(this.prisma, user, companyId, employeeIds, entry, facts), { isSaved: false });
    }
    const { planned, saved } = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, employeeIds);
      const facts = await readLeaveFacts(tx, companyId);
      assertAsk(entry, facts);
      const planned = await this.planAll(tx, user, companyId, employeeIds, entry, facts);
      const saved = [...planned.values()].flatMap((one) => ('requestId' in one && one.isNew ? [one] : []));
      if (saved.length) await this.save(tx, user, companyId, facts, entry, saved);
      return { planned, saved };
    }, PATIENT);
    if (saved.length) await this.log(user, AuditAction.CREATE, 'LEAVE_RECORDED', { requestIds: saved.map(({ requestId }) => requestId), people: saved.length });
    return answered(planned, { isSaved: true });
  }

  /** New dates. Days that were taken out stay out, and a paid half that stays keeps being paid. */
  async change(user: RequestUser, id: string, { version, from: first, to: last, part, reason, preview }: ChangeLeaveDto): Promise<LeaveCount> {
    const [from, to] = period({ from: first, to: last }, MOST_DAYS);
    const { count } = await this.alter(user, id, { version, reason: reason ?? '', isPreview: preview ?? false }, (leave, facts) => {
      const ask = { from, to, part, takenOut: leave.takenOut.filter((date) => date >= first && date <= last) };
      if (to > leave.to) assertOpenDay('to', last, facts.today, facts.start.from);
      if (from < facts.start.from && from < leave.from) assertOpenDay('from', first, facts.today, facts.start.from);
      assertPart(ask, facts.types.find(({ id: typeId }) => typeId === leave.typeId)!);
      return { ask, step: 'CHANGED', closed: (date) => closedDay(date < formatDay(leave.from) || first > formatDay(leave.from) ? 'from' : 'to', facts.today) };
    });
    return count;
  }

  /** Single days, such as one on which the person came. Without any day left the leave is cancelled. */
  async takeOut(user: RequestUser, id: string, { version, dates, reason }: TakeOutDaysDto): Promise<{ ok: true }> {
    await this.alter(user, id, { version, reason }, (leave, { today }, halves) => {
      const counted = new Set(halves.map(({ date }) => date));
      if (!dates.every((date) => counted.has(date))) throw refused('dates', 'Choose days that count as leave here.');
      const isAll = [...counted].every((date) => dates.includes(date));
      const ask = { from: leave.from, to: leave.to, part: leave.part, takenOut: [...leave.takenOut, ...dates].sort() };
      return { ask, step: isAll ? 'CANCELLED_BY' : 'CHANGED', closed: () => closedDay('dates', today) };
    });
    return { ok: true };
  }

  /** Also after it has started. What was paid comes back on its own days. */
  async cancel(user: RequestUser, id: string, { version, reason }: CancelLeaveDto): Promise<{ ok: true }> {
    await this.alter(user, id, { version, reason }, ({ from, to, part, takenOut }, { today }) => ({
      ask: { from, to, part, takenOut }, step: 'CANCELLED_BY', closed: () => hasClosedDays(firstOpenDay(today)),
    }));
    return { ok: true };
  }

  /** By the person, in the order sent: what they get, or why not. */
  private async planAll(db: Tx | PrismaService, user: RequestUser, companyId: string, employeeIds: string[], entry: Entry, facts: LeaveFacts): Promise<Map<string, Planned | Refusal>> {
    const { from, to } = entry.ask;
    const [people, roster, rules, others, stored, before] = await Promise.all([
      loadLeavePeople(db, companyId, employeeIds),
      loadRoster(db, companyId, employeeIds, from, to),
      loadCompanyRules(db, companyId),
      loadApprovedLeave(db, companyId, { firstDay: { lte: to }, lastDay: { gte: from }, request: { employeeId: { in: employeeIds } } }),
      loadStoredHalves(db, companyId, employeeIds, []),
      db.hrRequest.findMany({ where: { companyId, employeeId: { in: employeeIds }, key: entry.key }, include: { leave: true } }),
    ]);
    const context: Context = {
      facts, roster, stored, refuses: ruleOn(rules, 'NOT_ENOUGH_LEAVE', facts.today) === 'REFUSE',
      others: groupBy(others, ({ employeeId }) => employeeId), before: new Map(before.map((request) => [request.employeeId, request])),
    };
    const personOf = new Map(people.map((person) => [person.id, person]));
    const planned = new Map<string, Planned | Refusal>();
    for (const id of employeeIds) {
      const person = personOf.get(id);
      planned.set(id, person ? await this.planOne(db, user, person, entry, context) : { problem: noSuchPerson(), name: '' });
    }
    return planned;
  }

  private async planOne(db: Tx | PrismaService, user: RequestUser, person: LeaveStaff, { typeId, ask, reason }: Entry, context: Context): Promise<Planned | Refusal> {
    const { facts, roster, refuses } = context;
    const { types, start, today } = facts;
    const type = types.find(({ id }) => id === typeId)!;
    const refuse = (problem: HttpException): Refusal => ({ problem, name: person.name });
    const { halves, notCounted, notWorking } = countHalves(ask, rosterDays(roster.people.get(person.id)!, roster.holidays, ask.from, ask.to));

    const sent = context.before.get(person.id);
    if (sent) return isSame(sent, { typeId, ask, reason }) ? { person, requestId: sent.id, isNew: false, settled: NOTHING, count: await this.countOf(db, person, type, facts, sent.id, ask, notCounted) } : refuse(sentBefore());
    if (!isFor(person, type, ask.from)) return refuse(notWorking === formatDay(ask.from) ? notWorkingThen(ask.from) : typeNotTheirs());
    if (notWorking) return refuse(notWorkingThen(parseDay(notWorking)));
    const shared = sharedHalf(ask, context.others.get(person.id) ?? []);
    if (shared) return refuse(overlaps(parseDay(shared.date), shared));
    if (!halves.length) return refuse(nothingToCount());

    const requestId = randomUUID();
    const settled = settle(person, new Map(types.map((one) => [one.id, one])), start, {
      stored: context.stored.get(person.id) ?? [], counted: new Map([[requestId, { typeId, halves }]]), payFrom: formatDay(firstOpenDay(today)),
    });
    if (isOwnRecord(user, person) && touchesPast(settled, today)) return refuse(ownDaysUntilToday());
    const count = leaveCount(person, type, start, { from: ask.from, added: settled.added, notCounted }, today);
    if (refuses && hasBalance(type.kind) && count.unpaidDays) return refuse(notEnoughLeave(count.days - count.unpaidDays, count.days));
    return { person, requestId, settled, count, isNew: true };
  }

  /** Of leave that is there already: what it takes, beside what would be left without it. */
  private async countOf(db: Tx | PrismaService, person: LeaveStaff, type: TypeFacts, { start, today }: LeaveFacts, requestId: string, { from }: LeaveAsk, notCounted: NotCounted[]): Promise<LeaveCount> {
    const halves = await db.hrLeaveDay.findMany({ where: { requestId }, select: { date: true, half: true, paid: true } });
    const added = halves.map(({ date, ...half }) => ({ ...half, date: formatDay(date) }));
    return leaveCount({ ...person, lines: person.lines.filter((line) => line.requestId !== requestId) }, type, start, { from, added, notCounted }, today);
  }

  private async save(tx: Tx, user: RequestUser, companyId: string, facts: LeaveFacts, { key, typeId, ask, reason }: Entry, planned: Planned[]): Promise<void> {
    const now = new Date();
    const { from, to, part } = ask;
    await tx.hrRequest.createMany({
      data: planned.map(({ requestId, person }) => ({ id: requestId, companyId, employeeId: person.id, kind: 'LEAVE' as const, status: 'APPROVED' as const, key, reason, askedAt: now, decidedAt: now, decidedById: user.id })),
    });
    await tx.hrLeaveRequest.createMany({ data: planned.map(({ requestId }) => ({ requestId, companyId, typeId, firstDay: from, lastDay: to, part })) });
    await tx.hrRequestStep.createMany({ data: planned.map(({ requestId }) => ({ companyId, requestId, kind: 'RECORDED' as const, at: now, byId: user.id, comment: reason })) });
    await saveSettled(tx, { companyId, facts, changed: planned, own: new Set(planned.map(({ requestId }) => requestId)), actorId: user.id, now });
    const name = facts.types.find(({ id }) => id === typeId)!.name;
    await recordHrChanges(tx, user, { action: 'LEAVE_RECORDED', reason, people: planned.map(({ person, count }) => ({ employeeId: person.id, changes: [...datesChanged(name, null, ask), ...countChanges(null, count)] })) });
  }

  /** One leave that somebody has opened: read again behind the locks, counted anew, and written with its step and its history. */
  private async alter(user: RequestUser, id: string, { version, reason, isPreview = false }: { version: number; reason: string; isPreview?: boolean }, work: (leave: ApprovedLeave, facts: LeaveFacts, halves: StoredHalf[]) => Next): Promise<{ count: LeaveCount }> {
    const companyId = requireCompanyId(user);
    const found = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, select: { employeeId: true } });
    if (!found) throw noSuchLeave();
    const { employeeId } = found;
    const { count, action } = await this.prisma.$transaction(async (tx) => {
      // A preview writes nothing, so nobody has to wait for it.
      if (!isPreview) await lockLeave(tx, companyId, [employeeId]);
      const facts = await readLeaveFacts(tx, companyId);
      const request = await tx.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, include: { leave: true } });
      const [person] = await loadLeavePeople(tx, companyId, [employeeId]);
      if (!request?.leave || !person) throw noSuchLeave();
      if (request.status !== 'APPROVED') throw alreadyCancelled();
      await assertUnchanged(tx, version, { version: request.version, changedById: request.changedAt ? request.changedById : request.decidedById, changedAt: request.changedAt ?? request.askedAt });

      const leave = leaveOf(request.leave, employeeId);
      const stored = (await loadStoredHalves(tx, companyId, [employeeId], [id])).get(employeeId) ?? [];
      const own = stored.filter((half) => half.requestId === id);
      const next = work(leave, facts, own);
      const isCancelled = next.step === 'CANCELLED_BY';
      const { halves, notCounted } = await this.recounted(tx, companyId, person, leave, next.ask, id, isCancelled);
      const type = facts.types.find(({ id: typeId }) => typeId === leave.typeId)!;
      const settled = settle(person, new Map(facts.types.map((one) => [one.id, one])), facts.start, {
        stored, counted: new Map([[id, { typeId: leave.typeId, halves }]]), payFrom: formatDay(firstOpenDay(facts.today)),
      });
      const moved = [...settled.gone, ...settled.added].map(({ date }) => date).sort();
      if (moved[0] < formatDay(firstOpenDay(facts.today))) throw next.closed(moved[0]);
      if (isOwnRecord(user, person) && touchesPast(settled, facts.today)) throw ownDaysUntilToday();
      if (type.archived && settled.added.length) throw typeNotOffered();
      if (settled.added.some(({ paid }) => !paid) && hasBalance(type.kind) && ruleOn(await loadCompanyRules(tx, companyId), 'NOT_ENOUGH_LEAVE', facts.today) === 'REFUSE') {
        const added = settled.added.length / 2;
        throw notEnoughLeave(added - settled.added.filter(({ paid }) => !paid).length / 2, added);
      }

      const paidNow = new Set(settled.nowPaid.filter(({ requestId }) => requestId === id).map(({ date, half }) => `${date} ${half}`));
      const kept = own.filter((half) => !settled.gone.includes(half)).map((half) => ({ ...half, paid: half.paid || paidNow.has(`${half.date} ${half.half}`) }));
      const without = { ...person, lines: person.lines.filter((line) => line.requestId !== id) };
      const count = leaveCount(without, type, facts.start, { from: next.ask.from, added: [...kept, ...settled.added], notCounted }, facts.today);
      const isSameAsk = !isCancelled && sameDates(leave, next.ask) && isNothing(settled);
      if (isPreview || isSameAsk) return { count, action: null };

      const action: LeaveAction = isCancelled ? 'LEAVE_CANCELLED' : 'LEAVE_CHANGED';
      await this.saveChange(tx, user, { companyId, facts, person, id, leave, next, reason, settled, before: countOfHalves(own), after: count, typeName: type.name, action });
      return { count, action };
    }, PATIENT);
    if (action) await this.log(user, AuditAction.UPDATE, action, { requestIds: [id], people: 1 });
    return { count };
  }

  /** What counts from now on. Refuses days on which the person does not work here, and leave that takes nothing. */
  private async recounted(tx: Tx, companyId: string, person: LeaveStaff, leave: ApprovedLeave, ask: LeaveAsk, id: string, isCancelled: boolean) {
    if (isCancelled) return { halves: [], notCounted: [] };
    const roster = await loadRoster(tx, companyId, [person.id], ask.from, ask.to);
    const { halves, notCounted, notWorking } = countHalves(ask, rosterDays(roster.people.get(person.id)!, roster.holidays, ask.from, ask.to));
    if (sameDates({ ...leave, takenOut: ask.takenOut }, ask)) return { halves, notCounted };
    if (notWorking) throw notWorkingThen(parseDay(notWorking));
    const others = await loadApprovedLeave(tx, companyId, { requestId: { not: id }, firstDay: { lte: ask.to }, lastDay: { gte: ask.from }, request: { employeeId: person.id } });
    const shared = sharedHalf(ask, others);
    if (shared) throw overlaps(parseDay(shared.date), shared);
    if (!halves.length) throw nothingToCount();
    return { halves, notCounted };
  }

  private async saveChange(tx: Tx, user: RequestUser, { companyId, facts, person, id, leave, next, reason, settled, before, after, typeName, action }: Change): Promise<void> {
    const now = new Date();
    const { ask, step } = next;
    const status: HrRequestStatus = step === 'CANCELLED_BY' ? 'CANCELLED' : 'APPROVED';
    await tx.hrRequest.update({
      where: { id }, data: { status, version: { increment: 1 }, changedById: user.id, changedAt: now, ...(status === 'CANCELLED' && { decidedAt: now, decidedById: user.id }) },
    });
    await tx.hrLeaveRequest.update({ where: { requestId: id }, data: { firstDay: ask.from, lastDay: ask.to, part: ask.part, takenOut: ask.takenOut.map(parseDay) } });
    const was: StepBefore = { from: formatDay(leave.from), to: formatDay(leave.to), part: leave.part, ...before };
    await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind: step, at: now, byId: user.id, comment: reason, before: was } });
    await saveSettled(tx, { companyId, facts, changed: [{ person, settled }], own: new Set([id]), actorId: user.id, now });
    await recordHrChange(tx, user, { action, employeeId: person.id, reason, changes: [...datesChanged(typeName, leave, ask), ...countChanges(before, after)] });
  }

  /** Never the days, the type or the reason: those are in the HR history, which only HR reads. */
  private log(user: RequestUser, action: AuditAction, event: LeaveAction, values: { requestIds: string[]; people: number }) {
    return this.audit.logTenant(user, { action, entityType: 'HR_LEAVE_REQUEST', ...(values.requestIds.length === 1 && { entityId: values.requestIds[0] }), newValues: { event, ...values } });
  }
}

type Refusal = { problem: HttpException; name: string };
type Next = {
  ask: LeaveAsk;
  step: Extract<HrRequestStepKind, 'CHANGED' | 'CANCELLED_BY'>;
  /** The refusal when a half of a closed day would come or go; `date` is the first of them. */
  closed: (date: string) => HttpException;
};
type Change = {
  companyId: string; facts: LeaveFacts; person: LeaveStaff; id: string; leave: ApprovedLeave; next: Next; reason: string;
  settled: Settled; before: Counted; after: Counted; typeName: string; action: LeaveAction;
};
const NOTHING: Settled = { gone: [], added: [], nowPaid: [], lines: [] };

const closedDay = (field: string, today: Date) => refused(field, `Days before ${inWords(firstOpenDay(today))} can no longer change.`);
/** A half of today or before comes or goes. */
const touchesPast = ({ gone, added }: Settled, today: Date) => [...gone, ...added].some(({ date }) => date <= formatDay(today));
const countOfHalves = (halves: readonly StoredHalf[]): Counted => ({ days: halves.length / 2, unpaidDays: halves.filter(({ paid }) => !paid).length / 2 });
const datesOf = ({ from, to, part, takenOut }: LeaveAsk) => ({ firstDay: formatDay(from), lastDay: formatDay(to), leavePart: part, takenOut: takenOut.join(', ') || null });
const sameDates = (a: LeaveAsk, b: LeaveAsk) => JSON.stringify(datesOf(a)) === JSON.stringify(datesOf(b));

function leaveOf({ requestId, typeId, firstDay, lastDay, part, takenOut }: NonNullable<Sent['leave']>, employeeId: string): ApprovedLeave {
  return { requestId, employeeId, typeId, from: firstDay, to: lastDay, part, takenOut: takenOut.map(formatDay) };
}

/** The same content as what is stored now: once the leave was changed or cancelled, the old answer would be wrong. */
function isSame({ leave, reason, employeeId, status }: Sent, entry: Omit<Entry, 'key'>): boolean {
  return status === 'APPROVED' && !!leave && leave.typeId === entry.typeId && reason === entry.reason && sameDates(leaveOf(leave, employeeId), entry.ask);
}

function assertPart({ from, to, part }: LeaveAsk, type: TypeFacts): void {
  if (part === 'WHOLE') return;
  if (from.getTime() !== to.getTime()) throw refused('part', 'Half a day is possible for a single day only.');
  if (!versionOn(type.versions, from)?.halfDays) throw refused('part', `${type.name} has no half days.`);
}

/** What is the same for everybody. */
function assertAsk({ typeId, ask }: Entry, { types, start, today }: LeaveFacts): void {
  const type = types.find(({ id }) => id === typeId);
  if (!type || type.archived) throw typeNotOffered();
  const open = firstOpenDay(today);
  const first = open < start.from ? start.from : open;
  assertOpenDay('from', formatDay(ask.from), today, first);
  assertOpenDay('to', formatDay(ask.to), today, first);
  assertPart(ask, type);
}

/** What the history says about the dates: always the first and the last day, which say which leave it is, and what else is new. */
function datesChanged(typeName: string, before: LeaveAsk | null, after: LeaveAsk): HrChange[] {
  const [was, is] = [before && datesOf(before), datesOf(after)];
  const days = (['firstDay', 'lastDay'] as const).map((field): HrChange => ({ field, from: was && was[field] !== is[field] ? was[field] : null, to: is[field] }));
  const others = (['leavePart', 'takenOut'] as const).filter((field) => (was ? was[field] !== is[field] : is[field] !== null && is[field] !== 'WHOLE'));
  return [about('leaveType', typeName), ...days, ...others.map((field) => ({ field, from: was?.[field] ?? null, to: is[field] }))];
}

function answered(planned: ReadonlyMap<string, Planned | Refusal>, { isSaved }: { isSaved: boolean }): LeaveRecordedDto {
  const results = [...planned].map(([employeeId, one]): LeaveLineDto => {
    if ('requestId' in one) return { employeeId, name: one.person.name, ok: true, code: null, problem: null, details: null, requestId: isSaved ? one.requestId : null, count: one.count };
    const { code, message, details } = one.problem.getResponse() as { code: string; message: string; details?: LeaveLineDto['details'] };
    return { employeeId, name: one.name, ok: false, code, problem: message, details: code === 'OVERLAPS' ? details! : null, requestId: null, count: null };
  });
  return { done: results.filter(({ ok }) => ok).length, results };
}
