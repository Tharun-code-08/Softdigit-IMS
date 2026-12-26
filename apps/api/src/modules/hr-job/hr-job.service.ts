import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { assertShopScope, isShopScopedRole, requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { assertDepartmentOpen } from '../employees/departments.service';
import { changedFields, JOB_ACTIONS, recordHrChange, type HrChange, type JobAction } from '../employees/hr-history';
import { giveCreditsSoon } from '../hr-leave/leave-credits';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { BEHIND_AN_IMPORT } from '../hr-setup/hr-setup-changes';
import { assertOpen as assertMonthsOpen, loadOpenDays } from '../hr-setup/month-lock';
import { workingPeriod } from '../hr-setup/roster-day';
import { dayAfter, parseDay } from '../payroll/pay-lines';
import { assertLastDayFree } from '../payroll/run/leaver-day';
import type { ChangeJobDto, ChangeJoiningDayDto, JobDto, SetLastDayDto, TakeBackJobChangeDto, TakeBackLastDayDto } from './job.dto';
import { dropped, entered, takenBack } from './job-history';
import { changeDays, isSame, moved, newIn, RECORD_FIELDS, withChange, withoutDay, type JobChange } from './job-lines';
import {
  afterJobChange, afterLastDay, beforeJoining, changeHasStarted, dayTooEarly, dayTooLate, managerLoopByLastDay, managerNotHere, noChangeThen, noEmployee, noLastDay,
  noSuchManager, noSuchShop, ownManager, reasonMissing, under14, workedAfter, workedBefore,
} from './job-refusals';
import { caughtUp, enteredBy, settled, upToDate, withLastDay, type By, type JobState } from './job-state';
import { assertNoNewCircle, loadState, lockManagers, lockPerson, PERSON, saveState, type Who } from './job-store';
import { jobView } from './job-view';
import { settleLogin } from './leaver-login';
import { isUnder14 } from './under-14';
import { workedFirstBefore, workedLastAfter } from './worked-days';

type Tx = Prisma.TransactionClient;
type Step = { tx: Tx; user: RequestUser; who: Who; state: JobState; by: By; today: Date; timeZone: string };
type Done = { state: JobState; history: { action: JobAction; changes: HrChange[]; reason?: string }[]; reason?: string };

/** Fields of the employee form that belong to the job, too. */
const ON_THE_FORM = [...RECORD_FIELDS, 'joiningDate', 'exitDate', 'status', 'isActive'];

const lastOpenDay = (today: Date) => new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), today.getUTCDate()));

const firstDayIn = async (tx: Prisma.TransactionClient, user: RequestUser, today: Date): Promise<Date> => (await loadOpenDays(tx, requireCompanyId(user), today)).open;

function assertNotTooLate(field: string, day: Date, today: Date) {
  const last = lastOpenDay(today);
  if (day > last) throw dayTooLate(field, dayAfter(last));
}

/** `first`: the first day that can still change here. */
function assertOpen(field: string, day: Date, today: Date, first: Date) {
  if (day < first) throw dayTooEarly(field, first);
  assertNotTooLate(field, day, today);
}

