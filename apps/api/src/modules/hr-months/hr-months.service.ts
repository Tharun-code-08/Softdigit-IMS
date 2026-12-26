import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditAction, type PayrollRunStatus, Prisma, RoleName } from '@prisma/client';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { OWN } from '../attendance/attendance-changes.service';
import type { HandResult } from '../attendance/corrections';
import type { Clock } from '../attendance/day-changes';
import { openClock } from '../attendance/extra-days';
import { listPeople, type Listed } from '../attendance/people';
import { monthOf } from '../attendance/person-days';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange, type MonthAction } from '../employees/hr-history';
import { recountLeave } from '../hr-leave/leave-recount';
import { noSuchPerson } from '../hr-leave/leave-refusals';
import { lockLeave } from '../hr-leave/leave.loader';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { closeMonths, monthKey, monthStart, nextMonth } from '../hr-setup/month-lock';
import { workingPeriod } from '../hr-setup/roster-day';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { MOVED } from '../payroll/payments/payment-lines';
import { forMonthOf, type HeldBy, heldMonths } from '../payroll/run/held';
import { seesOwnersRuns } from '../payroll/run/whose-month';
import { runsNotThere } from '../payroll/seen-pay';
import { BLOCKERS, type Blocker } from './blockers';
import type { ListOpenDto, LockMonthDto, LockPersonDto, MonthDto, OpenLineDto, OpenLinesDto, ReopenMonthDto } from './hr-months.dto';
import { sumsOf, type LeaveLeft, type MonthSums } from './locked-day';
import { isTooLongAgo } from './pay-days';
import { copyOf, loadKinds, loadLeaveLeft, loadMonth, settledAs, unsettledBefore, type CopiedDay, type SaidOfDays } from './month-data';
import { cannot, cannotBecause, daysNotSettled, lastDayToCome, laterRunPaid, laterRunStands, noLastDay, noOpenDays, notReady, onlyOwnerOpens, ownRunPaid, ownRunStands, personHasOpenDays, whyNotText, type WhyNot } from './month-refusals';

type Tx = Prisma.TransactionClient;
const PAGE = 100;
/** Closing 200 people takes some seconds, and waits for changes that are running. */
const CLOSING = { maxWait: 20_000, timeout: 60_000 };
const ROWS_AT_ONCE = 500;
const NAME = { select: { name: true } } as const;

type Standing = Prisma.HrMonthLockGetPayload<{ include: { lockedBy: typeof NAME } }>;
type RunOf = ReadonlyMap<string, PayrollRunStatus>;
/**
 * What is known of the months of a company. A run from which somebody was paid counts as PAID here, because it does not go back any more.
 * `runs`: by the month, the pay run of HR that pays it. `ownRuns`: the Owner's own one, of which nobody else is told. For others a run in
 * which everybody is hidden from them is like one of these, and so is what a run has of somebody hidden. `seesOwn`: whoever asks may know
 * of them. `laterRuns`: finished runs of later months that hold a closed month for somebody. `asSeen`: what holds a month of a person, in
 * the same way.
 */
type Months = { closeFrom: Date | null; locks: Standing[]; runs: RunOf; ownRuns: RunOf; laterRuns: HeldBy[]; asSeen: (employeeId: string, held: readonly HeldBy[]) => HeldBy[]; seesOwn: boolean; clock: Clock };
type OpenDays = { name: string; employeeCode: string; month: string };

