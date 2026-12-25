import { randomUUID } from 'node:crypto';
import { HttpException, Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChanges, type HrChange, type LeaveAction } from '../employees/hr-history';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, BEHIND_AN_IMPORT, PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpenDay, firstOpenDay, period, refused } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { leaveCount, type LeaveCount } from './leave-count';
import { countHalves, type LeaveAsk } from './leave-halves';
import { assertPart, closedDays, firstChangeable, planCancel, planLeave, type Plan, type PlanFacts, type Sheet, type Wanted } from './leave-plan';
import { alreadyCancelled, hasClosedDays, noSuchLeave, noSuchPerson, ownDays, sentBefore, typeNotOffered } from './leave-refusals';
import type { CancelLeaveDto, ChangeLeaveDto, LeaveResultDto, RecordedLeaveDto, RecordLeaveDto, TakeOutDto } from './leave-requests.dto';
import type { Settled, StoredHalf } from './leave-settle';
import { beforeOf, changed, daysChanged, daysOf, fact, saveSettled, tellRecounted, type Writer } from './leave-writes';
import { leaveFactsOf, loadHalves, loadLeavePeople, loadLeaves, lockLeave, readLeaveFacts, touching, type LeaveFacts, type LeaveStaff, type StoredLeave } from './leave.loader';

type Tx = Prisma.TransactionClient;
/** More than half a year, for maternity leave. */
const MOST_DAYS = 190;

/** One person of a leave that is recorded: what it would be, or why not. */
type Attempt = { result: LeaveResultDto; plan: { sheet: Sheet; requestId: string; plan: Plan } | null };
/** A leave as it is, and all that a change of it hangs on. */
type Opened = { leave: StoredLeave; sheet: Sheet; own: StoredHalf[]; facts: PlanFacts };
/** What becomes of a leave. */
type Step = { settled: Settled; to: LeaveAsk; halves: StoredHalf[]; status: 'APPROVED' | 'CANCELLED'; reason: string };