/** Somebody's job from which day on, their joining day and their last day. */
@Injectable()
export class HrJobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async of(user: RequestUser, employeeId: string): Promise<JobDto> {
    const companyId = requireCompanyId(user);
    const [rules, person, timeZone] = await Promise.all([
      this.hrOffice.rulesFor(user), this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: PERSON }), companyTimeZone(this.prisma, companyId),
    ]);
    if (!person) throw noEmployee();
    const now = new Date();
    // As it will be stored within the hour, so nobody sees yesterday's job after midnight.
    const state = upToDate(await loadState(this.prisma, person), businessDate(now, timeZone), now);
    return jobView(this.prisma, state, { now, timeZone }, rules.mayChangePeople && !rules.isOwn(person) && !user.apiKeyId && !user.supportSessionId);
  }

  change(user: RequestUser, employeeId: string, { from, reason, version, managerId, ...rest }: ChangeJobDto): Promise<JobDto> {
    const day = parseDay(from);
    const sent: JobChange = { ...rest, ...(managerId !== undefined && { reportsToId: managerId }) };
    return this.write(user, employeeId, version, async (step) => {
      const { state, by, today } = step;
      const { person: { name, joiningDate, exitDate }, lines } = state;
      assertOpen('from', day, today, await firstDayIn(step.tx, user, today));
      if (joiningDate && day < joiningDate) throw beforeJoining('from', name, joiningDate, today);
      if (exitDate && day > exitDate) throw afterLastDay('from', exitDate);
      const change = newIn(lines, day, sent);
      if (!Object.keys(change).length) return null;
      // The copies of a closed month say in which shop somebody was. Once it is paid they stay, and what is true is entered all the same.
      if (change.shopId !== undefined) await assertMonthsOpen(step.tx, requireCompanyId(user), [employeeId], [{ from: day, to: null }], { isPaidFine: true });
      await this.assertGoodChange(step, day, change);
      const next = withChange(lines, day, change, enteredBy(by, reason));
      if (change.reportsToId) await assertNoNewCircle(step.tx, state.person, lines, next, day);
      return { state: { ...state, lines: next }, history: [{ action: 'JOB_CHANGED', changes: entered(lines, next, day), reason }] };
    }, managerId !== undefined);
  }

  takeBack(user: RequestUser, employeeId: string, { from, version }: TakeBackJobChangeDto): Promise<JobDto> {
    const day = parseDay(from);
    return this.write(user, employeeId, version, async ({ tx, state, today }) => {
      if (day <= today) throw changeHasStarted();
      const { person, lines } = state;
      if (!changeDays(lines).some((first) => isSame(first, day))) throw noChangeThen();
      const next = withoutDay(lines, day);
      await assertNoNewCircle(tx, person, lines, next, day);
      return { state: { ...state, lines: next }, history: [{ action: 'JOB_CHANGE_TAKEN_BACK', changes: takenBack(lines, next, day) }] };
    }, true);
  }

  async changeJoiningDay(user: RequestUser, employeeId: string, { day, reason, version }: ChangeJoiningDayDto): Promise<JobDto> {
    const joins = parseDay(day);
    const job = await this.write(user, employeeId, version, async ({ tx, who, state, today, timeZone }) => {
      const { person, lines } = state;
      if (isSame(joins, person.joiningDate)) return null;
      assertNotTooLate('day', joins, today);
      if (person.exitDate && joins > person.exitDate) throw afterLastDay('day', person.exitDate);
      if (isUnder14(person.dateOfBirth, joins)) throw under14('day');
      const { joiningDate: old } = person;
      const changedBetween = old && changeDays(lines).find((first) => first > old && first < joins);
      if (changedBetween) throw afterJobChange(changedBetween);
      const worked = await workedFirstBefore(tx, who, joins, timeZone);
      if (worked) throw workedBefore('day', person.name, worked);
      return {
        state: { ...state, person: { ...person, joiningDate: joins }, lines: moved(lines, old, joins, today) },
        history: [{ action: 'JOB_CHANGED', changes: changedFields(person, { joiningDate: joins }, ['joiningDate']), reason }],
      };
    });
    await giveCreditsSoon(this.prisma, requireCompanyId(user), [employeeId]);
    return job;
  }

  setLastDay(user: RequestUser, employeeId: string, { day, kind, reason: sent, version }: SetLastDayDto): Promise<JobDto> {
    const last = parseDay(day);
    const reason = sent ?? null;
    return this.write(user, employeeId, version, async ({ tx, who, state, by, today, timeZone }) => {
      const { person, lines, lastDay: old } = state;
      // The one that is saved already may always be confirmed, however old it is.
      if (!isSame(last, old?.day)) {
        assertOpen('day', last, today, await firstDayIn(tx, user, today));
        if (person.joiningDate && last < person.joiningDate) throw beforeJoining('day', person.name, person.joiningDate, today);
        const worked = await workedLastAfter(tx, who, last, today, timeZone);
        if (worked) throw workedAfter('day', person.name, worked);
      }
      const isOther = !isSame(last, old?.day) || kind !== old?.kind;
      if (!reason && (kind === 'OTHER' || kind === 'DISMISSED' || (old && isOther))) throw reasonMissing(old && isOther ? 'Write why it changes.' : 'Write what happened.');
      const next = withLastDay(state, { day: last, kind, reason, enteredById: by.id, enteredAt: by.now }, today);
      const { status, isActive } = next.person;
      if (!isOther && reason === old.reason && status === person.status && isActive === person.isActive) return null;
      await assertNoNewCircle(tx, person, lines, next.lines, dayAfter(last), managerLoopByLastDay('day'));
      const changes = [
        ...changedFields<{ exitDate: Date | null; leavingKind: string }>({ exitDate: person.exitDate, leavingKind: old?.kind }, { exitDate: last, leavingKind: kind }, ['exitDate', 'leavingKind']),
        ...changedFields(person, next.person, ['status', 'isActive']),
      ];
      return {
        state: next, reason: reason ?? undefined,
        history: [{ action: 'LAST_DAY_SET', changes, reason: reason ?? undefined }, ...dropped(lines, next).map((gone) => ({ action: 'JOB_CHANGE_TAKEN_BACK' as const, changes: gone }))],
      };
    }, true);
  }

  takeBackLastDay(user: RequestUser, employeeId: string, { reason, version }: TakeBackLastDayDto): Promise<JobDto> {
    return this.write(user, employeeId, version, async ({ state, today }) => {
      const { person, lastDay: old } = state;
      // Somebody on notice or exited without a day, as the old form saves them, goes on working here too.
      if (!old && person.status === 'ACTIVE' && person.isActive) throw noLastDay();
      const next = withLastDay(state, null, today);
      const changes = [
        ...changedFields<{ exitDate: Date | null; leavingKind: string }>({ exitDate: person.exitDate, leavingKind: old?.kind }, {}, ['exitDate', 'leavingKind']),
        ...changedFields(person, next.person, ['status', 'isActive']),
      ];
      return { state: next, reason, history: [{ action: 'LAST_DAY_TAKEN_BACK', changes, reason }] };
    });
  }

  /** `work` answers null when nothing changes: then nothing is written, and the version stays. */
  private async write(user: RequestUser, employeeId: string, version: number | undefined, work: (step: Step) => Promise<Done | null>, touchesManagers = false): Promise<JobDto> {
    const companyId = requireCompanyId(user);
    const who = { companyId, employeeId };
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    const done = await this.prisma.$transaction(async (tx) => {
      if (touchesManagers) await lockManagers(tx, companyId);
      const person = await lockPerson(tx, who);
      if (!person) throw noEmployee();
      rules.assertNotOwn(person, { withJob: true });
      if (typeof version === 'number' && version !== person.jobVersion) await assertUnchanged(tx, version, { version: person.jobVersion, ...(await this.lastChange(tx, who)) });
      const [now, timeZone] = [new Date(), await companyTimeZone(tx, companyId)];
      const today = businessDate(now, timeZone);
      const by = { id: user.id, now };
      const stored = await loadState(tx, person);
      const start = upToDate(stored, today, now);
      const changed = await work({ tx, user, who, state: start, by, today, timeZone });
      if (!changed) return null;
      const next = settled({ ...changed.state, person: { ...changed.state.person, jobVersion: person.jobVersion + 1 } }, today);
      if (!isSame(next.person.exitDate, person.exitDate)) await assertLastDayFree(tx, user, { ...person, companyId });
      // Nobody who works here has a department from the archive.
      if (!workingPeriod(person, today, null) && workingPeriod(next.person, today, null)) await assertDepartmentOpen(tx, companyId, next.person.departmentId, 'Their department is in the archive. Take it out of the archive first.');
      await saveState(tx, stored, next, by, changed.reason);
      // What a last day has cut that an older server saved.
      for (const changes of dropped(caughtUp(stored, today, now).lines, start)) await recordHrChange(tx, user, { action: 'JOB_CHANGE_TAKEN_BACK', employeeId, changes });
      for (const entry of changed.history) await recordHrChange(tx, user, { ...entry, employeeId });
      await settleLogin(tx, this.prisma, next, { now, timeZone }, user);
      return changed;
    }, BEHIND_AN_IMPORT);
    if (done) {
      // Which fields, never the values: those are in the HR history only.
      const fields = [...new Set(done.history.flatMap(({ changes }) => changes.map(({ field }) => field)))];
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EMPLOYEE_JOB', entityId: employeeId, newValues: { changedFields: fields } });
    }
    return this.of(user, employeeId);
  }

  /** Who changed the job last, and when. The record of a person does not say it for the job alone. */
  private async lastChange(tx: Tx, { companyId, employeeId }: Who) {
    const last = await tx.hrHistory.findFirst({
      where: { companyId, employeeId, OR: [{ action: { in: [...JOB_ACTIONS] } }, { action: 'EMPLOYEE_CHANGED', OR: ON_THE_FORM.map((field) => ({ changes: { array_contains: [{ field }] } })) }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { actorId: true, createdAt: true },
    });
    return { changedById: last?.actorId ?? null, changedAt: last?.createdAt ?? new Date() };
  }

  /** Only what is new is checked: a shop that was closed since stays on the job. */
  private async assertGoodChange({ tx, user, who: { companyId, employeeId } }: Step, day: Date, { shopId, departmentId, reportsToId }: JobChange): Promise<void> {
    if (shopId) {
      if (!(await tx.shop.findFirst({ where: { id: shopId, companyId, isActive: true }, select: { id: true } }))) throw noSuchShop();
      // A role that is kept to some shops puts nobody into another one. HR has all of them on these pages.
      if (isShopScopedRole(user.role)) assertShopScope(user, shopId);
    }
    await assertDepartmentOpen(tx, companyId, departmentId);
    if (!reportsToId) return;
    if (reportsToId === employeeId) throw ownManager();
    const manager = await tx.employee.findFirst({ where: { id: reportsToId, companyId }, select: { name: true, joiningDate: true, exitDate: true, status: true, isActive: true } });
    if (!manager) throw noSuchManager();
    if (!workingPeriod(manager, day, day)) throw managerNotHere(manager.name, day);
  }
}