/** Closes a month: nothing about its days changes any more, and payroll reads the copy. */
@Injectable()
export class HrMonthsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** From the first month that is closed here to this one, the newest first. */
  async list(user: RequestUser): Promise<MonthDto[]> {
    const { companyId } = await this.open(user);
    const months = await this.monthsOf(this.prisma, user, companyId);
    if (!months.closeFrom) return [];
    const people = await this.prisma.hrLockedPerson.groupBy({ by: ['lockId'], where: { companyId, lock: { reopenedAt: null } }, _count: { _all: true } });
    const alone = await this.prisma.hrMonthLock.findMany({ where: { companyId, employeeId: { not: null }, reopenedAt: null }, select: { month: true, employeeId: true } });
    const last = lastLocked(months);
    const openDays = last && months.closeFrom <= last ? await this.openDaysOf(this.prisma, companyId, months.closeFrom, last) : [];
    const countOf = new Map(people.map(({ lockId, _count }) => [lockId, _count._all]));
    const all: MonthDto[] = [];
    for (let month = months.closeFrom; formatDay(month) <= months.clock.today; month = nextMonth(month)) {
      const lock = lockOf(months, month);
      const [whyNotLock, whyNotReopen] = [await this.whyNotLock(this.prisma, companyId, months, month), whyStaysClosed(months, month)];
      const [key, run] = [monthKey(month), shownRun(months, month)];
      all.push({
        month: key, status: !lock ? 'OPEN' : run === 'PAID' ? 'PAID' : 'LOCKED', version: lock?.version ?? null, lockedAt: lock?.lockedAt.toISOString() ?? null, lockedBy: lock?.lockedBy?.name ?? null,
        people: lock ? (countOf.get(lock.id) ?? 0) : null, closedAlone: new Set(alone.filter((one) => one.month.getTime() === month.getTime()).map(({ employeeId }) => employeeId)).size,
        run, whyNotLock, whyNotReopen, canChangePaidDays: !!lock && isPaidByHr(months, month) && !isTooLongAgo(month, parseDay(months.clock.today)),
        notClosed: whoHasOpenDays(openDays.filter((one) => one.month === key)),
      });
    }
    return all.reverse();
  }

  /** What still has to be settled in a month, by person and day, with how many there are of each kind. */
  async whatIsOpen(user: RequestUser, month: string, { kind, shopId, cursor = 0 }: ListOpenDto): Promise<OpenLinesDto> {
    const { companyId } = await this.open(user);
    const day = parseDay(`${month}-01`);
    const { clock } = await this.monthsOf(this.prisma, user, companyId);
    const people = await this.peopleOf(this.prisma, companyId, day, shopId);
    const lines = await this.blocking(this.prisma, companyId, people, day, clock);
    const shown = kind ? lines.filter(({ code }) => code === kind) : lines;
    return { counts: countsOf(lines), lines: shown.slice(cursor, cursor + PAGE), nextCursor: shown.length > cursor + PAGE ? cursor + PAGE : null };
  }

  /** Everybody at once: all of it or nothing. Sent twice with the same key it closes once. */
  async lock(user: RequestUser, month: string, { key }: LockMonthDto): Promise<MonthDto> {
    const { companyId } = await this.open(user);
    const day = parseDay(`${month}-01`);
    const done = await this.prisma.$transaction(async (tx) => {
      await closeMonths(tx, companyId);
      if (await tx.hrMonthLock.findFirst({ where: { companyId, key }, select: { id: true } })) return null;
      const months = await this.monthsOf(tx, user, companyId);
      const why = await this.whyNotLock(tx, companyId, months, day);
      if (why) throw cannotBecause(why);
      const people = await this.peopleOf(tx, companyId, day);
      const saved = await this.close(tx, user, { companyId, people, month: day, clock: months.clock, key, employeeId: null });
      await recordHrChange(tx, user, { action: 'MONTH_LOCKED', changes: [{ field: 'month', from: null, to: month }, ...countChanges(saved)] });
      return saved;
    }, CLOSING);
    if (done) await this.log(user, 'MONTH_LOCKED', { month, ...done });
    return this.one(user, month);
  }

  async reopen(user: RequestUser, month: string, { version, reason }: ReopenMonthDto): Promise<MonthDto> {
    const { companyId } = await this.open(user);
    const day = parseDay(`${month}-01`);
    await this.prisma.$transaction(async (tx) => {
      await closeMonths(tx, companyId);
      const months = await this.monthsOf(tx, user, companyId);
      const lock = lockOf(months, day);
      if (lock) await assertUnchanged(tx, version, { version: lock.version, changedById: lock.lockedById, changedAt: lock.lockedAt });
      const why = whyStaysClosed(months, day);
      if (why) throw cannotBecause(why);
      if (isFinished(months.ownRuns.get(month)) || laterRunsOf(months, day).length) throw onlyOwnerOpens();
      await this.keepPaid(tx, lock!);
      await this.openAgain(tx, user, [lock!.id], reason);
      await recordHrChange(tx, user, { action: 'MONTH_REOPENED', reason, changes: [{ field: 'month', from: null, to: month }] });
    }, CLOSING);
    await this.log(user, 'MONTH_REOPENED', { month });
    return this.one(user, month);
  }

  /**
   * One person: all open days up to the last working day, one lock for each month, without waiting for the month. Also somebody
   * who was added late, whose days lie in months that are closed for everybody else. Nobody can settle those days any more, so HR
   * says how they count: a day without a word would be paid in full.
   */
  async lockPerson(user: RequestUser, employeeId: string, { key, unsettled }: LockPersonDto): Promise<{ months: string[] }> {
    const { companyId, office } = await this.open(user);
    const done = await this.prisma.$transaction(async (tx) => {
      await closeMonths(tx, companyId);
      const known = await tx.hrMonthLock.findMany({ where: { companyId, employeeId, key }, select: { month: true } });
      if (known.length) return { months: known.map(({ month }) => monthKey(month)), saved: null };
      const months = await this.monthsOf(tx, user, companyId);
      if (!months.closeFrom) throw cannot('NO_FIRST_MONTH', months.clock.today.slice(0, 7));
      const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, name: true, employeeCode: true, designation: true, userId: true, joiningDate: true, exitDate: true, status: true, isActive: true } });
      if (!employee) throw noSuchPerson();
      const period = workingPeriod(employee, months.closeFrom, null);
      // A last day that is still to come makes nobody a leaver yet.
      const exitDate = employee.exitDate && formatDay(employee.exitDate) < months.clock.today ? employee.exitDate : null;
      const last = exitDate ?? lastLocked(months);
      if (!last) throw employee.exitDate ? lastDayToCome() : noLastDay();
      const listed: Listed[] = [employee];
      const [closed, saved, open]: [string[], { people: number; days: number }, string[]] = [[], { people: 1, days: 0 }, []];
      for (let month = monthStart(period?.first ?? months.closeFrom); period && month <= last; month = nextMonth(month)) {
        // Somebody who stays is closed alone only where everybody else is.
        if (!exitDate && !lockOf(months, month)) continue;
        const { days, notSettled } = await this.close(tx, user, { companyId, people: listed, month, clock: months.clock, key, employeeId, unsettled });
        open.push(...notSettled);
        if (days) closed.push(monthKey(month));
        saved.days += days;
      }
      if (!closed.length) throw noOpenDays();
      if (open.length && !unsettled) throw daysNotSettled(open);
      if (open.length && office.isTheirs(employee)) throw hrRefusal('OWN_RECORD', OWN);
      await recordHrChange(tx, user, { action: 'MONTH_LOCKED', employeeId, changes: [{ field: 'months', from: null, to: closed.join(', ') }, { field: 'days', from: null, to: String(saved.days) }, ...(open.length ? [{ field: 'countedAs', from: String(open.length), to: unsettled! }] : [])] });
      return { months: closed, saved };
    }, CLOSING);
    if (done.saved) await this.log(user, 'MONTH_LOCKED', { employeeId, months: done.months, days: done.saved.days });
    return { months: done.months };
  }

  /** What was closed for this person alone, all of it, such as when the last working day was a wrong one. */
  async reopenPerson(user: RequestUser, employeeId: string, { reason }: ReopenMonthDto): Promise<{ ok: true }> {
    const { companyId } = await this.open(user);
    const reopened = await this.prisma.$transaction(async (tx) => {
      await closeMonths(tx, companyId);
      const months = await this.monthsOf(tx, user, companyId);
      const locks = await tx.hrMonthLock.findMany({ where: { companyId, employeeId, reopenedAt: null }, orderBy: { month: 'asc' } });
      // Of a month that is paid the copy stays.
      const open = locks.filter(({ month }) => shownRun(months, month) !== 'PAID');
      // Only a run with a payslip of this person uses these days.
      const using = months.asSeen(employeeId, ((await heldMonths(tx, companyId, { employeeId })).get(employeeId) ?? []).filter((held) => open.some(({ month }) => month.getTime() === held.month.getTime())));
      const ofHr = furthestHeld(using, false);
      if (ofHr) throw cannotBecause(runStands(ofHr));
      if (using.length) throw months.seesOwn ? cannotBecause(runStands(furthestHeld(using, true)!)) : onlyOwnerOpens();
      // Behind a later month that is closed for everybody nobody could settle these days again.
      const newest = months.locks[months.locks.length - 1];
      if (newest && open.some(({ month }) => month < newest.month)) throw cannot('LATER_MONTH', monthKey(open[0].month));
      if (!locks.length) throw cannot('NOT_LOCKED', 'this');
      if (!open.length) throw cannot('MONTH_PAID', monthKey(locks[0].month));
      await this.openAgain(tx, user, open.map(({ id }) => id), reason);
      const keys = open.map(({ month }) => monthKey(month));
      await recordHrChange(tx, user, { action: 'MONTH_REOPENED', employeeId, reason, changes: [{ field: 'months', from: null, to: keys.join(', ') }] });
      return keys;
    }, CLOSING);
    await this.log(user, 'MONTH_REOPENED', { employeeId, months: reopened });
    return { ok: true };
  }

  /** With the lock of the months. Refuses while something is open, counts leave a last time, and writes the copies. */
  private async close(tx: Tx, user: RequestUser, { companyId, people, month, clock, key, employeeId, unsettled }: { companyId: string; people: Listed[]; month: Date; clock: Clock; key: string; employeeId: string | null; unsettled?: HandResult }): Promise<{ people: number; days: number; /** Days that nobody settled and that can no longer change. */ notSettled: string[] }> {
    const ids = people.map(({ id }) => id).sort();
    const [first, last] = monthOf(month);
    await lockLeave(tx, companyId, ids);
    await recountLeave(tx, { companyId, employeeIds: ids, days: [{ from: first, to: last }], by: user.id });
    const found = await loadMonth(tx, companyId, ids, month, clock, await this.kindsOf(companyId));
    // Days that can no longer change can no longer be settled either: for somebody who was added late HR says how they count.
    const blocking = [...found.values()].flatMap((one) => one.blocking).filter(({ date }) => !employeeId || date >= clock.firstDay);
    if (blocking.length) throw notReady(countsOf(blocking), employeeId ? blocking.map(({ date }) => date).sort()[0] : undefined);

    const [kinds, leaveLeft] = [await loadKinds(tx, companyId, month), await loadLeaveLeft(tx, companyId, ids, month, parseDay(clock.today))];
    const notSettled = employeeId && found.has(employeeId) ? unsettledBefore(found.get(employeeId)!, month, clock.firstDay) : [];
    const said: SaidOfDays | null = unsettled && notSettled.length ? { dates: new Set(notSettled), result: unsettled, by: (await tx.user.findUnique({ where: { id: user.id }, ...NAME }))?.name ?? null, at: clock.now } : null;
    const copies = ids.flatMap((id): { id: string; days: CopiedDay[] }[] => {
      const theirs = said ? settledAs(found.get(id)!, said) : found.get(id);
      const days = theirs ? copyOf(theirs, month, clock.timeZone, kinds) : [];
      return days.length ? [{ id, days }] : [];
    });
    const rows = copies.flatMap(({ id, days }) => days.map((one) => ({ id, ...one })));
    // Of one person without open days there is nothing to close. A month without anybody is closed all the same: they go in order.
    if (employeeId && !rows.length) return { people: 0, days: 0, notSettled };
    const { id: lockId } = await tx.hrMonthLock.create({ data: { companyId, month, employeeId, key, lockedAt: clock.now, lockedById: user.id } });
    for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
      await tx.hrLockedDay.createMany({
        data: rows.slice(start, start + ROWS_AT_ONCE).map(({ id, date, shopId, day, pay }) => ({ lockId, employeeId: id, date: parseDay(date), companyId, shopId, day: day as unknown as Prisma.InputJsonObject, pay: pay as unknown as Prisma.InputJsonObject })),
      });
    }
    await tx.hrLockedPerson.createMany({
      data: copies.map(({ id, days }) => ({ lockId, employeeId: id, companyId, sums: sumsOf(days) as unknown as Prisma.InputJsonObject, leave: (leaveLeft.get(id) ?? []) as unknown as Prisma.InputJsonArray })),
    });
    return { people: copies.length, days: rows.length, notSettled };
  }

  private async kindsOf(companyId: string): Promise<{ hasPermission: boolean }> {
    return { hasPermission: await this.hrOffice.has(companyId, 'hr-permission') };
  }

  /**
   * Before a month is opened for everybody: the pay of these people was made from the copies, such as the last pay of somebody who left, by a run
   * that is in review or further. Their copies stay as if they had been closed alone, at the same moment, so what HR changed of a paid day
   * still counts, and closing the month again leaves them. Nobody is told of it here: it can be a run that only the Owner knows of.
   */
  private async keepPaid(tx: Tx, { id: lockId, companyId, month, lockedAt, lockedById }: Standing): Promise<void> {
    const held = await heldMonths(tx, companyId, forMonthOf(month));
    if (!held.size) return;
    const people = await tx.hrLockedPerson.findMany({ where: { lockId, employeeId: { in: [...held.keys()] } }, select: { employeeId: true }, orderBy: { employeeId: 'asc' } });
    for (const { employeeId } of people) {
      const alone = await tx.hrMonthLock.create({ data: { companyId, month, employeeId, key: randomUUID(), lockedAt, lockedById } });
      await tx.hrLockedDay.updateMany({ where: { lockId, employeeId }, data: { lockId: alone.id } });
      await tx.hrLockedPerson.updateMany({ where: { lockId, employeeId }, data: { lockId: alone.id } });
    }
  }

  private async openAgain(tx: Tx, user: RequestUser, lockIds: string[], reason: string): Promise<void> {
    await tx.hrMonthLock.updateMany({ where: { id: { in: lockIds } }, data: { reopenedAt: new Date(), reopenedById: user.id, reopenReason: reason, version: { increment: 1 } } });
    await tx.hrLockedDay.updateMany({ where: { lockId: { in: lockIds } }, data: { standing: false } });
  }

  private async monthsOf(db: Tx, user: RequestUser, companyId: string): Promise<Months> {
    const [timeZone, settings, locks, runs] = await Promise.all([
      companyTimeZone(db, companyId), loadCompanyRules(db, companyId),
      db.hrMonthLock.findMany({ where: { companyId, employeeId: null, reopenedAt: null }, orderBy: { month: 'asc' }, include: { lockedBy: NAME } }),
      db.payrollRun.findMany({ where: { companyId }, select: { id: true, type: true, periodYear: true, periodMonth: true, status: true, ownerOnly: true, payments: { where: { state: { in: [...MOVED] } }, take: 1, select: { id: true } } } }),
    ]);
    const hasPaid = new Set(runs.filter(({ status, payments }) => status === 'APPROVED' && payments.length > 0).map(({ id }) => id));
    const notThere = await runsNotThere(db, user, { companyId });
    const hidden = new Set(user.role === RoleName.OWNER ? [] : (await db.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, select: { id: true } })).map(({ id }) => id));
    const asSeen: Months['asSeen'] = (employeeId, held) => held.map((one) => ({ ...one, status: hasPaid.has(one.runId) ? 'PAID' : one.status, ownerOnly: one.ownerOnly || hidden.has(employeeId) }));
    // By another run than that of the month: few, however many people and closed months there are.
    const late = locks.map(({ month }) => ({ holdsMonth: month, run: { NOT: { periodYear: month.getUTCFullYear(), periodMonth: month.getUTCMonth() + 1 } } }));
    const held = late.length ? [...(await heldMonths(db, companyId, { OR: late }))].flatMap(([id, ofPerson]) => asSeen(id, ofPerson)) : [];
    const clock = await openClock(db, companyId, new Date(), timeZone);
    const from = ruleOn(settings, 'CLOSE_FROM', parseDay(clock.today));
    const [ofHr, own] = [new Map<string, PayrollRunStatus>(), new Map<string, PayrollRunStatus>()];
    for (const { id, type, periodYear, periodMonth, status, ownerOnly } of runs) {
      // A last pay, or a bonus beside it, is not the pay of the month.
      if (type !== 'MONTHLY') continue;
      const [runOf, key] = [ownerOnly || notThere.has(id) ? own : ofHr, `${periodYear}-${String(periodMonth).padStart(2, '0')}`];
      runOf.set(key, furthest(runOf.get(key), hasPaid.has(id) ? 'PAID' : status)!);
    }
    return { closeFrom: from ? parseDay(from) : null, locks, runs: ofHr, ownRuns: own, // A leaver run pays also a month whose own run is still to come, and only for one person.
      laterRuns: held.filter(({ type, month, runMonth }) => type !== 'LEAVER' && runMonth > month), asSeen, seesOwn: seesOwnersRuns(user), clock };
  }

  private async whyNotLock(db: Tx, companyId: string, months: Months, month: Date): Promise<{ code: WhyNot; text: string } | null> {
    const code = this.whyStaysOpen(months, month);
    if (code) return told(code, monthKey(month));
    const last = new Date(month.getTime() - 24 * 3600_000);
    const text = whoHasOpenDays(months.closeFrom! <= last ? await this.openDaysOf(db, companyId, months.closeFrom!, last) : []);
    return text ? { code: 'EARLIER_MONTH', text } : null;
  }

  private whyStaysOpen(months: Months, month: Date): WhyNot | null {
    const { closeFrom, clock } = months;
    if (!closeFrom) return 'NO_FIRST_MONTH';
    if (month < closeFrom) return 'BEFORE_FIRST_MONTH';
    if (lockOf(months, month)) return 'ALREADY_LOCKED';
    if (parseDay(clock.today) <= nextMonth(month)) return 'TOO_EARLY';
    for (let earlier = closeFrom; earlier < month; earlier = nextMonth(earlier)) if (!lockOf(months, earlier)) return 'EARLIER_MONTH';
    return null;
  }

  /** Who has days in these closed months that are in no copy: HR added them late, or another joining day or last day made more days. */
  private openDaysOf(db: Pick<Tx, '$queryRaw'>, companyId: string, first: Date, last: Date): Promise<OpenDays[]> {
    return db.$queryRaw<OpenDays[]>`
      SELECT e.name, e.employee_code AS "employeeCode", to_char(m.month, 'YYYY-MM') AS month
      FROM employees e CROSS JOIN generate_series(${first}::date, ${last}::date, interval '1 month') AS m(month)
      CROSS JOIN LATERAL (SELECT GREATEST(COALESCE(e.joining_date, m.month::date), m.month::date) AS first, LEAST(COALESCE(e.exit_date, 'infinity'::date), (m.month + interval '1 month - 1 day')::date) AS last) AS d
      WHERE e.company_id = ${companyId}::uuid AND (e.exit_date IS NOT NULL OR (e.status <> 'EXITED' AND e.is_active)) AND d.first <= d.last
        AND (SELECT count(*) FROM hr_locked_days k WHERE k.employee_id = e.id AND k.standing AND k.date BETWEEN d.first AND d.last) < d.last - d.first + 1
      ORDER BY m.month, e.name, e.employee_code`;
  }

  private peopleOf(db: Pick<Tx, '$queryRaw'>, companyId: string, month: Date, shopId?: string): Promise<Listed[]> {
    const [from, to] = monthOf(month);
    return listPeople(db, companyId, { from, to, shopId, shopDay: to });
  }

  private async blocking(db: Tx, companyId: string, people: Listed[], month: Date, clock: Clock): Promise<OpenLineDto[]> {
    const found = await loadMonth(db, companyId, people.map(({ id }) => id), month, clock, await this.kindsOf(companyId));
    // Nobody can settle a day that has not come yet.
    return people.flatMap(({ id, name, employeeCode }) => (found.get(id)?.blocking ?? []).filter(({ state }) => state !== 'COMING').map((line) => ({ ...line, employeeId: id, name, employeeCode })));
  }

  private async one(user: RequestUser, month: string): Promise<MonthDto> {
    return (await this.list(user)).find((one) => one.month === month)!;
  }

  private async open(user: RequestUser): Promise<{ companyId: string; office: HrRules }> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople('Only the Owner and HR close a month.');
    return { companyId, office };
  }

  private log(user: RequestUser, event: MonthAction, values: object) {
    return this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_MONTH', newValues: { event, ...values } });
  }
}

