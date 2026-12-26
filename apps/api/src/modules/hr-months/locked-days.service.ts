import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { seesOwnersRuns } from '../payroll/run/whose-month';
import { OWN } from '../attendance/attendance-changes.service';
import { basisOn, momentAfter } from '../attendance/day-changes';
import { COPY_KEPT, isAnotherDay, loadCopies, seenNow, type Copy } from '../attendance/locked-days';
import { changedPayDay, type PayDay } from '../attendance/pay-day';
import { listPeople, personOf } from '../attendance/people';
import { loadPeople } from '../attendance/attendance.loader';
import { loadDays, monthOf } from '../attendance/person-days';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange, type MonthAction } from '../employees/hr-history';

import { closedMonth, shareMonths } from '../hr-setup/month-lock';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { ChangePaidDayDto, ClosedPeopleQueryDto, ClosedPersonDto, KeepLockedDayDto, PaidDayDto, TakeBackPaidDayDto } from './hr-months.dto';
import type { LeaveLeft, MonthSums } from './locked-day';
import { bothHalves, leaveStays, noChange, nothingToKeep, noSuchDay, notPaid, onlyOwnerOpens, onlyWorkingDays, tooLongAgo } from './month-refusals';
import { isTooLongAgo } from './pay-days';

type Tx = Prisma.TransactionClient;
const HALF = { first: 'firstHalf', second: 'secondHalf' } as const;

