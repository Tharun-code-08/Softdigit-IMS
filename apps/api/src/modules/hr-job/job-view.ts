import type { Prisma } from '@prisma/client';
import { hrLoginState, staffLoginSendsUntil } from '../../common/auth/leaver-logins';
import { businessDate } from '../../common/utils/business-date';
import { dayBefore, formatDay } from '../payroll/pay-lines';
import type { JobDto, JobLineDto } from './job.dto';
import { changeDays, factsOn, type JobFacts, type JobField, type Lines } from './job-lines';
import { personDay, type JobState } from './job-state';
import type { Clock } from './leaver-login';

type Db = Pick<Prisma.TransactionClient, 'shop' | 'department' | 'employee' | 'user' | 'companyMembership'>;

/** As the answer calls them. */
const SHOWN = {
  shopId: 'shop', departmentId: 'department', designation: 'designation', reportsToId: 'manager', employmentType: 'employmentType', legalGroup: 'legalGroup', apprentice: 'apprentice',
} as const satisfies Record<JobField, keyof JobLineDto>;

/** The job of one person with names, as the page shows it. */
export async function jobView(db: Db, state: JobState, clock: Clock, canChange: boolean): Promise<JobDto> {
  const { person, lines, lastDay } = state;
  const { id: employeeId, companyId, userId } = person;
  const today = businessDate(clock.now, clock.timeZone);
  const [names, leads, sendsUntil, hrLogin] = await Promise.all([
    namesOf(db, companyId, state),
    db.employee.findMany({ where: { companyId, reportsToId: employeeId, isActive: true, status: { not: 'EXITED' } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true } }),
    staffLoginSendsUntil(db, { companyId, employeeId, userId }),
    hrLoginState(db, { companyId, employeeId, userId }),
  ]);
  return {
    version: person.jobVersion,
    joiningDay: person.joiningDate && formatDay(person.joiningDate),
    lines: linesOf(lines, personDay(person, today), names),
    lastDay: lastDay && {
      day: formatDay(lastDay.day), kind: lastDay.kind, reason: lastDay.reason, by: names.user(lastDay.enteredById), at: lastDay.enteredAt.toISOString(),
      loginSendsUntil: sendsUntil && formatDay(dayBefore(businessDate(sendsUntil, clock.timeZone))),
      loginClosedAt: lastDay.loginClosedAt?.toISOString() ?? null,
    },
    leads,
    hrLogin,
    canChange,
  };
}

/** The changes of a day, shop and all, are one entry. */
function linesOf(lines: Lines, personsDay: Date, names: Awaited<ReturnType<typeof namesOf>>): JobLineDto[] {
  const days = changeDays(lines);
  const current = days.filter((day) => day <= personsDay).at(-1) ?? null;
  const shown = ({ shopId, departmentId, designation, reportsToId, employmentType, legalGroup, apprentice }: JobFacts) =>
    ({ shop: names.shop(shopId), department: names.department(departmentId), designation, manager: names.manager(reportsToId), employmentType, legalGroup, apprentice });
  const entry = (day: Date): JobLineDto => {
    const [job, shop] = [lines.jobs, lines.shops].map((of) => of.find(({ validFrom }) => validFrom?.getTime() === day.getTime())) as [Lines['jobs'][number]?, Lines['shops'][number]?];
    // Two changes of a day can have been entered one after the other.
    const last = [job, shop].flatMap((line) => line ?? []).sort((a, b) => Number(b.enteredAt) - Number(a.enteredAt))[0];
    return {
      from: formatDay(day), state: day > personsDay ? 'COMING' : day === current ? 'CURRENT' : 'PAST',
      changed: [...(shop ? [SHOWN.shopId] : []), ...(job?.ownFields.map((field) => SHOWN[field]) ?? [])],
      ...shown(factsOn(lines, day)), reason: last.reason, by: names.user(last.enteredById), at: last.enteredAt?.toISOString() ?? null,
    };
  };
  const first: JobLineDto = { from: null, state: current ? 'PAST' : 'CURRENT', changed: [], ...shown({ ...lines.jobs[0], shopId: lines.shops[0].shopId }), reason: null, by: null, at: null };
  return [first, ...days.map(entry)].reverse();
}

async function namesOf(db: Db, companyId: string, { lines: { jobs, shops }, lastDay }: JobState) {
  const within = (ids: (string | null | undefined)[]) => ({ in: [...new Set(ids.filter((id) => typeof id === 'string'))] });
  const [shop, department, manager, user] = await Promise.all([
    db.shop.findMany({ where: { companyId, id: within(shops.map(({ shopId }) => shopId)) }, select: { id: true, shopName: true } }),
    db.department.findMany({ where: { companyId, id: within(jobs.map(({ departmentId }) => departmentId)) }, select: { id: true, name: true } }),
    db.employee.findMany({ where: { companyId, id: within(jobs.map(({ reportsToId }) => reportsToId)) }, select: { id: true, name: true, employeeCode: true } }),
    db.user.findMany({ where: { id: within([...jobs, ...shops, lastDay].map((entry) => entry?.enteredById)) }, select: { id: true, name: true } }),
  ]);
  const finder = <T extends { id: string }>(rows: T[]) => (id: string | null): T | null => rows.find((row) => row.id === id) ?? null;
  return {
    shop: finder(shop.map(({ id, shopName }) => ({ id, name: shopName }))),
    department: finder(department),
    manager: finder(manager),
    user: (id: string | null) => id && (finder(user)(id)?.name ?? 'A former user'),
  };
}
