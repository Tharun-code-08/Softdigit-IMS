import type { Prisma } from '@prisma/client';
import { startOfDayIn } from '../../common/utils/business-date';
import { rulesOf } from '../hr-setup/hr-shops.service';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import type { AttendanceFacts } from './day-result';
import type { Arrival, PunchFacts, ShopPlace } from './punch';
import type { AttendanceShop, WorkDayFacts } from './punch-days';

type Db = Parameters<typeof loadRoster>[0] & Pick<Prisma.TransactionClient, 'shop' | 'hrPersonCheckInRule' | 'hrPunch' | 'hrConfirmedEnd'>;
type Who = { companyId: string; employeeId: string };

/** With where the shop is and how strict it is. */
type HrShop = AttendanceShop & ShopPlace & NonNullable<Arrival['home']>;
export type PersonFacts = Omit<WorkDayFacts, 'shops'> & { shops: HrShop[] };

/** Everything workDays needs for one person and a range of days; null when the company has no such employee. */
export async function loadPerson(db: Db, { companyId, employeeId }: Who, from: Date, to: Date): Promise<PersonFacts | null> {
  const [{ people, holidays }, way, shops] = await Promise.all([
    loadRoster(db, companyId, [employeeId], from, to),
    loadWay(db, { companyId, employeeId }),
    // Closed ones too: a day of last month still belongs to its shop.
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, hrRules: true } }),
  ]);
  const person = people.get(employeeId);
  if (!person) return null;
  const used = new Set([...person.usual, ...person.days].flatMap(({ shift }) => shift?.id ?? []));
  const shifts = await db.shift.findMany({
    where: { companyId, id: { in: [...used] } },
    select: { id: true, versions: { select: { validFrom: true, starts: true, ends: true, restFrom: true, restTo: true, graceMinutes: true } } },
  });
  return {
    person, holidays, shifts, ...way,
    shops: shops.map(({ id, shopName, hrRules }) => ({ ...rulesOf(hrRules), id, name: shopName, attendanceFrom: hrRules?.attendanceFrom ?? null })),
  };
}

/** What decides how a person checks in: the lines of their rule, and their age. */
export async function loadWay(db: Pick<Db, 'employee' | 'hrPersonCheckInRule'>, { companyId, employeeId }: Who): Promise<Pick<WorkDayFacts, 'rules' | 'dateOfBirth'>> {
  const [employee, rules] = await Promise.all([
    db.employee.findFirst({ where: { id: employeeId, companyId }, select: { dateOfBirth: true } }),
    db.hrPersonCheckInRule.findMany({ where: { companyId, employeeId }, select: { validFrom: true, way: true, outside: true, shops: { select: { shopId: true } } } }),
  ]);
  return {
    rules: rules.map(({ shops, ...rule }) => ({ ...rule, shopIds: shops.map(({ shopId }) => shopId) })),
    dateOfBirth: employee?.dateOfBirth ?? null,
  };
}

/** The check-ins tapped on these days, also those that do not count, and the ends of days that HR confirmed. */
export async function loadPunches(db: Db, { companyId, employeeId }: Who, from: Date, to: Date, timeZone: string): Promise<Pick<AttendanceFacts, 'punches' | 'confirmed'>> {
  const [punches, confirmed] = await Promise.all([
    db.hrPunch.findMany({
      where: { companyId, employeeId, time: { gte: startOfDayIn(formatDay(from), timeZone), lt: startOfDayIn(formatDay(dayAfter(to)), timeZone) } },
      select: PUNCH,
    }),
    db.hrConfirmedEnd.findMany({ where: { companyId, employeeId, date: { gte: from, lte: to } }, select: { date: true, time: true, confirmedAt: true } }),
  ]);
  return {
    punches: punches.map(punchFacts),
    confirmed: new Map(confirmed.map(({ date, time, confirmedAt }) => [formatDay(date), { time, at: confirmedAt }])),
  };
}

const PUNCH = {
  id: true, kind: true, time: true, receivedAt: true, refused: true, marks: true, phoneApprovedAt: true, photo: true, place: true, distance: true,
  shop: { select: { id: true, shopName: true } },
  // The last word of HR.
  decisions: { orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take: 1, select: { verdict: true, decidedAt: true, reason: true } },
} satisfies Prisma.HrPunchSelect;

function punchFacts({ shop, phoneApprovedAt, decisions: [decision], ...punch }: Prisma.HrPunchGetPayload<{ select: typeof PUNCH }>): PunchFacts {
  return {
    ...punch,
    shop: shop && { id: shop.id, name: shop.shopName },
    phoneApproved: phoneApprovedAt !== null,
    decision: decision ? { state: decision.verdict, at: decision.decidedAt, reason: decision.reason } : null,
  };
}
