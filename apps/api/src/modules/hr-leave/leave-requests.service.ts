import { type HttpException, Injectable } from '@nestjs/common';
import { AuditAction, type HrRequestStepKind, type HrRequestStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type LeaveAction } from '../employees/hr-history';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { isClosedFor } from '../hr-setup/month-lock';
import { assertOpenDay, inWords, period, refused } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { leaveCount, type LeaveCount } from './leave-count';
import { addAskedLeave, notEnoughOn, saveRecorded } from './leave-asked';
import { countHalves, sharedHalf, type LeaveAsk, type NotCounted } from './leave-halves';
import { assertPart, isTooMuch, loadOthers, loadPlanning, tooMuch, whatItTakes, whyNotPossible, type Planning } from './leave-plan';
import { hasBalance, type TypeFacts } from './leave-rules';
import {
  ABOUT_THEM, alreadyCancelled, askHr, hasClosedDays, noSuchLeave, noSuchPerson, notEnoughLeave, nothingToCount, ownDaysUntilToday, sentBefore, stillWaits, typeNotOffered, wasRejected,
} from './leave-refusals';
import type { CancelLeaveDto, ChangeLeaveDto, LeaveLineDto, LeaveRecordedDto, RecordLeaveDto, TakeOutDaysDto } from './leave-requests.dto';
import { settle, type Settled, type StoredHalf } from './leave-settle';
import { countChanges, datesChanged, isNothing, sameDates, saveSettled, type Counted, type StepBefore } from './leave-writes';
import { leaveFactsOf, leaveOf, loadLeavePeople, loadStoredHalves, lockLeave, readLeaveFacts, type ApprovedLeave, type LeaveFacts, type LeaveStaff } from './leave.loader';
import { loadHrMarks, loadRequestPeople, type DeciderView, type RequestPeople } from './request-people';
import { keptRules } from './request-store';
import { whoHasIt, type WaitsFor } from './request-turn';

type Tx = Prisma.TransactionClient;
const MOST_DAYS = 190;

/** Leave that is recorded, or sent for people, before somebody is chosen. */
type Entry = { key: string; typeId: string; ask: LeaveAsk; reason: string; isFiled: boolean };
type Sent = Prisma.HrRequestGetPayload<{ include: { leave: true } }>;
type Context = Pick<Planning, 'facts'> & {
  planning: Planning;
  refuses: boolean;
  /** What was entered with this key before. */
  before: Map<string, Sent>;
  /** Who decides about leave that is filed. */
  deciders: RequestPeople | null;
  kept: ReturnType<typeof keptRules>;
};
/** What becomes of one person. `isNew`: there is something to save. `waitsFor`: null when it counts at once. */
type Planned = { person: LeaveStaff; requestId: string; settled: Settled; count: LeaveCount; isNew: boolean; waitsFor: WaitsFor | null; decides: DeciderView | null };