export type LockedPerson = { sums: MonthSums; leave: LeaveLeft[] };
const lockOf = ({ locks }: Pick<Months, 'locks'>, month: Date) => locks.find((lock) => lock.month.getTime() === month.getTime()) ?? null;
/** The last day of the newest month that is closed for everybody. */
const lastLocked = ({ locks }: Months): Date | null => (locks.length ? monthOf(locks[locks.length - 1].month)[1] : null);
const told = (code: WhyNot, month: string) => ({ code, text: whyNotText(code, month) });

const ORDER: readonly (PayrollRunStatus | null | undefined)[] = ['DRAFT', 'REVIEW', 'APPROVED', 'PAID'];
/** Of several runs for one month the one that is furthest counts. */
const furthest = (one: PayrollRunStatus | null | undefined, other: PayrollRunStatus | null | undefined): PayrollRunStatus | null => (ORDER.indexOf(one) > ORDER.indexOf(other) ? one : other) ?? null;
/** The run of a month, as far as whoever asks may know of it. */
const shownRun = ({ runs, ownRuns, seesOwn }: Pick<Months, 'runs' | 'ownRuns' | 'seesOwn'>, month: Date): PayrollRunStatus | null =>
  furthest(runs.get(monthKey(month)), seesOwn ? ownRuns.get(monthKey(month)) : null);
