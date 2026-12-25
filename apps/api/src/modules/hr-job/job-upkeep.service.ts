import { Injectable, Logger } from '@nestjs/common';
import { HrOffice } from '../../common/auth/hr-office.service';
import { forgetLoginEnds, withLoginToSettle } from '../../common/auth/leaver-logins';
import { TenantContext } from '../../common/tenant/tenant-context';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { changedFields, recordHrChange, type HrChange } from '../employees/hr-history';
import { inWords } from '../hr-setup/refusals';
import { dropped } from './job-history';
import { caughtUp, settled, statusByClock, upToDate, type JobState } from './job-state';
import { isStored, loadState, loadStates, lockPerson, saveState, type Who } from './job-store';
import { loginEnds, settleLogin, standsFor, type Clock } from './leaver-login';

export type KeptUp = { people: number; failed: number };

/**
 * What time alone changes: a job line whose day has come goes into the record. Where the company has the job history, the
 * status follows the last day, and the logins of leavers close. Also takes over what an older server changed without a line.
 */
@Injectable()
export class JobUpkeepService {
  private readonly logger = new Logger(JobUpkeepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** For every company with employees, as that company; called with system access, which finds them. Two servers at once do no harm. */
  async run(now = new Date()): Promise<KeptUp> {
    const total: KeptUp = { people: 0, failed: 0 };
    const attempt = async (what: string, work: () => Promise<unknown>) => {
      try {
        await work();
        return true;
      } catch (error) {
        // One must not keep the others waiting. The next run tries again.
        total.failed += 1;
        this.logger.error(`The job of ${what} was not brought up to date: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    };
    for (const { companyId } of await this.prisma.employee.groupBy({ by: ['companyId'], orderBy: { companyId: 'asc' } })) {
      const ofCompany = async () => {
        const clock = { now, timeZone: await companyTimeZone(this.prisma, companyId) };
        const isOn = await this.hrOffice.hasPeoplePartsIn(companyId);
        for (const employeeId of await this.whoIsDue(companyId, clock, isOn)) {
          if (await attempt(`employee ${employeeId}`, () => this.bringUpToDate({ companyId, employeeId }, clock, isOn))) total.people += 1;
        }
      };
      // Not with runJobAsCompany: it counts the work as a job of the company, and refuses it when the plan has ended or a limit is used up.
      await attempt(`company ${companyId}`, () => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, ofCompany));
    }
    if (total.people || total.failed) this.logger.log(`Jobs of employees: ${total.people} brought up to date; ${total.failed} failed`);
    return total;
  }

  /** Without a lock: whoever is found is read again under one. */
  private async whoIsDue(companyId: string, clock: Clock, isOn: boolean): Promise<Set<string>> {
    const states = (await loadStates(this.prisma, companyId)).map((stored) => ({ stored, next: byClock(stored, clock, isOn) }));
    const due = new Set(states.filter(({ stored, next }) => !isStored(stored, next)).map(({ stored }) => stored.person.id));
    if (!isOn) {
      await forgetLoginEnds(this.prisma, companyId);
      return due;
    }
    const people = states.map(({ next: { person, lastDay } }) => ({ employeeId: person.id, userId: person.userId, ends: loginEnds(person, lastDay, clock) }));
    return new Set([...due, ...(await withLoginToSettle(this.prisma, companyId, people, clock.now))]);
  }

  private bringUpToDate(who: Who, clock: Clock, isOn: boolean): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      const person = await lockPerson(tx, who);
      if (!person) return;
      const stored = await loadState(tx, person);
      const next = byClock(stored, clock, isOn);
      await saveState(tx, stored, next, { id: null, now: clock.now });
      const changes = changedFields(person, next.person, ['status']);
      const gone = dropped(caughtUp(stored, businessDate(clock.now, clock.timeZone), clock.now).lines, next);
      const actorId = changes.length || gone.length ? await standsFor(tx, next) : null;
      if (actorId) {
        const record = (action: 'EMPLOYEE_CHANGED' | 'JOB_CHANGE_TAKEN_BACK', what: HrChange[]) =>
          recordHrChange(tx, { id: actorId, companyId: who.companyId }, { action, employeeId: who.employeeId, changes: what, byTime: true, reason: `By the system: last day ${next.person.status === 'EXITED' ? 'was' : 'is'} ${inWords(next.person.exitDate!)}` });
        if (changes.length) await record('EMPLOYEE_CHANGED', changes);
        for (const change of gone) await record('JOB_CHANGE_TAKEN_BACK', change);
      }
      if (isOn) await settleLogin(tx, this.prisma, next, clock);
    });
  }
}

function byClock(stored: JobState, { now, timeZone }: Clock, isOn: boolean): JobState {
  const today = businessDate(now, timeZone);
  const state = upToDate(stored, today, now);
  return isOn ? settled({ ...state, person: { ...state.person, status: statusByClock(state.person, today) } }, today) : state;
}