/** Leave that HR records, sends for somebody and changes. Each half of it is paid from the balance, or unpaid. */
@Injectable()
export class LeaveRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** For one person or many, each with an answer of their own: one who cannot get it does not stop the others. */
  async record(user: RequestUser, { employeeIds: sent, typeId, preview, as, ...dto }: RecordLeaveDto): Promise<LeaveRecordedDto> {
    const companyId = requireCompanyId(user);
    const employeeIds = sent.map((id) => id.toLowerCase());
    const [from, to] = period(dto, MOST_DAYS);
    const entry: Entry = { key: dto.key ?? randomUUID(), typeId, reason: dto.reason ?? '', isFiled: as === 'FILED', ask: { from, to, part: dto.part, takenOut: [] } };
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
      const [recorded, filed] = [saved.filter((one) => !one.waitsFor), saved.flatMap((one) => (one.waitsFor ? [{ ...one, waitsFor: one.waitsFor }] : []))];
      const now = new Date();
      if (recorded.length) await saveRecorded(tx, user, { companyId, facts, now, askedAt: now, ...entry, planned: recorded });
      if (filed.length) await addAskedLeave(tx, { companyId, facts, now, askedAt: now, ...entry, filedBy: user, planned: filed });
      return { planned, saved };
    }, PATIENT);
    if (saved.length) await this.log(user, AuditAction.CREATE, entry.isFiled ? 'LEAVE_FILED' : 'LEAVE_RECORDED', { requestIds: saved.map(({ requestId }) => requestId), people: saved.length });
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
      return { ask, step: 'CHANGED', closed: (date) => closedDay(date < formatDay(leave.from) || first > formatDay(leave.from) ? 'from' : 'to', facts.open) };
    });
    return count;
  }

  /** Single days, such as one on which the person came. Without any day left the leave is cancelled. */
  async takeOut(user: RequestUser, id: string, { version, dates, reason }: TakeOutDaysDto): Promise<{ ok: true }> {
    await this.alter(user, id, { version, reason }, (leave, { open }, halves) => {
      const counted = new Set(halves.map(({ date }) => date));
      if (!dates.every((date) => counted.has(date))) throw refused('dates', 'Choose days that count as leave here.');
      const isAll = [...counted].every((date) => dates.includes(date));
      const ask = { from: leave.from, to: leave.to, part: leave.part, takenOut: [...leave.takenOut, ...dates].sort() };
      return { ask, step: isAll ? 'CANCELLED_BY' : 'CHANGED', closed: () => closedDay('dates', open) };
    });
    return { ok: true };
  }

  /** Also after it has started. What was paid comes back on its own days. */
  async cancel(user: RequestUser, id: string, { version, reason }: CancelLeaveDto): Promise<{ ok: true }> {
    await this.alter(user, id, { version, reason }, ({ from, to, part, takenOut }, { open }) => ({
      ask: { from, to, part, takenOut }, step: 'CANCELLED_BY', closed: () => hasClosedDays(open),
    }));
    return { ok: true };
  }

  /** By the person themself, until the day before it starts. */
  async cancelOwn(user: RequestUser, id: string): Promise<void> {
    await this.alter(user, id, { reason: '' }, ({ from, to, part, takenOut }, { today }) => {
      if (today >= from) throw askHr();
      return { ask: { from, to, part, takenOut }, step: 'CANCELLED', closed: askHr };
    });
  }

  /** By the person, in the order sent: what they get, or why not. */
  private async planAll(db: Tx | PrismaService, user: RequestUser, companyId: string, employeeIds: string[], entry: Entry, facts: LeaveFacts): Promise<Map<string, Planned | Refusal>> {
    const [planning, rules, before, deciders] = await Promise.all([
      loadPlanning(db, companyId, facts, employeeIds, entry.ask), loadCompanyRules(db, companyId),
      db.hrRequest.findMany({ where: { companyId, employeeId: { in: employeeIds }, key: entry.key }, include: { leave: true } }),
      entry.isFiled ? loadRequestPeople(db, companyId, employeeIds) : null,
    ]);
    const context: Context = {
      facts, planning, deciders, refuses: notEnoughOn(rules, facts.today) === 'REFUSE', kept: keptRules(rules, 'LEAVE', facts.today, true),
      before: new Map(before.map((request) => [request.employeeId, request])),
    };
    const planned = new Map<string, Planned | Refusal>();
    for (const id of employeeIds) {
      const person = planning.people.get(id);
      planned.set(id, person ? await this.planOne(db, user, person, entry, context) : { problem: noSuchPerson(), name: '' });
    }
    return planned;
  }

  private async planOne(db: Tx | PrismaService, user: RequestUser, person: LeaveStaff, { typeId, ask, reason, isFiled }: Entry, { facts, planning, refuses, before, deciders, kept }: Context): Promise<Planned | Refusal> {
    const refuse = (problem: HttpException): Refusal => ({ problem, name: person.name });
    const sent = before.get(person.id);
    const requestId = sent?.id ?? randomUUID();
    const wanted = { requestId, typeId, ask };
    const takes = whatItTakes(planning, person, wanted, { isOwn: isOwnRecord(user, person) });
    const { type, settled, count, notCounted } = takes;
    if (sent) {
      if (!isSame(sent, { typeId, ask, reason })) return refuse(sentBefore());
      const waits = sent.status === 'WAITING' ? { as: sent.waitingAs!, userId: sent.approverId } as WaitsFor : null;
      const decides = waits && deciders ? deciders.viewOf(waits) : null;
      return { person, requestId, isNew: false, settled: NOTHING, waitsFor: waits, decides, count: waits ? count : await this.countOf(db, person, type, facts, sent.id, ask, notCounted) };
    }
    const problem = whyNotPossible(planning, person, wanted, takes, ABOUT_THEM);
    if (problem) return refuse(problem);

    const isPastManagers = isFiled && (await isClosedFor(db, requireCompanyId(user), person.id, settled.added.map(({ date }) => date)));
    const waitsFor = isFiled && deciders ? whoHasIt({ path: kept.path, person: deciders.personOf(person.id), filedBy: user.id, isPastManagers }, deciders.peopleOf(person.id, user.id)) : null;
    if (!waitsFor && isOwnRecord(user, person) && touchesPast(settled, facts.today)) return refuse(ownDaysUntilToday());
    if (refuses && isTooMuch(takes)) return refuse(tooMuch(takes));
    return { person, requestId, settled, count, isNew: true, waitsFor, decides: waitsFor && deciders!.viewOf(waitsFor) };
  }

  /** Of leave that is there already: what it takes, beside what would be left without it. */
  private async countOf(db: Tx | PrismaService, person: LeaveStaff, type: TypeFacts, { start, today }: LeaveFacts, requestId: string, { from }: LeaveAsk, notCounted: NotCounted[]): Promise<LeaveCount> {
    const halves = await db.hrLeaveDay.findMany({ where: { requestId }, select: { date: true, half: true, paid: true } });
    const added = halves.map(({ date, ...half }) => ({ ...half, date: formatDay(date) }));
    return leaveCount({ ...person, lines: person.lines.filter((line) => line.requestId !== requestId) }, type, start, { from, added, notCounted }, today);
  }

  /** One leave that somebody has opened: read again behind the locks, counted anew, and written with its step and its history. */
  private async alter(user: RequestUser, id: string, { version, reason, isPreview = false }: { version?: number; reason: string; isPreview?: boolean }, work: (leave: ApprovedLeave, facts: LeaveFacts, halves: StoredHalf[]) => Next): Promise<{ count: LeaveCount }> {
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
      if (request.status !== 'APPROVED') throw NOT_APPROVED[request.status]();
      await assertUnchanged(tx, version, { version: request.version, changedById: request.changedAt ? request.changedById : request.decidedById, changedAt: request.changedAt ?? request.askedAt });

      const leave = leaveOf(request.leave, employeeId);
      const stored = (await loadStoredHalves(tx, companyId, [employeeId], [id])).get(employeeId) ?? [];
      const own = stored.filter((half) => half.requestId === id);
      const next = work(leave, facts, own);
      const isCancelled = isCancelling(next.step);
      const { halves, notCounted } = await this.recounted(tx, companyId, person, leave, next.ask, id, isCancelled);
      const type = facts.types.find(({ id: typeId }) => typeId === leave.typeId)!;
      // HR changes nothing about their own days until today, also not what is paid, on the website and in the app. For everybody else what they cancel pays for it.
      const changesOwn = isOwnRecord(user, person) && (next.step !== 'CANCELLED' || (await loadHrMarks(tx, companyId))(person));
      const settled = settle(person, new Map(facts.types.map((one) => [one.id, one])), facts.start, {
        stored, counted: new Map([[id, { typeId: leave.typeId, halves }]]), payFrom: formatDay(changesOwn ? dayAfter(facts.today) : facts.payFrom),
      });
      const moved = [...settled.gone, ...settled.added].map(({ date }) => date).sort();
      if (moved[0] < formatDay(facts.open)) throw next.closed(moved[0]);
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
    if (notWorking) throw ABOUT_THEM.notWorkingThen(parseDay(notWorking));
    const others = (await loadOthers(tx, companyId, [person.id], ask.from, ask.to)).filter(({ requestId }) => requestId !== id);
    const shared = sharedHalf(ask, others);
    if (shared) throw ABOUT_THEM.overlaps(parseDay(shared.date), shared, others.find(({ requestId }) => requestId === shared.requestId)!);
    if (!halves.length) throw nothingToCount();
    return { halves, notCounted };
  }

  private async saveChange(tx: Tx, user: RequestUser, { companyId, facts, person, id, leave, next, reason, settled, before, after, typeName, action }: Change): Promise<void> {
    const now = new Date();
    const { ask, step } = next;
    const status: HrRequestStatus = isCancelling(step) ? 'CANCELLED' : 'APPROVED';
    await tx.hrRequest.update({
      where: { id }, data: { status, version: { increment: 1 }, changedById: user.id, changedAt: now, ...(status === 'CANCELLED' && { decidedAt: now, decidedById: user.id }) },
    });
    await tx.hrLeaveRequest.update({ where: { requestId: id }, data: { firstDay: ask.from, lastDay: ask.to, part: ask.part, takenOut: ask.takenOut.map(parseDay), ...(!sameDates({ ...leave, takenOut: ask.takenOut }, ask) && NOT_ASKED_AS_PERMISSION) } });
    const was: StepBefore = { from: formatDay(leave.from), to: formatDay(leave.to), part: leave.part, ...before };
    await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind: step, at: now, byId: user.id, comment: reason || null, before: was } });
    await saveSettled(tx, { companyId, facts, changed: [{ person, settled }], own: new Set([id]), actorId: user.id, now });
    await recordHrChange(tx, user, { action, employeeId: person.id, reason: reason || undefined, changes: [...datesChanged(typeName, leave, ask), ...countChanges(before, after)] });
  }

  /** Never the days, the type or the reason: those are in the HR history, which only HR reads. */
  private log(user: RequestUser, action: AuditAction, event: LeaveAction, values: { requestIds: string[]; people: number }) {
    return this.audit.logTenant(user, { action, entityType: 'HR_LEAVE_REQUEST', ...(values.requestIds.length === 1 && { entityId: values.requestIds[0] }), newValues: { event, ...values } });
  }
}

