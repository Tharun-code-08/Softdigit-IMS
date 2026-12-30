import type { HrHalf, Prisma } from '@prisma/client';
import { startOfDayIn } from '../../common/utils/business-date';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { rulesOf } from '../hr-setup/hr-shops.service';
import { loadRoster } from '../hr-setup/roster.loader';
import { toTime } from '../hr-setup/shift-times';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { withRequests, type Basis, type Correction, type Kept } from './corrections';
import type { AttendanceFacts } from './day-result';
import type { Arrival, PunchFacts, ShopPlace } from './punch';
import type { AgreedPermission, AttendanceShop, LeaveHalves, WorkDayFacts } from './punch-days';

/** Each function here takes a fixed number of queries, however many people and days. Nobody of another company is in an answer. */
export type AttendanceDb = Parameters<typeof loadRoster>[0] & Pick<Prisma.TransactionClient, '$queryRaw' | 'shop' | 'hrCompanyRule' | 'hrPersonCheckInRule' | 'hrPunchDecision' | 'hrConfirmedEnd' | 'hrDayCorrection' | 'hrDayKept'>;
type Who = { companyId: string; employeeId: string };

/** With where the shop is and how strict it is. */
type HrShop = AttendanceShop & ShopPlace & NonNullable<Arrival['home']>;
export type PersonFacts = Omit<WorkDayFacts, 'shops'> & { shops: HrShop[] };
type Way = Pick<WorkDayFacts, 'rules' | 'dateOfBirth'>;
/** What came from the phone and what HR did about it. */
export type Came = Omit<AttendanceFacts, 'days'>;

/** Everything workDays needs for these people and a range of days. */
export async function loadPeople(db: AttendanceDb, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Map<string, PersonFacts>> {
  const [{ people, holidays }, ways, settings, shopRows, { leave, permissions }] = await Promise.all([
    loadRoster(db, companyId, employeeIds, from, to),
    loadWays(db, companyId, employeeIds),
    loadCompanyRules(db, companyId),
    // Closed ones too: a day of last month still belongs to its shop.
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, hrRules: true } }),
    loadAgreed(db, companyId, employeeIds, from, to),
  ]);
  const used = new Set([...people.values()].flatMap(({ usual, days }) => [...usual, ...days]).flatMap(({ shift }) => shift?.id ?? []));
  const shifts = await db.shift.findMany({
    where: { companyId, id: { in: [...used] } },
    select: { id: true, versions: { select: { validFrom: true, starts: true, ends: true, restFrom: true, restTo: true, graceMinutes: true } } },
  });
  const shops = shopRows.map(({ id, shopName, hrRules }) => ({ ...rulesOf(hrRules), id, name: shopName, attendanceFrom: hrRules?.attendanceFrom ?? null }));
  return new Map([...people].map(([id, person]) => [id, { person, holidays, shifts, shops, settings, leave: leave.get(id) ?? new Map(), permissions: permissions.get(id), ...(ways.get(id) ?? { rules: [], dateOfBirth: null }) }]));
}

/** The same for one person; null when the company has no such employee. */
export const loadPerson = async (db: AttendanceDb, { companyId, employeeId }: Who, from: Date, to: Date): Promise<PersonFacts | null> =>
  (await loadPeople(db, companyId, [employeeId], from, to)).get(employeeId) ?? null;

type LeaveRow = { half: HrHalf; paid: boolean; typeId: string; name: string; shortName: string; paidMinutes: null; since: null };
type PermissionRow = { half: null; paidMinutes: number; since: Date };
/** `from` and `to` are minutes; of leave only for half a day that was asked for as permission. */
type AgreedRow = { employeeId: string; date: string; requestId: string; from: number | null; to: number | null } & (LeaveRow | PermissionRow);
type ByPersonAndDay<T> = Map<string, Map<string, T>>;

/**
 * What is approved on these days, by the person and the day: the halves that count as leave, and permission. In one query,
 * because every page of attendance needs both. Also of a company that has switched the part off: what is approved goes on.
 */