/** Leave that HR records, changes, takes back in part, and cancels. It counts at once, and nobody approves it. */
@Injectable()
export class LeaveRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** For each person on their own: whoever cannot have it says why, and the others get it. The same key again changes nothing. */
  async record(user: RequestUser, { preview, key, reason, ...dto }: RecordLeaveDto): Promise<RecordedLeaveDto> {
    const companyId = requireCompanyId(user);
    period(dto, MOST_DAYS);
    if (preview) return answer(await this.attempts(this.prisma, user, await leaveFactsOf(this.prisma, companyId), dto), true);
    const attempts = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, dto.employeeIds);
      const facts = await readLeaveFacts(tx, companyId);
      const all = await this.attempts(tx, user, facts, dto, { key: key!, reason: reason! });
      await this.saveNew(tx, user, facts, { ...dto, key: key!, reason: reason! }, all);
      return all;
    }, PATIENT);
    const done = attempts.flatMap(({ plan }) => plan?.requestId ?? []);
    // Which and how many, never whose days or why: those are in the HR history only.
    if (done.length) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'HR_LEAVE_REQUEST', newValues: { event: 'LEAVE_RECORDED', people: done.length, requestIds: done } });
    return answer(attempts, false);
  }

  /** Other dates. With `preview` only what they would take. */
  async change(user: RequestUser, id: string, { version, preview, reason, ...dto }: ChangeLeaveDto): Promise<LeaveCount> {
    const companyId = requireCompanyId(user);
    const [from, to] = period(dto, MOST_DAYS);
    const plan = async (db: Tx | PrismaService, facts: LeaveFacts) => {
      const opened = await this.open(db, companyId, id, version, facts, { from, to });
      const { leave } = opened;
      const first = firstChangeable(firstOpenDay(facts.today), facts);
      const isMoved = (field: 'from' | 'to', day: Date) => day.getTime() !== leave[field].getTime();
      if (isMoved('from', from) && from < first) throw closedDays('from', first);
      if (isMoved('to', to)) {
        if (to < first) throw closedDays('to', first);
        assertOpenDay('to', dto.to, facts.today, first);
      }
      const type = facts.types.find((one) => one.id === leave.typeId)!;
      assertPart(type, from, to, dto.part);
      const asked: Wanted = { requestId: id, typeId: leave.typeId, from, to, part: dto.part, takenOut: leave.takenOut.filter((date) => date >= dto.from && date <= dto.to) };
      const planned = planLeave(opened.sheet, asked, opened.facts, leave);
      if (type.archived && planned.settled.added.some(({ requestId }) => requestId === id)) throw typeNotOffered();
      if (planned.moved.some((date) => date < formatDay(first))) throw closedDays(isMoved('from', from) ? 'from' : 'to', first);
      assertOwnDays(user, opened.sheet.person, planned.moved, facts.today);
      const isSame = !isMoved('from', from) && !isMoved('to', to) && dto.part === leave.part;
      return { opened, planned, asked, isSame };
    };
    if (preview) return (await plan(this.prisma, await leaveFactsOf(this.prisma, companyId))).planned.count;
    return this.alter(user, id, async (tx, facts) => {
      const { opened, planned, asked, isSame } = await plan(tx, facts);
      if (!isSame) await this.saveStep(tx, user, opened, { ...planned, to: asked, status: 'APPROVED', reason: reason! });
      return { answer: planned.count, event: isSame ? null : 'LEAVE_CHANGED' };
    });
  }

  /** Days on which they work after all. Without any other day that counts the leave is cancelled. */
  takeOut(user: RequestUser, id: string, { version, dates, reason }: TakeOutDto): Promise<{ ok: true }> {
    const companyId = requireCompanyId(user);
    return this.alter(user, id, async (tx, facts) => {
      const opened = await this.open(tx, companyId, id, version, facts);
      const { leave, own } = opened;
      if (dates.some((date) => !own.some((half) => half.date === date))) throw refused('dates', 'Choose days that count as leave here.');
      const first = firstChangeable(firstOpenDay(facts.today), facts);
      if (dates.some((date) => date < formatDay(first))) throw closedDays('dates', first);
      const asked: Wanted = { ...leave, takenOut: [...leave.takenOut, ...dates].sort() };
      const isLast = own.every(({ date }) => dates.includes(date));
      const planned = isLast ? { ...planCancel(opened.sheet, leave, opened.facts), halves: [] } : planLeave(opened.sheet, asked, opened.facts, leave);
      assertOwnDays(user, opened.sheet.person, planned.moved, facts.today);
      await this.saveStep(tx, user, opened, { ...planned, to: asked, status: isLast ? 'CANCELLED' : 'APPROVED', reason });
      return { answer: { ok: true }, event: isLast ? 'LEAVE_CANCELLED' : 'LEAVE_CHANGED' };
    });
  }

  /** Also after it has started. Its paid days come back on their own days. */
  cancel(user: RequestUser, id: string, { version, reason }: CancelLeaveDto): Promise<{ ok: true }> {
    const companyId = requireCompanyId(user);
    return this.alter(user, id, async (tx, facts) => {
      const opened = await this.open(tx, companyId, id, version, facts);
      const { leave, own } = opened;
      const first = firstChangeable(firstOpenDay(facts.today), facts);
      if (own.some(({ date }) => date < formatDay(first))) throw hasClosedDays(first);
      const planned = planCancel(opened.sheet, leave, opened.facts);
      assertOwnDays(user, opened.sheet.person, planned.moved, facts.today);
      await this.saveStep(tx, user, opened, { ...planned, to: leave, halves: [], status: 'CANCELLED', reason });
      return { answer: { ok: true }, event: 'LEAVE_CANCELLED' };
    });
  }

  /** What the leave would be for each person, in the order in which they were sent. */
  private async attempts(db: Tx | PrismaService, user: RequestUser, leaveFacts: LeaveFacts, dto: Pick<RecordLeaveDto, 'employeeIds' | 'typeId' | 'from' | 'to' | 'part'>, sent?: { key: string; reason: string }): Promise<Attempt[]> {
    const companyId = requireCompanyId(user);
    const { types, today } = leaveFacts;
    const ask: LeaveAsk = { from: parseDay(dto.from), to: parseDay(dto.to), part: dto.part, takenOut: [] };
    const type = types.find(({ id }) => id === dto.typeId);
    const before = sent ? await sentWith(db, companyId, dto.employeeIds, sent.key) : new Map<string, SentLeave>();
    const facts = await planFacts(db, companyId, leaveFacts);
    const assertPossible = () => {
      if (!type || type.archived) throw typeNotOffered();
      const first = firstChangeable(firstOpenDay(today), leaveFacts);
      assertOpenDay('from', dto.from, today, first);
      assertOpenDay('to', dto.to, today, first);
      assertPart(type, ask.from, ask.to, ask.part);
    };
    // What was recorded is answered again, also when it could not be recorded any more.
    if (before.size < dto.employeeIds.length) assertPossible();
    const sheets = await loadSheets(db, companyId, dto.employeeIds, ask);
    return dto.employeeIds.map((employeeId): Attempt => {
      const sheet = sheets.get(employeeId);
      const line = { employeeId, name: sheet?.person.name ?? '' };
      try {
        if (!sheet) throw noSuchPerson();
        const known = before.get(employeeId);
        if (known) return { result: recorded(line, known.id, againOf(sheet, known, { ...dto, reason: sent!.reason }, leaveFacts)), plan: null };
        const requestId = randomUUID();
        const plan = planLeave(sheet, { ...ask, requestId, typeId: dto.typeId }, facts);
        assertOwnDays(user, sheet.person, plan.moved, today);
        return { result: recorded(line, sent ? requestId : null, plan.count), plan: { sheet, requestId, plan } };
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        return { result: { ...line, ...whyNot(error), ok: false, requestId: null, count: null }, plan: null };
      }
    });
  }

  private async saveNew(tx: Tx, user: RequestUser, facts: LeaveFacts, { key, reason, typeId, part, ...dto }: Omit<RecordLeaveDto, 'preview'> & { key: string; reason: string }, attempts: Attempt[]): Promise<void> {
    const companyId = requireCompanyId(user);
    const now = new Date();
    const news = attempts.flatMap(({ plan }) => plan ?? []);
    if (!news.length) return;
    const [firstDay, lastDay] = [parseDay(dto.from), parseDay(dto.to)];
    await tx.hrRequest.createMany({
      data: news.map(({ requestId, sheet }) => ({ id: requestId, companyId, employeeId: sheet.person.id, kind: 'LEAVE', status: 'APPROVED', key, reason, askedAt: now, decidedAt: now, decidedById: user.id })),
    });
    await tx.hrRequestStep.createMany({ data: news.map(({ requestId }) => ({ companyId, requestId, kind: 'RECORDED', at: now, byId: user.id })) });
    await tx.hrLeaveRequest.createMany({ data: news.map(({ requestId }) => ({ requestId, companyId, typeId, firstDay, lastDay, part })) });
    const writer: Writer = { companyId, facts, now, enteredById: user.id };
    const changes = news.map(({ sheet, plan }) => ({ person: sheet.person, stored: sheet.stored, settled: plan.settled }));
    await saveSettled(tx, writer, changes);
    await tellRecounted(tx, writer, changes, user.id, new Set(news.map(({ requestId }) => requestId)));
    const { name } = facts.types.find(({ id }) => id === typeId)!;
    await recordHrChanges(tx, user, {
      action: 'LEAVE_RECORDED', reason,
      people: news.map(({ sheet, plan: { count } }) => ({
        employeeId: sheet.person.id,
        changes: [
          about('leaveType', name), fact('firstDay', dto.from), fact('lastDay', dto.to), ...(part === 'WHOLE' ? [] : [fact('leavePart', part)]),
          fact('leaveDays', count.days), ...(count.unpaidDays ? [fact('unpaidDays', count.unpaidDays)] : []),
        ],
      })),
    });
  }

  /** The leave with its person, as they are now. Refuses one that was cancelled, or changed since the page was opened. */
  private async open(db: Tx | PrismaService, companyId: string, id: string, version: number, facts: LeaveFacts, days?: { from: Date; to: Date }): Promise<Opened> {
    const request = await db.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, select: { employeeId: true, status: true, version: true, changedById: true, changedAt: true } });
    if (!request) throw noSuchLeave();
    if (request.status === 'CANCELLED') throw alreadyCancelled();
    const { version: now, changedById, changedAt } = request;
    await assertUnchanged(db, version, changedAt && { version: now, changedById, changedAt });
    const [leave] = await loadLeaves(db, companyId, { requestId: id });
    const sheet = (await loadSheets(db, companyId, [request.employeeId], days ?? leave, [id])).get(request.employeeId);
    if (!sheet) throw noSuchPerson();
    return { leave, sheet, own: sheet.stored.filter(({ requestId }) => requestId === id), facts: await planFacts(db, companyId, facts) };
  }

  /** One change at a time to a leave that is there, with its lines, its step and its history. `event`: null when nothing changed. */
  private async alter<T>(user: RequestUser, id: string, work: (tx: Tx, facts: LeaveFacts) => Promise<{ answer: T; event: LeaveAction | null }>): Promise<T> {
    const companyId = requireCompanyId(user);
    const { answer: done, event } = await this.prisma.$transaction(async (tx) => {
      const request = await tx.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, select: { employeeId: true } });
      if (!request) throw noSuchLeave();
      await lockLeave(tx, companyId, [request.employeeId]);
      return work(tx, await readLeaveFacts(tx, companyId));
    }, BEHIND_AN_IMPORT);
    if (event) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_LEAVE_REQUEST', entityId: id, newValues: { event } });
    return done;
  }

  private async saveStep(tx: Tx, user: RequestUser, { leave, sheet: { person, stored }, own, facts }: Opened, { settled, to, halves, status, reason }: Step): Promise<void> {
    const { companyId, now, ...writer }: Writer = { companyId: requireCompanyId(user), facts, now: new Date(), enteredById: user.id };
    const { requestId } = leave;
    const isCancelled = status === 'CANCELLED';
    const byUser = { changedById: user.id, changedAt: now };
    await tx.hrRequest.update({ where: { id: requestId }, data: { version: { increment: 1 }, ...byUser, ...(isCancelled && { status, decidedAt: now, decidedById: user.id }) } });
    await tx.hrRequestStep.create({ data: { companyId, requestId, kind: isCancelled ? 'CANCELLED' : 'CHANGED', at: now, byId: user.id, comment: reason, before: beforeOf(leave, own) } });
    if (!isCancelled) await tx.hrLeaveRequest.update({ where: { requestId }, data: { firstDay: to.from, lastDay: to.to, part: to.part, takenOut: to.takenOut.map(parseDay) } });
    const changes = [{ person, stored, settled }];
    await saveSettled(tx, { companyId, now, ...writer }, changes);
    await tellRecounted(tx, { companyId, now, ...writer }, changes, user.id, new Set([requestId]));
    const { name } = facts.types.find(({ id }) => id === leave.typeId)!;
    const days = daysChanged(daysOf(own), daysOf(halves));
    const dates = isCancelled ? [fact('firstDay', formatDay(leave.from)), fact('lastDay', formatDay(leave.to))] : datesChanged(leave, to);
    await recordHrChanges(tx, user, { action: isCancelled ? 'LEAVE_CANCELLED' : 'LEAVE_CHANGED', reason, people: [{ employeeId: person.id, changes: [about('leaveType', name), ...dates, ...days] }] });
  }
}