/** From review on a run stands on the days as they were closed. */
const isFinished = (run: PayrollRunStatus | null | undefined): boolean => !!run && run !== 'DRAFT';

/** Of the runs of HR, or of the Owner's, one that is paid, because that one can never go back. Otherwise the first. */
const furthestHeld = (held: readonly HeldBy[], ownerOnly: boolean): HeldBy | undefined => {
  const theirs = held.filter((one) => one.ownerOnly === ownerOnly);
  return theirs.find(({ status }) => status === 'PAID') ?? theirs[0];
};
const laterRunsOf = ({ laterRuns }: Pick<Months, 'laterRuns'>, month: Date) => laterRuns.filter((held) => held.month.getTime() === month.getTime());
/** Whether a run of HR's has paid somebody for a month. Only then its days change as paid days. */
const isPaidByHr = (months: Months, month: Date): boolean => months.runs.get(monthKey(month)) === 'PAID' || furthestHeld(laterRunsOf(months, month), false)?.status === 'PAID';
/** Which run stands on the days of somebody. One of the Owner's only for the Owner. */
const runStands = ({ month, runMonth, ownerOnly, status }: HeldBy): { code: WhyNot; text: string } => {
  const [run, key] = [monthKey(runMonth), monthKey(month)];
  if (status === 'PAID' && run !== key) return laterRunPaid(run, key, ownerOnly);
  if (ownerOnly) return ownRunStands(run);
  return run === key ? told('RUN_NOT_DRAFT', key) : laterRunStands(run, key);
};