async function loadAgreed(db: Pick<AttendanceDb, '$queryRaw'>, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<{ leave: ByPersonAndDay<LeaveHalves>; permissions: ByPersonAndDay<AgreedPermission[]> }> {
  const rows = await db.$queryRaw<AgreedRow[]>`
    SELECT d.employee_id AS "employeeId", to_char(d.date, 'YYYY-MM-DD') AS date, d.request_id AS "requestId", l.asked_from AS "from", l.asked_to AS "to",
      d.half::text, d.paid, t.id AS "typeId", t.name, t.short_name AS "shortName", NULL::int AS "paidMinutes", NULL::timestamptz AS since
    FROM hr_leave_days d JOIN hr_leave_types t ON t.id = d.type_id JOIN hr_leave_requests l ON l.request_id = d.request_id
    WHERE d.company_id = ${companyId}::uuid AND d.employee_id = ANY(${employeeIds}::uuid[]) AND d.date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    SELECT r.employee_id, to_char(p.date, 'YYYY-MM-DD'), p.request_id, p.from_minute, p.to_minute, NULL, NULL, NULL, NULL, NULL, p.paid_minutes, GREATEST(r.received_at, r.decided_at, r.changed_at)
    FROM hr_permission_requests p JOIN hr_requests r ON r.id = p.request_id AND r.status = 'APPROVED'
    WHERE p.company_id = ${companyId}::uuid AND r.employee_id = ANY(${employeeIds}::uuid[]) AND p.date BETWEEN ${from}::date AND ${to}::date`;
  const [leave, permissions]: [ByPersonAndDay<LeaveHalves>, ByPersonAndDay<AgreedPermission[]>] = [new Map(), new Map()];
  for (const row of rows) {
    const { employeeId, date, requestId } = row;
    const asked = row.from !== null && row.to !== null ? { from: toTime(row.from), to: toTime(row.to) } : null;
    if (row.half === null) {
      const ofDay = daysOf(permissions, employeeId);
      ofDay.set(date, [...(ofDay.get(date) ?? []), { requestId, ...asked!, paidMinutes: row.paidMinutes, since: row.since }]);
      continue;
    }
    const ofDay = daysOf(leave, employeeId);
    const { half, typeId, name, shortName, paid } = row;
    ofDay.set(date, { ...(ofDay.get(date) ?? { first: null, second: null }), [half === 'FIRST' ? 'first' : 'second']: { requestId, type: { id: typeId, name, shortName }, paid, ...(asked && { asked }) } });
  }
  return { leave, permissions };
}

function daysOf<T>(people: ByPersonAndDay<T>, employeeId: string): Map<string, T> {
  const days = people.get(employeeId) ?? new Map<string, T>();
  people.set(employeeId, days);
  return days;
}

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

/** The check-ins tapped on these days, also those that do not count, the ends of days that HR confirmed, what HR corrected, and the days HR kept. */
export async function loadAllPunches(db: AttendanceDb, companyId: string, employeeIds: string[], from: Date, to: Date, timeZone: string): Promise<Map<string, Came>> {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const onDays = { ...theirs, date: { gte: from, lte: to } };
  const [first, until] = [startOfDayIn(formatDay(from), timeZone), startOfDayIn(formatDay(dayAfter(to)), timeZone)];
  const [punches, decisions, shops, confirmed, corrections, kept] = await Promise.all([
    readPunches(db, companyId, employeeIds, first, until),
    // The last word of HR first.
    db.hrPunchDecision.findMany({
      where: { companyId, punch: { employeeId: theirs.employeeId, time: { gte: first, lt: until } } }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      select: { punchId: true, verdict: true, decidedAt: true, reason: true, decidedBy: { select: { name: true } } },
    }),
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } }),
    db.hrConfirmedEnd.findMany({ where: onDays, select: { employeeId: true, date: true, time: true, confirmedAt: true } }),
    db.hrDayCorrection.findMany({ where: onDays, include: WITH_ORIGIN }),
    db.hrDayKept.findMany({ where: onDays, select: { employeeId: true, date: true, reason: true, basis: true, keptAt: true, keptBy: { select: { name: true } } } }),
  ]);
  const [confirmedOf, correctionsOf, decisionsOf] = [groupBy(confirmed, (row) => row.employeeId), groupBy(corrections, (row) => row.employeeId), groupBy(decisions, (row) => row.punchId)];
  const keptOf = groupBy(kept, (row) => row.employeeId);
  const punchesOf = new Map(punches.map((row) => [row.employeeId, row.punches]));
  const shopOf = new Map(shops.map(({ id, shopName }) => [id, { id, name: shopName }]));
  return new Map(employeeIds.map((id) => [id, {
    punches: (punchesOf.get(id) ?? []).map((punch) => punchFacts(punch, shopOf, decisionsOf)),
    confirmed: new Map((confirmedOf.get(id) ?? []).map(({ date, time, confirmedAt }) => [formatDay(date), { time, at: confirmedAt }])),
    corrections: new Map([...groupBy(correctionsOf.get(id) ?? [], ({ date }) => formatDay(date))].map(([date, rows]) => [date, withRequests(rows.map(correctionFacts))])),
    kept: new Map([...groupBy(keptOf.get(id) ?? [], ({ date }) => formatDay(date))].map(([date, rows]) => [date, rows.map(({ reason, basis, keptAt, keptBy }): Kept => ({ reason, by: keptBy?.name ?? null, at: keptAt, basis: basis as Basis }))])),
  }]));
}