/** Both days, so the line says which leave it is, and what else differs. */
function datesChanged(before: LeaveAsk, after: LeaveAsk): HrChange[] {
  const day = (field: string, from: Date, to: Date) => (from.getTime() === to.getTime() ? [fact(field, formatDay(to))] : changed(field, formatDay(from), formatDay(to)));
  const takenOut = after.takenOut.filter((date) => !before.takenOut.includes(date));
  return [...day('firstDay', before.from, after.from), ...day('lastDay', before.to, after.to), ...changed('leavePart', before.part, after.part), ...(takenOut.length ? [fact('takenOut', takenOut.join(', '))] : [])];
}

/** Everything that a plan hangs on, in a fixed number of queries. `changing`: leave whose halves are needed too. */
async function loadSheets(db: Tx | PrismaService, companyId: string, employeeIds: string[], days: { from: Date; to: Date }, changing: string[] = []): Promise<Map<string, Sheet>> {
  const people = await loadLeavePeople(db, companyId, employeeIds);
  const leaves = await loadLeaves(db, companyId, { ...touching(days), request: { status: 'APPROVED', employeeId: { in: employeeIds } } });
  const halves = await loadHalves(db, companyId, employeeIds, changing);
  const roster = await loadRoster(db, companyId, employeeIds, days.from, days.to);
  const theirs = <T extends { employeeId: string }>(rows: readonly T[], id: string) => rows.filter(({ employeeId }) => employeeId === id);
  return new Map(people.map((person) => [person.id, {
    person, leaves: theirs(leaves, person.id), stored: theirs(halves, person.id), days: rosterDays(roster.people.get(person.id)!, roster.holidays, days.from, days.to),
  }]));
}