type Refusal = { problem: HttpException; name: string };
type Next = {
  ask: LeaveAsk;
  /** CANCELLED: by the person. */
  step: Extract<HrRequestStepKind, 'CHANGED' | 'CANCELLED' | 'CANCELLED_BY'>;
  /** The refusal when a half of a closed day would come or go; `date` is the first of them. */
  closed: (date: string) => HttpException;
};
type Change = {
  companyId: string; facts: LeaveFacts; person: LeaveStaff; id: string; leave: ApprovedLeave; next: Next; reason: string;
  settled: Settled; before: Counted; after: Counted; typeName: string; action: LeaveAction;
};
/** The times of half a day that was asked for as permission belong to the dates of then. */
const NOT_ASKED_AS_PERMISSION = { askedFrom: null, askedTo: null };
const isCancelling = (step: Next['step']) => step !== 'CHANGED';
const NOT_APPROVED = { WAITING: stillWaits, REJECTED: wasRejected, CANCELLED: alreadyCancelled } as const;
const NOTHING: Settled = { gone: [], added: [], nowPaid: [], lines: [] };

const closedDay = (field: string, open: Date) => refused(field, `Days before ${inWords(open)} can no longer change.`);
/** A half of today or before comes or goes. */
const touchesPast = ({ gone, added }: Settled, today: Date) => [...gone, ...added].some(({ date }) => date <= formatDay(today));
const countOfHalves = (halves: readonly StoredHalf[]): Counted => ({ days: halves.length / 2, unpaidDays: halves.filter(({ paid }) => !paid).length / 2 });