/** The same for one person. */
export const loadPunches = async (db: AttendanceDb, { companyId, employeeId }: Who, from: Date, to: Date, timeZone: string): Promise<Came> =>
  (await loadAllPunches(db, companyId, [employeeId], from, to, timeZone)).get(employeeId)!;

/** In the order of readPunches. Times as milliseconds. */
type PunchRow = [
  id: string, kind: PunchFacts['kind'], time: number, receivedAt: number, refused: boolean, marks: PunchFacts['marks'], phoneApproved: boolean,
  photo: PunchFacts['photo'], place: PunchFacts['place'], distance: number | null, shopId: string | null, faceAt: number | null,
];

/** All check-ins of a person in one piece: the pages about a whole company read tens of thousands, and a row for each takes seconds. */
const readPunches = (db: Pick<AttendanceDb, '$queryRaw'>, companyId: string, employeeIds: string[], from: Date, until: Date) => db.$queryRaw<{ employeeId: string; punches: PunchRow[] }[]>`
  SELECT p.employee_id AS "employeeId", json_agg(json_build_array(
    p.id, p.kind, floor(extract(epoch FROM p.time) * 1000)::bigint, floor(extract(epoch FROM p.received_at) * 1000)::bigint, p.refused, p.marks, p.phone_approved_at IS NOT NULL,
    p.photo, p.place, p.distance, p.shop_id, floor(extract(epoch FROM p.face_at) * 1000)::bigint
  )) AS punches
  FROM hr_punches p
  WHERE p.company_id = ${companyId}::uuid AND p.employee_id = ANY(${employeeIds}::uuid[]) AND p.time >= ${from} AND p.time < ${until}
  GROUP BY p.employee_id`;

type DecisionRow = Prisma.HrPunchDecisionGetPayload<{ select: { verdict: true; decidedAt: true; reason: true; decidedBy: { select: { name: true } } } }>;

function punchFacts([id, kind, time, receivedAt, refused, marks, phoneApproved, photo, place, distance, shopId, faceAt]: PunchRow, shopOf: Map<string, PunchFacts['shop']>, decisionsOf: Map<string, DecisionRow[]>): PunchFacts {
  const decisions = decisionsOf.get(id) ?? [];
  // HR said yes before the photo was compared, and has to look at it again. A no stays: the face only speaks for it.
  const isOver = faceAt !== null && decisions[0]?.verdict === 'ACCEPTED' && decisions[0].decidedAt.getTime() < faceAt;
  const [decision, earlier] = isOver ? [null, decisions] : [decisions[0] ?? null, decisions.slice(1)];
  return {
    id, kind, refused, marks, phoneApproved, photo, place, distance, ...(faceAt !== null && { faceAt: new Date(faceAt) }),
    time: new Date(time),
    receivedAt: new Date(receivedAt),
    shop: (shopId !== null && shopOf.get(shopId)) || null,
    decision: decision ? { state: decision.verdict, at: decision.decidedAt, reason: decision.reason, by: decision.decidedBy?.name ?? null } : null,
    earlier: earlier.map(({ verdict, decidedAt }) => ({ state: verdict, at: decidedAt })),
  };
}

/** Who corrected, and what the person had asked for when a request led to it. */
const WITH_ORIGIN = { correctedBy: { select: { name: true } }, request: { select: { checkIn: true, checkOut: true, comment: true } } } satisfies Prisma.HrDayCorrectionInclude;

/** The table makes sure that each kind has its own content. */
function correctionFacts({ id, kind, checkIn, checkOut, first, second, reason, basis, correctedAt, correctedBy, undoneAt, request }: Prisma.HrDayCorrectionGetPayload<{ include: typeof WITH_ORIGIN }>): Correction {
  const line = { id, reason, by: correctedBy?.name ?? null, at: correctedAt, undoneAt, basis: basis as Basis };
  if (kind !== 'TIMES') return { ...line, kind, first, second };
  return { ...line, kind, checkIn, checkOut, request: request && { ...request, by: line.by, at: line.at, kept: false } };
}