async function planFacts(db: Pick<Tx, 'hrCompanyRule'>, companyId: string, facts: LeaveFacts): Promise<PlanFacts> {
  const { today } = facts;
  return { ...facts, payFrom: firstOpenDay(today), refuses: ruleOn(await loadCompanyRules(db, companyId), 'NOT_ENOUGH_LEAVE', today) === 'REFUSE' };
}

/** The days up to today decide the pay, so nobody but the Owner changes them for themselves. */
function assertOwnDays(user: RequestUser, person: LeaveStaff, moved: readonly string[], today: Date): void {
  if (isOwnRecord(user, person) && moved.some((date) => date <= formatDay(today))) throw ownDays();
}

type SentLeave = Prisma.HrRequestGetPayload<{ include: { leave: true; leaveDays: true } }>;

async function sentWith(db: Pick<Tx, 'hrRequest'>, companyId: string, employeeIds: string[], key: string): Promise<Map<string, SentLeave>> {
  const requests = await db.hrRequest.findMany({ where: { companyId, employeeId: { in: employeeIds }, key }, include: { leave: true, leaveDays: true } });
  return new Map(requests.map((request) => [request.employeeId, request]));
}

/** The answer of a leave that is there already, as when it was recorded: its own lines are what it takes. */
function againOf({ person, days }: Sheet, { id, reason, leave, leaveDays }: SentLeave, sent: Pick<RecordLeaveDto, 'typeId' | 'from' | 'to' | 'part'> & { reason: string }, { types, start, today }: LeaveFacts): LeaveCount {
  const isSame = leave && leave.typeId === sent.typeId && formatDay(leave.firstDay) === sent.from && formatDay(leave.lastDay) === sent.to && leave.part === sent.part && reason === sent.reason;
  if (!isSame) throw sentBefore();
  const ask = { from: leave.firstDay, to: leave.lastDay, part: leave.part, takenOut: leave.takenOut.map(formatDay) };
  const halves = leaveDays.map((half) => ({ ...half, date: formatDay(half.date) }));
  const lines = person.lines.filter(({ requestId }) => requestId === id).map((line) => ({ ...line, date: formatDay(line.day) }));
  const others = { ...person, lines: person.lines.filter(({ requestId }) => requestId !== id) };
  return leaveCount(others, types.find((type) => type.id === leave.typeId)!, start, { from: ask.from, halves, lines, notCounted: countHalves(ask, days).notCounted }, today);
}

const recorded = (line: Pick<LeaveResultDto, 'employeeId' | 'name'>, requestId: string | null, count: LeaveCount): LeaveResultDto => ({ ...line, ok: true, code: null, problem: null, details: null, requestId, count });

function whyNot(error: HttpException): Pick<LeaveResultDto, 'code' | 'problem' | 'details'> {
  const { code, message, details } = error.getResponse() as { code: string; message: string; details?: LeaveResultDto['details'] };
  return { code, problem: message, details: code === 'OVERLAPS' ? details! : null };
}

const answer = (attempts: Attempt[], preview: boolean): RecordedLeaveDto => ({ done: preview ? 0 : attempts.filter(({ result }) => result.ok).length, results: attempts.map(({ result }) => result) });