/** The same content as what is stored now: once the leave was changed, rejected or cancelled, the old answer would be wrong. */
function isSame({ leave, reason, employeeId, status }: Sent, entry: Pick<Entry, 'typeId' | 'reason' | 'ask'>): boolean {
  return (status === 'APPROVED' || status === 'WAITING') && !!leave && leave.typeId === entry.typeId && reason === entry.reason && sameDates(leaveOf(leave, employeeId), entry.ask);
}

/** What is the same for everybody. */
function assertAsk({ typeId, ask }: Entry, { types, start, today, open }: LeaveFacts): void {
  const type = types.find(({ id }) => id === typeId);
  if (!type || type.archived) throw typeNotOffered();
  const first = open < start.from ? start.from : open;
  assertOpenDay('from', formatDay(ask.from), today, first);
  assertOpenDay('to', formatDay(ask.to), today, first);
  assertPart(ask, type);
}

function answered(planned: ReadonlyMap<string, Planned | Refusal>, { isSaved }: { isSaved: boolean }): LeaveRecordedDto {
  const results = [...planned].map(([employeeId, one]): LeaveLineDto => {
    if ('requestId' in one) return { employeeId, name: one.person.name, ok: true, code: null, problem: null, details: null, requestId: isSaved ? one.requestId : null, count: one.count, decides: one.decides };
    const { code, message, details } = one.problem.getResponse() as { code: string; message: string; details?: LeaveLineDto['details'] };
    return { employeeId, name: one.name, ok: false, code, problem: message, details: code === 'OVERLAPS' ? details! : null, requestId: null, count: null, decides: null };
  });
  return { done: results.filter(({ ok }) => ok).length, results };
}
