import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type AttendanceAction, type HrChange } from '../employees/hr-history';
import { recountLeave } from '../hr-leave/leave-recount';
import { lockHrSetup } from '../hr-setup/hr-setup-changes';
import { assertOpen, closedDays, shareMonths } from '../hr-setup/month-lock';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { NO_PERSON, NOT_SAVED, OWN, TOO_OLD, WAITS } from './attendance-changes.service';
import { isOpen, type Clock } from './day-changes';
import { changedDay, choiceChanges, choiceProblem, confirmedEntries, confirmProblem, takenBackChanges, type ChoiceItem, type ConfirmItem } from './extra-changes';
import { openClock, type ExtraView } from './extra-days';
import { newestOf } from './extra-time';
import type { ConfirmExtraDto, ExtraResultsDto, SetHolidayWorkDto } from './extra.dto';
import { loadExtra } from './extra.loader';
import { NOT_AN_OPEN_DAY } from './typed-times';

type Tx = Prisma.TransactionClient;
type Who = { companyId: string; employeeId: string };
/** One person whose record is locked, and the time after the lock was given. */
type Locked = Who & { tx: Tx; clock: Clock };
type Item = { employeeId: string; date: string; part?: ConfirmItem['part'] };
/** `problems`: one for each item in its order, null when it is done. */
type Done = { problems: (string | null)[]; entries: { changes: HrChange[]; reason?: string }[] };
type Work<T extends Item> = (locked: Locked, items: T[]) => Promise<Done>;

const OTHER_DAY_TOO_OLD = 'The other day is before the first day of last month, so it stays free. Take the choice back and keep the free day.';