/** As far as whoever asks may know. */
function whyStaysClosed(months: Months, month: Date): { code: WhyNot; text: string } | null {
  const { locks, runs, ownRuns, seesOwn } = months;
  const key = monthKey(month);
  const newest = locks[locks.length - 1];
  if (!lockOf(months, month)) return told('NOT_LOCKED', key);
  if (runs.get(key) === 'PAID') return told('MONTH_PAID', key);
  if (seesOwn && ownRuns.get(key) === 'PAID') return ownRunPaid(key);
  const [later, own] = [furthestHeld(laterRunsOf(months, month), false), seesOwn ? furthestHeld(laterRunsOf(months, month), true) : undefined];
  // Also behind a later month that is closed, because opening that one would not help.
  const paid = [later, own].find((held) => held?.status === 'PAID');
  if (paid) return runStands(paid);
  if (newest.month.getTime() !== month.getTime()) return told('LATER_MONTH', key);
  if (isFinished(runs.get(key))) return told('RUN_NOT_DRAFT', key);
  if (later) return runStands(later);
  if (seesOwn && isFinished(ownRuns.get(key))) return ownRunStands(key);
  return own ? runStands(own) : null;
}

function countsOf(lines: readonly { code: Blocker }[]): Partial<Record<Blocker, number>> {
  return Object.fromEntries(BLOCKERS.flatMap((code) => { const count = lines.filter((line) => line.code === code).length; return count ? [[code, count]] : []; }));
}
const whoHasOpenDays = ([first, ...others]: OpenDays[]): string | null => (first ? personHasOpenDays(first, new Set(others.map(({ employeeCode }) => employeeCode).filter((code) => code !== first.employeeCode)).size) : null);
const countChanges = ({ people, days }: { people: number; days: number }): HrChange[] => [{ field: 'people', from: null, to: String(people) }, { field: 'days', from: null, to: String(days) }];