/** What HR reads and does about days whose month is closed. The copy itself never changes. */
@Injectable()
export class LockedDaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Everybody whose days of a month are closed, with their sums and their leave, for the page and for the file. */
  async people(user: RequestUser, month: string, { shopId }: ClosedPeopleQueryDto): Promise<ClosedPersonDto[]> {
    const { companyId } = await this.open(user);
    const [from, to] = monthOf(parseDay(`${month}-01`));
    const listed = await listPeople(this.prisma, companyId, { from, to, shopId, shopDay: to });
    const ids = listed.map(({ id }) => id);
    const [facts, rows, changes] = await Promise.all([
      loadPeople(this.prisma, companyId, ids, to, to),
      this.prisma.hrLockedPerson.findMany({ where: { companyId, employeeId: { in: ids }, lock: { month: from, reopenedAt: null } }, include: { lock: { select: { employeeId: true, lockedAt: true } } }, orderBy: { lock: { lockedAt: 'asc' } } }),
      this.prisma.hrPaidDayChange.findMany({ where: { companyId, employeeId: { in: ids }, takenBackAt: null, date: { gte: from, lte: to } }, orderBy: { date: 'asc' }, include: { enteredBy: { select: { name: true } } } }),
    ]);
    // As loadCopies reads them: one from before the month was opened and closed again does not count any more.
    const copies = await loadCopies(this.prisma, companyId, [...new Set(changes.map(({ employeeId }) => employeeId))], from, to);
    const counting = changes.filter(({ employeeId, date, enteredAt }) => { const copy = copies.get(employeeId)?.get(formatDay(date)); return !!copy && enteredAt >= copy.lockedAt; });
    return listed.flatMap((one): ClosedPersonDto[] => {
      const theirs = rows.filter(({ employeeId }) => employeeId === one.id);
      const person = facts.get(one.id);
      if (!theirs.length || !person) return [];
      // After a last day that moved a person can have two locks in a month: their sums belong together.
      const sums = theirs.map((row) => row.sums as unknown as MonthSums).reduce(addSums);
      return [{
        ...personOf(one, person, to), sums, leave: theirs[theirs.length - 1].leave as unknown as LeaveLeft[], closedAlone: theirs.every(({ lock }) => lock.employeeId !== null),
        paidDays: counting.filter(({ employeeId }) => employeeId === one.id).map(({ id, date, first, second, reason, enteredAt, enteredBy }) => ({
          id, date: formatDay(date), first: first as PaidDayDto['first'], second: second as PaidDayDto['second'], reason, at: enteredAt.toISOString(), by: enteredBy?.name ?? null,
        })),
      }];
    });
  }

  /** The copy stays as it is although something came or changed since. It is asked for again once something else does. */
  async keep(user: RequestUser, { employeeId, date, reason }: KeepLockedDayDto): Promise<{ ok: true }> {
    await this.onDay(user, 'LOCKED_DAY_KEPT', { employeeId, date, reason }, async (tx, companyId, copy) => {
      const day = parseDay(date);
      const theirs = (await loadDays(tx, { companyId, employeeIds: [employeeId], from: day, to: day, now: new Date(), timeZone: await companyTimeZone(tx, companyId) })).get(employeeId);
      if (!theirs || !isAnotherDay(theirs.days[0], copy)) throw nothingToKeep();
      const basis = { ...basisOn(theirs.facts, date), [COPY_KEPT]: seenNow(theirs, theirs.days[0]) } as Prisma.InputJsonObject;
      await tx.hrDayKept.create({ data: { companyId, employeeId, date: day, reason, basis, keptAt: momentAfter(theirs.facts, new Date()), keptById: user.id } });
      return [];
    });
    return { ok: true };
  }

  /** Other halves for a day of a month that is paid. Where the days for the pay come from attendance a later run pays or takes the difference; where they are typed HR puts them right there. */
  async changePaid(user: RequestUser, { employeeId, date, reason = '', preview = false, ...asked }: ChangePaidDayDto): Promise<{ before: PayDay; after: PayDay }> {
    let answer: { before: PayDay; after: PayDay } | null = null;
    const work = async (tx: Tx, companyId: string, copy: Copy): Promise<HrChange[]> => {
      const closed = await closedMonth(tx, companyId, [employeeId], [{ from: parseDay(date), to: parseDay(date) }]);
      const isOwner = seesOwnersRuns(user);
      if (closed?.isPaid && closed.onlyOwnerKnows && !isOwner) throw onlyOwnerOpens();
      if (!closed?.isPaid) throw notPaid(closed, isOwner);
      if (isTooLongAgo(parseDay(closed.month), await companyToday(tx, companyId))) throw tooLongAgo();
      const before = copy.change?.pay ?? copy.pay;
      if (before.kind !== 'SHIFT') throw onlyWorkingDays();
      const now = { first: copy.change?.first ?? copy.day.first, second: copy.change?.second ?? copy.day.second };
      // A half that is left out stays as it is.
      const next = { first: asked.first ?? now.first, second: asked.second ?? now.second };
      if (now.first === next.first && now.second === next.second) throw noChange();
      const missing = (['first', 'second'] as const).find((half) => next[half] === null);
      if (missing) throw bothHalves(missing);
      for (const half of ['first', 'second'] as const) if (next[half] !== now[half] && now[half] === 'LEAVE') throw leaveStays(half);
      // From the copy, not from the change before.
      const after = changedPayDay(copy.pay, [copy.day.first, copy.day.second], [next.first, next.second]);
      answer = { before, after };
      if (preview) return [];
      await tx.hrPaidDayChange.create({ data: { id: randomUUID(), companyId, employeeId, date: parseDay(date), first: next.first!, second: next.second!, pay: after as unknown as Prisma.InputJsonObject, reason, enteredAt: new Date(), enteredById: user.id } });
      return [{ field: HALF.first, from: now.first, to: next.first }, { field: HALF.second, from: now.second, to: next.second }].filter(({ from, to }) => from !== to);
    };
    await this.onDay(user, 'PAID_DAY_CHANGED', { employeeId, date, reason }, work, preview);
    return answer!;
  }

  /** The change before it counts again, or the copy. */
  async takeBackPaid(user: RequestUser, id: string, { reason }: TakeBackPaidDayDto): Promise<{ ok: true }> {
    const { companyId } = await this.open(user);
    const line = await this.prisma.hrPaidDayChange.findFirst({ where: { id, companyId, takenBackAt: null }, select: { employeeId: true, date: true } });
    if (!line) throw noSuchDay();
    await this.onDay(user, 'PAID_DAY_TAKEN_BACK', { employeeId: line.employeeId, date: formatDay(line.date), reason }, async (tx) => {
      const { count } = await tx.hrPaidDayChange.updateMany({ where: { id, companyId, takenBackAt: null }, data: { takenBackAt: new Date(), takenBackById: user.id } });
      if (!count) throw noSuchDay();
      return [];
    });
    return { ok: true };
  }

  /** On the copy of one day that stands, with the person locked, and with its line in the history. */
  private async onDay(user: RequestUser, action: MonthAction, { employeeId, date, reason }: { employeeId: string; date: string; reason: string }, work: (tx: Tx, companyId: string, copy: Copy) => Promise<HrChange[]>, isPreview = false): Promise<void> {
    const { companyId, office } = await this.open(user);
    await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw noSuchDay();
      if (office.isTheirs(employee)) throw hrRefusal('OWN_RECORD', OWN);
      const copy = (await loadCopies(tx, companyId, [employeeId], parseDay(date), parseDay(date))).get(employeeId)?.get(date);
      if (!copy) throw noSuchDay();
      const changes = await work(tx, companyId, copy);
      if (!isPreview) await recordHrChange(tx, user, { action, employeeId, reason, changes: [{ field: 'date', from: null, to: date }, ...changes] });
    }, { maxWait: 20_000, timeout: 20_000 });
    // Never what was changed or why: that is in the history, which only HR reads.
    if (!isPreview) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_MONTH', entityId: employeeId, newValues: { event: action, date } });
  }

  private async open(user: RequestUser): Promise<{ companyId: string; office: HrRules }> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople('Only the Owner and HR close a month.');
    return { companyId, office };
  }
}

function addSums(a: MonthSums, b: MonthSums): MonthSums {
  const days = Object.fromEntries(Object.entries(a.days).map(([result, count]) => [result, count + b.days[result as keyof MonthSums['days']]])) as MonthSums['days'];
  const add = (field: Exclude<keyof MonthSums, 'days'>) => a[field] + b[field];
  return {
    days, withoutAttendance: add('withoutAttendance'), worked: add('worked'), normal: add('normal'), extra: add('extra'), permission: add('permission'), overLimit: add('overLimit'), missed: add('missed'), holidaysWorked: add('holidaysWorked'),
    daysWorked: add('daysWorked'),
  };
}