/** What HR confirms of the extra time and enters for work on a holiday. Always for one person after the other, whose days are read again behind the lock. */
@Injectable()
export class ExtraChangesService {
  private readonly logger = new Logger(ExtraChangesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async confirm(user: RequestUser, { items, undecided = false }: ConfirmExtraDto): Promise<ExtraResultsDto> {
    return this.save(user, items, 'EXTRA_TIME_CONFIRMED', async (locked, theirs) => {
      const { tx, clock, companyId, employeeId } = locked;
      const view = await viewFor(locked, theirs);
      if (!view) return { problems: theirs.map(() => NOT_AN_OPEN_DAY), entries: [] };
      const rows: Prisma.HrExtraTimeCreateManyInput[] = [];
      const done: Parameters<typeof confirmedEntries>[0] = [];
      const problems = theirs.map(({ date, part, found, minutes, reason: written }) => {
        const item: ConfirmItem = { date, part, found, minutes, reason: written || null };
        const problem = confirmProblem(view, item, undecided);
        if (problem) return problem;
        const newest = newestOf(view.facts.confirmations, date, part);
        const before = newest?.found === found ? newest : null;
        if (before && before.minutes === minutes && before.reason === item.reason) return null;
        // The newest one counts, and two servers do not have exactly the same clock.
        const confirmedAt = new Date(Math.max(clock.now.getTime(), newest ? newest.at.getTime() + 1 : 0));
        rows.push({ companyId, employeeId, date: parseDay(date), part, found, confirmed: minutes, reason: item.reason, confirmedAt, confirmedById: user.id });
        done.push({ item, before });
        return null;
      });
      await tx.hrExtraTime.createMany({ data: rows });
      return { problems, entries: confirmedEntries(done) };
    });
  }

  async choose(user: RequestUser, { items }: SetHolidayWorkDto): Promise<ExtraResultsDto> {
    return this.save(user, items, 'HOLIDAY_WORK_SET', async (locked, theirs) => {
      const changes: HrChange[] = [];
      const problems: (string | null)[] = [];
      for (const { date, choice, otherDay = null, madeBy } of theirs) {
        // Read again each time: a day off that was just given cannot be chosen twice.
        const view = await viewFor(locked, [{ date }]);
        const item: ChoiceItem = { date, choice, otherDay, madeBy };
        const problem = view ? choiceProblem(view, item) : NOT_AN_OPEN_DAY;
        problems.push(problem);
        if (problem) continue;
        await enter(user, locked, item);
        changes.push(...choiceChanges(item));
      }
      return { problems, entries: changes.length ? [{ changes }] : [] };
    });
  }

  /** The other day gets back what it was before, unless somebody has planned it since. */
  async takeBack(user: RequestUser, id: string, keepDayOff: boolean): Promise<{ ok: true }> {
    const { companyId, office } = await this.open(user);
    const standing = { id, companyId, takenBackAt: null };
    const known = await this.prisma.hrHolidayWork.findFirst({ where: standing, select: { employeeId: true, otherDay: true } });
    if (!known) throw noChoice();
    const { employeeId } = known;
    const date = await this.prisma.$transaction(async (tx) => {
      const clock = await this.locked(tx, { companyId, employeeId }, known.otherDay !== null, (employee) => {
        if (!employee) throw noChoice();
        if (office.isTheirs(employee)) throw hrRefusal('OWN_RECORD', OWN);
      });
      const line = await tx.hrHolidayWork.findFirst({ where: standing });
      if (!line) throw noChoice();
      const [day, otherDay] = [formatDay(line.date), line.otherDay && formatDay(line.otherDay)];
      await assertOpen(tx, companyId, [employeeId], [day, ...(otherDay ? [otherDay] : [])].map((one) => ({ from: parseDay(one), to: parseDay(one) })));
      const keepsDayOff = keepDayOff && otherDay !== null;
      if (day < clock.firstDay) throw new ConflictException(TOO_OLD);
      if (otherDay && !keepsDayOff && otherDay < clock.firstDay) throw new ConflictException(OTHER_DAY_TOO_OLD);
      await tx.hrHolidayWork.update({ where: { id }, data: { takenBackAt: clock.now, takenBackById: user.id, dayOffKept: keepsDayOff } });
      if (line.otherDay && !keepsDayOff) await giveBack(tx, { companyId, employeeId, date: line.otherDay, shiftId: line.shiftBeforeId, since: line.enteredAt, by: user.id });
      await recordHrChange(tx, user, { action: 'HOLIDAY_WORK_TAKEN_BACK', employeeId, changes: takenBackChanges({ date: day, choice: line.choice, otherDay, keepsDayOff }) });
      return day;
    }, WAITS);
    await this.log(user, 'HOLIDAY_WORK_TAKEN_BACK', [{ employeeId, date }]);
    return { ok: true };
  }

  /** One transaction for each person, so that one who fails does not undo the others, and always in the same order. */
  private async save<T extends Item & { otherDay?: string }>(user: RequestUser, items: T[], action: AttendanceAction, work: Work<T>): Promise<ExtraResultsDto> {
    const { companyId, office } = await this.open(user);
    const people = await this.prisma.employee.findMany({ where: { companyId, id: { in: [...new Set(items.map(({ employeeId }) => employeeId))] } }, select: { id: true, name: true } });
    const nameOf = new Map(people.map(({ id, name }) => [id, name]));
    const problemOf = new Map<Item, string | null>();
    for (const [employeeId, theirs] of [...groupBy(items, (item) => item.employeeId)].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const problems = nameOf.has(employeeId) ? await this.saveOne(user, office, { companyId, employeeId }, theirs, action, work) : theirs.map(() => NO_PERSON);
      theirs.forEach((item, index) => problemOf.set(item, problems[index]));
    }
    const results = items.map((item) => {
      const problem = problemOf.get(item)!;
      return { employeeId: item.employeeId, name: nameOf.get(item.employeeId) ?? '', date: item.date, part: item.part ?? null, ok: problem === null, problem, before: null, after: null };
    });
    const done = results.filter(({ ok }) => ok);
    if (done.length) await this.log(user, action, done);
    return { done: done.length, results };
  }

  private async saveOne<T extends Item & { otherDay?: string }>(user: RequestUser, office: HrRules, who: Who, items: T[], action: AttendanceAction, work: Work<T>): Promise<(string | null)[]> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        let refused: string | null = null;
        const clock = await this.locked(tx, who, items.some(({ otherDay }) => otherDay), (employee) => {
          refused = !employee ? NO_PERSON : office.isTheirs(employee) ? OWN : null;
        });
        if (refused !== null) return items.map(() => refused);
        // A closed month changes nothing any more: neither the day itself nor the free one.
        const closed = await closedDays(tx, who.companyId, who.employeeId, items.flatMap(({ date, otherDay }) => [date, ...(otherDay ? [otherDay] : [])]));
        const whyClosed = ({ date, otherDay }: T) => closed.get(date) ?? (otherDay && closed.get(otherDay)) ?? null;
        const open = items.filter((item) => !whyClosed(item));
        const { problems: ofOpen, entries } = open.length ? await work({ ...who, tx, clock }, open) : { problems: [], entries: [] };
        const problems = items.map((item) => whyClosed(item) ?? ofOpen[open.indexOf(item)]);
        for (const entry of entries) await recordHrChange(tx, user, { ...entry, action, employeeId: who.employeeId });
        return problems;
      }, WAITS);
    } catch (error) {
      // The people before this one are saved, so the answer has to say what was done.
      this.logger.error('Extra time or work on a holiday of one person was not saved', error instanceof Error ? error.stack : String(error));
      return items.map(() => NOT_SAVED);
    }
  }

  /**
   * The locks of every change here, always in this order. `changesRoster`: a day of the roster changes, for which shifts and
   * holidays have to stay as they are. Nobody who has locked an employee may ask for these two afterwards.
   */
  private async locked(tx: Tx, { companyId, employeeId }: Who, changesRoster: boolean, check: (employee: Awaited<ReturnType<typeof lockEmployee>>) => void): Promise<Clock> {
    await shareMonths(tx, companyId);
    if (changesRoster) {
      await lockHrSetup(tx, companyId, 'shifts');
      await lockHrSetup(tx, companyId, 'holidays');
    }
    check(await lockEmployee(tx, companyId, employeeId));
    const timeZone = await companyTimeZone(tx, companyId);
    return openClock(tx, companyId, new Date(), timeZone);
  }

  private async open(user: RequestUser): Promise<{ companyId: string; office: HrRules }> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople();
    return { companyId, office };
  }

  /** Who and which days. What was entered is in the history, which only HR reads. */
  private log(user: RequestUser, event: AttendanceAction, done: { employeeId: string; date: string }[]) {
    const unique = (values: string[]) => [...new Set(values)].sort();
    return this.audit.logTenant(user, {
      action: AuditAction.UPDATE, entityType: 'ATTENDANCE',
      newValues: { event, employeeIds: unique(done.map(({ employeeId }) => employeeId)), days: unique(done.map(({ date }) => date)) },
    });
  }
}

