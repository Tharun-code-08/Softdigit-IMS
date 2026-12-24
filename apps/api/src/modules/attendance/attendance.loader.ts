import type { Prisma } from '@prisma/client';
import { startOfDayIn } from '../../common/utils/business-date';
import { rulesOf } from '../hr-setup/hr-shops.service';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { Basis, Correction } from './corrections';
import type { AttendanceFacts } from './day-result';
import type { Arrival, PunchFacts, ShopPlace } from './punch';
import type { AttendanceShop, WorkDayFacts } from './punch-days';

/** Each function here takes a fixed number of queries, however many people and days. Nobody of another company is in an answer. */
export type AttendanceDb = Parameters<typeof loadRoster>[0] & Pick<Prisma.TransactionClient, 'shop' | 'hrPersonCheckInRule' | 'hrPunch' | 'hrConfirmedEnd' | 'hrDayCorrection'>;
type Who = { companyId: string; employeeId: string };

/** With where the shop is and how strict it is. */
type HrShop = AttendanceShop & ShopPlace & NonNullable<Arrival['home']>;
export type PersonFacts = Omit<WorkDayFacts, 'shops'> & { shops: HrShop[] };
type Way = Pick<WorkDayFacts, 'rules' | 'dateOfBirth'>;
/** What came from the phone and what HR did about it. */
export type Came = Omit<AttendanceFacts, 'days'>;

/** Everything workDays needs for these people and a range of days. */
export async function loadPeople(db: AttendanceDb, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Map<string, PersonFacts>> {
  const [{ people, holidays }, ways, shopRows] = await Promise.all([
    loadRoster(db, companyId, employeeIds, from, to),
    loadWays(db, companyId, employeeIds),
    // Closed ones too: a day of last month still belongs to its shop.
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, hrRules: true } }),
  ]);
  const used = new Set([...people.values()].flatMap(({ usual, days }) => [...usual, ...days]).flatMap(({ shift }) => shift?.id ?? []));
  const shifts = await db.shift.findMany({
    where: { companyId, id: { in: [...used] } },
    select: { id: true, versions: { select: { validFrom: true, starts: true, ends: true, restFrom: true, restTo: true, graceMinutes: true } } },
  });
  const shops = shopRows.map(({ id, shopName, hrRules }) => ({ ...rulesOf(hrRules), id, name: shopName, attendanceFrom: hrRules?.attendanceFrom ?? null }));
  return new Map([...people].map(([id, person]) => [id, { person, holidays, shifts, shops, ...(ways.get(id) ?? { rules: [], dateOfBirth: null }) }]));
}

/** The same for one person; null when the company has no such employee. */
export const loadPerson = async (db: AttendanceDb, { companyId, employeeId }: Who, from: Date, to: Date): Promise<PersonFacts | null> =>
  (await loadPeople(db, companyId, [employeeId], from, to)).get(employeeId) ?? null;

async function loadWays(db: Pick<AttendanceDb, 'employee' | 'hrPersonCheckInRule'>, companyId: string, employeeIds: string[]): Promise<Map<string, Way>> {
  const [employees, rules] = await Promise.all([
    db.employee.findMany({ where: { id: { in: employeeIds }, companyId }, select: { id: true, dateOfBirth: true } }),
    db.hrPersonCheckInRule.findMany({
      where: { companyId, employeeId: { in: employeeIds } },
      select: { employeeId: true, validFrom: true, way: true, outside: true, shops: { select: { shopId: true } } },
    }),
  ]);
  const rulesBy = groupBy(rules, (rule) => rule.employeeId);
  return new Map(employees.map(({ id, dateOfBirth }) => [id, {
    dateOfBirth,
    rules: (rulesBy.get(id) ?? []).map(({ validFrom, way, outside, shops }) => ({ validFrom, way, outside, shopIds: shops.map(({ shopId }) => shopId) })),
  }]));
}