const noChoice = () => new NotFoundException('This choice was not found, or it was taken back already. Load the page again.');

/** The days of these items as they are now; null when none of them can be changed. */
async function viewFor({ tx, companyId, employeeId, clock }: Locked, items: { date: string }[]): Promise<ExtraView | null> {
  const days = items.filter((item) => isOpen(item, clock)).map(({ date }) => date).sort();
  if (!days.length) return null;
  const found = await loadExtra(tx, { companyId, employeeIds: [employeeId], from: parseDay(days[0]), to: parseDay(days[days.length - 1]), clock });
  return found.get(employeeId)?.view ?? null;
}

/** Writes a choice down, and with another day off that day into the roster. */
async function enter(user: RequestUser, { tx, companyId, employeeId, clock }: Locked, { date, choice, otherDay, madeBy }: ChoiceItem): Promise<void> {
  const free = otherDay ? { employeeId, date: parseDay(otherDay) } : null;
  const before = free && (await tx.hrRosterDay.findUnique({ where: { employeeId_date: free }, select: { shiftId: true } }));
  await tx.hrHolidayWork.create({
    data: { companyId, employeeId, date: parseDay(date), choice, madeBy, otherDay: free?.date ?? null, shiftBeforeId: before?.shiftId ?? null, enteredAt: clock.now, enteredById: user.id },
  });
  if (free) await tx.hrRosterDay.upsert({ where: { employeeId_date: free }, create: { ...free, companyId, shiftId: null }, update: { shiftId: null } });
}

/**
 * Only while the day is off because of the choice: what somebody planned for it since stays, also a day off. A shift that is in
 * the archive by now is not given again: then the usual one counts. Leave over the day took nothing for it until now.
 */
async function giveBack(tx: Tx, { companyId, employeeId, date, shiftId, since, by }: Who & { date: Date; shiftId: string | null; since: Date; by: string }): Promise<void> {
  const planned = await tx.hrHistory.findMany({ where: { companyId, employeeId, action: 'ROSTER_DAYS_CHANGED', createdAt: { gt: since } }, select: { changes: true } });
  if (planned.some(({ changes }) => changedDay(changes as HrChange[], formatDay(date)))) return;
  const free = { companyId, employeeId, date, shiftId: null };
  const shift = shiftId && (await tx.shift.findFirst({ where: { id: shiftId, companyId, archived: false }, select: { id: true } }));
  if (shift) await tx.hrRosterDay.updateMany({ where: free, data: { shiftId: shift.id } });
  else await tx.hrRosterDay.deleteMany({ where: free });
  await recountLeave(tx, { companyId, employeeIds: [employeeId], days: [{ from: date, to: date }], by });
}