/** What decides how a person checks in: the lines of their rule, and their age. */
export const loadWay = async (db: Pick<AttendanceDb, 'employee' | 'hrPersonCheckInRule'>, { companyId, employeeId }: Who): Promise<Way> =>
  (await loadWays(db, companyId, [employeeId])).get(employeeId) ?? { rules: [], dateOfBirth: null };

/** The check-ins tapped on these days, also those that do not count, the ends of days that HR confirmed, and what HR corrected. */
export async function loadAllPunches(db: AttendanceDb, companyId: string, employeeIds: string[], from: Date, to: Date, timeZone: string): Promise<Map<string, Came>> {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const onDays = { ...theirs, date: { gte: from, lte: to } };
  const [punches, confirmed, corrections] = await Promise.all([
    db.hrPunch.findMany({
      where: { ...theirs, time: { gte: startOfDayIn(formatDay(from), timeZone), lt: startOfDayIn(formatDay(dayAfter(to)), timeZone) } },
      select: PUNCH,
    }),
    db.hrConfirmedEnd.findMany({ where: onDays, select: { employeeId: true, date: true, time: true, confirmedAt: true } }),
    db.hrDayCorrection.findMany({ where: onDays, include: { correctedBy: { select: { name: true } } } }),
  ]);
  const [punchesOf, confirmedOf, correctionsOf] = [groupBy(punches, (row) => row.employeeId), groupBy(confirmed, (row) => row.employeeId), groupBy(corrections, (row) => row.employeeId)];
  return new Map(employeeIds.map((id) => [id, {
    punches: (punchesOf.get(id) ?? []).map(punchFacts),
    confirmed: new Map((confirmedOf.get(id) ?? []).map(({ date, time, confirmedAt }) => [formatDay(date), { time, at: confirmedAt }])),
    corrections: new Map([...groupBy(correctionsOf.get(id) ?? [], ({ date }) => formatDay(date))].map(([date, rows]) => [date, rows.map(correctionFacts)])),
  }]));
}

/** The same for one person. */
export const loadPunches = async (db: AttendanceDb, { companyId, employeeId }: Who, from: Date, to: Date, timeZone: string): Promise<Came> =>
  (await loadAllPunches(db, companyId, [employeeId], from, to, timeZone)).get(employeeId)!;

const PUNCH = {
  id: true, employeeId: true, kind: true, time: true, receivedAt: true, refused: true, marks: true, phoneApprovedAt: true, photo: true, place: true, distance: true,
  shop: { select: { id: true, shopName: true } },
  // The last word of HR first.
  decisions: { orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], select: { verdict: true, decidedAt: true, reason: true, decidedBy: { select: { name: true } } } },
} satisfies Prisma.HrPunchSelect;

function punchFacts({ shop, phoneApprovedAt, employeeId: _employeeId, decisions: [decision, ...earlier], ...punch }: Prisma.HrPunchGetPayload<{ select: typeof PUNCH }>): PunchFacts {
  return {
    ...punch,
    shop: shop && { id: shop.id, name: shop.shopName },
    phoneApproved: phoneApprovedAt !== null,
    decision: decision ? { state: decision.verdict, at: decision.decidedAt, reason: decision.reason, by: decision.decidedBy?.name ?? null } : null,
    earlier: earlier.map(({ verdict, decidedAt }) => ({ state: verdict, at: decidedAt })),
  };
}

/** The table makes sure that each kind has its own content. */
function correctionFacts({ id, kind, checkIn, checkOut, first, second, reason, basis, correctedAt, correctedBy, undoneAt }: Prisma.HrDayCorrectionGetPayload<{ include: { correctedBy: { select: { name: true } } } }>): Correction {
  const line = { id, reason, by: correctedBy?.name ?? null, at: correctedAt, undoneAt, basis: basis as Basis };
  return kind === 'TIMES' ? { ...line, kind, checkIn, checkOut } : { ...line, kind, first: first!, second: second! };
}
