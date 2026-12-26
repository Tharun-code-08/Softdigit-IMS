import type { HrDayCorrection, Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import type { PrismaService } from '../../prisma/prisma.service';
import type { HrChange } from '../employees/hr-history';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { daysOfLeave } from '../hr-leave/request-counts';
import { clockTimesOf } from '../hr-permission/permission.loader';
import { leaveFactsOf } from '../hr-leave/leave.loader';
import type { DecidedDto } from './approvals.dto';
import type { PersonDto } from './attendance.dto';
import { loadPeople } from './attendance.loader';
import { askedOf, WITH_ANSWER } from './correction-requests';
import { isKept } from './corrections';
import type { Clock } from './day-changes';
import { EXTRA_SOURCES } from './extra-decided';
import type { AskedCorrectionDto } from './my-corrections.dto';
import { listPeople, personOf } from './people';
import { addDays, loadDays } from './person-days';
import type { ApprovalKind } from './waiting';

/** What HR decided, read from where each decision is kept: there is no list of its own for it. */

const SHOWN_DAYS = 30;

type Asked = Clock & { companyId: string; todayDate: Date; /** The company has extra time and work on holidays. */ extra: boolean };
type Page = { kind?: ApprovalKind; /** Only these people. */ employeeIds?: string[]; cursor?: string; take: number; isLeaveOn: boolean; isPermissionOn: boolean };
type Decided = Omit<DecidedDto, keyof PersonDto> & { employeeId: string; punchId?: string };
/** Where the last page ended. `day` only where a person and a day together are the id. */
type After = { at: Date; kind: string; id: string; day?: string };

const NOTHING = { comment: null, request: null, leave: null, permission: null, punch: null, times: null, result: null, phoneName: null, extra: null, holidayWork: null };

/** Newest first. Each source gives a full page, so the newest ones of all are among them. */
export async function loadDecided(prisma: PrismaService, asked: Asked, { kind, employeeIds, cursor, take, isLeaveOn, isPermissionOn }: Page): Promise<DecidedDto[]> {
  const after = cursor === undefined ? null : cursorIn(cursor);
  const sources = asked.extra ? [...SOURCES, ...EXTRA_SOURCES] : SOURCES;
  const found = await Promise.all(sources.filter((source) => (kind === undefined || source.kind === kind) && (isLeaveOn || source.kind !== 'LEAVE') && (isPermissionOn || source.kind !== 'PERMISSION')).map(async ({ kind: ofSource, load }) => {
    // Of the same moment, the kinds follow each other by name.
    const at = { gte: addDays(asked.now, -SHOWN_DAYS), ...(!after ? {} : ofSource < after.kind ? { lte: after.at } : { lt: after.at }) };
    const sameMoment = after?.kind === ofSource ? after : null;
    return load(prisma, { companyId: asked.companyId, who: employeeIds && { in: employeeIds }, at, sameMoment, take });
  }));
  const lines = found.flat().map((line) => ({ line, key: decidedKey(line) })).sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, take).map(({ line }) => line);
  if (!lines.length) return [];
  return withPeople(prisma, asked, await withDays(prisma, asked, lines));
}

const decidedKey = ({ at, kind, id }: Pick<Decided, 'at' | 'kind' | 'id'>) => `${at}|${kind}|${id}`;

function cursorIn(cursor: string): After {
  const [at, kind, key] = cursor.split('|');
  const [id, day] = key.split(':');
  return { at: new Date(at), kind, id, day };
}

type Search = {
  companyId: string;
  who?: { in: string[] };
  at: { gte: Date; lt?: Date; lte?: Date };
  /** The rest of the moment at which the last page ended: what comes after this id. */
  sameMoment: After | null;
  take: number;
};
export type Source = { kind: ApprovalKind; load: (prisma: PrismaService, search: Search) => Promise<Decided[]> };

const SOURCES: Source[] = [
  {
    // A yes whose correction was undone is no decision any more.
    kind: 'CORRECTION',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrCorrectionRequest.findMany({
        where: {
          companyId, employeeId: who, status: { in: ['APPROVED', 'REJECTED'] }, NOT: { correction: { undoneAt: { not: null } } },
          OR: [{ decidedAt: at }, ...(sameMoment ? [{ decidedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])],
        },
        orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take, include: WITH_ANSWER,
      });
      return rows.map((row) => ({
        ...NOTHING, id: row.id, employeeId: row.employeeId, kind: 'CORRECTION', date: formatDay(row.date), at: row.decidedAt!.toISOString(), by: row.decidedBy?.name ?? null,
        decision: row.status === 'APPROVED' ? 'APPROVED' : 'REJECTED', comment: row.comment, request: askedOf(row),
      }));
    },
  },
  {
    // Without leave that HR recorded, which nobody had to decide about, and without what was cancelled since.
    kind: 'LEAVE',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrRequest.findMany({
        where: { companyId, kind: 'LEAVE', path: { not: null }, employeeId: who, status: { in: ['APPROVED', 'REJECTED'] }, OR: [{ decidedAt: at }, ...(sameMoment ? [{ decidedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take,
        include: { decidedBy: { select: { name: true } }, leave: { include: { type: { select: { id: true, name: true, shortName: true } } } }, steps: { where: { kind: { in: ['APPROVED', 'REJECTED'] }, waitsAs: null }, select: { comment: true } } },
      });
      if (!rows.length) return [];
      const { days } = await daysOfLeave(prisma, companyId, () => leaveFactsOf(prisma, companyId), rows);
      return rows.map(({ id, employeeId, status, decidedAt, decidedBy, leave, reason, steps }) => {
        const { type, firstDay, lastDay, part } = leave!;
        return {
          ...NOTHING, id, employeeId, kind: 'LEAVE', date: formatDay(firstDay), at: decidedAt!.toISOString(), by: decidedBy?.name ?? null, decision: status === 'APPROVED' ? 'APPROVED' : 'REJECTED', comment: steps[0]?.comment ?? null,
          leave: { type, from: formatDay(firstDay), to: formatDay(lastDay), part, days: days.get(id)!.days, unpaidDays: days.get(id)!.unpaidDays, reason },
        };
      });
    },
  },
  {
    // The same of permission.
    kind: 'PERMISSION',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrRequest.findMany({
        where: { companyId, kind: 'PERMISSION', path: { not: null }, employeeId: who, status: { in: ['APPROVED', 'REJECTED'] }, OR: [{ decidedAt: at }, ...(sameMoment ? [{ decidedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take,
        include: { decidedBy: { select: { name: true } }, permission: true, steps: { where: { kind: { in: ['APPROVED', 'REJECTED'] }, waitsAs: null }, select: { comment: true } } },
      });
      return rows.map(({ id, employeeId, status, decidedAt, decidedBy, permission, reason, steps }) => {
        const { paidMinutes, unpaidMinutes } = permission!;
        const date = formatDay(permission!.date);
        return {
          ...NOTHING, id, employeeId, kind: 'PERMISSION', date, at: decidedAt!.toISOString(), by: decidedBy?.name ?? null, decision: status === 'APPROVED' ? 'APPROVED' : 'REJECTED', comment: steps[0]?.comment ?? null,
          permission: { date, ...clockTimesOf(permission!), minutes: paidMinutes + unpaidMinutes, unpaidMinutes, reason },
        };
      });
    },
  },
  {
    kind: 'CHECK_IN',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrPunchDecision.findMany({
        where: { companyId, punch: { employeeId: who }, OR: [{ decidedAt: at }, ...(sameMoment ? [{ decidedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take, include: { decidedBy: { select: { name: true } }, punch: { select: { employeeId: true, kind: true, time: true } } },
      });
      return rows.map(({ id, punchId, punch: { employeeId, kind, time }, decidedAt, decidedBy, verdict, reason }) => ({
        ...NOTHING, id, employeeId, kind: 'CHECK_IN', date: null, punchId, at: decidedAt.toISOString(), by: decidedBy?.name ?? null,
        decision: verdict, comment: reason, punch: { kind, time: time.toISOString() },
      }));
    },
  },
  {
    kind: 'CHECK_OUT',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rest: Prisma.HrConfirmedEndWhereInput[] = sameMoment?.day
        ? [{ confirmedAt: sameMoment.at, employeeId: { lt: sameMoment.id } }, { confirmedAt: sameMoment.at, employeeId: { equals: sameMoment.id }, date: { lt: parseDay(sameMoment.day) } }] : [];
      const rows = await prisma.hrConfirmedEnd.findMany({
        where: { AND: [{ companyId, employeeId: who }, { OR: [{ confirmedAt: at }, ...rest] }] },
        orderBy: [{ confirmedAt: 'desc' }, { employeeId: 'desc' }, { date: 'desc' }], take, include: { confirmedBy: { select: { name: true } } },
      });
      return rows.map((row) => {
        const date = formatDay(row.date);
        return {
          ...NOTHING, id: `${row.employeeId}:${date}`, employeeId: row.employeeId, kind: 'CHECK_OUT', date, at: row.confirmedAt.toISOString(), by: row.confirmedBy?.name ?? null,
          decision: 'CONFIRMED', times: { checkIn: null, checkOut: row.time.toISOString() },
        };
      });
    },
  },
  {
    // The one that a request led to stands with the request.
    kind: 'DAY',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrDayCorrection.findMany({
        where: { companyId, employeeId: who, undoneAt: null, request: null, OR: [{ correctedAt: at }, ...(sameMoment ? [{ correctedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ correctedAt: 'desc' }, { id: 'desc' }], take, include: { correctedBy: { select: { name: true } } },
      });
      const requestOf = await requestsKept(prisma, companyId, rows);
      return rows.map((row) => {
        const request = requestOf.get(row.id) ?? null;
        return {
          ...NOTHING, id: row.id, employeeId: row.employeeId, kind: 'DAY', date: formatDay(row.date), at: row.correctedAt.toISOString(), by: row.correctedBy?.name ?? null,
          decision: 'CORRECTED', comment: request ? null : row.reason, request,
          ...(row.kind === 'TIMES'
            ? { times: { checkIn: row.checkIn?.toISOString() ?? null, checkOut: row.checkOut?.toISOString() ?? null } }
            : { result: { first: row.first, second: row.second } }),
        };
      });
    },
  },
  {
    // Days left as they are. The page is cut by time, kind and id, so two sources can have the same kind.
    kind: 'DAY',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrDayKept.findMany({
        where: { companyId, employeeId: who, OR: [{ keptAt: at }, ...(sameMoment ? [{ keptAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ keptAt: 'desc' }, { id: 'desc' }], take, include: { keptBy: { select: { name: true } } },
      });
      return rows.map((row) => ({
        ...NOTHING, id: row.id, employeeId: row.employeeId, kind: 'DAY', date: formatDay(row.date), at: row.keptAt.toISOString(), by: row.keptBy?.name ?? null,
        decision: 'KEPT', comment: row.reason,
      }));
    },
  },
  {
    // From the history: the phone itself keeps only its last state, and forgets who approved it once another one is in use.
    kind: 'NEW_PHONE',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrHistory.findMany({
        where: {
          companyId, employeeId: who ?? { not: null },
          AND: [
            { OR: [{ action: 'PHONE_APPROVED', NOT: named('setting') }, { action: 'PHONE_SIGNED_OUT', ...named('newPhone') }] },
            { OR: [{ createdAt: at }, ...(sameMoment ? [{ createdAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, select: { id: true, employeeId: true, actorId: true, action: true, changes: true, createdAt: true },
      });
      const deciders = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(({ actorId }) => actorId))] } }, select: { id: true, name: true } });
      const nameOf = new Map(deciders.map(({ id, name }) => [id, name]));
      return rows.map((row) => ({
        ...NOTHING, id: row.id, employeeId: row.employeeId!, kind: 'NEW_PHONE', date: null, at: row.createdAt.toISOString(), by: nameOf.get(row.actorId) ?? null,
        decision: row.action === 'PHONE_APPROVED' ? 'APPROVED' : 'SIGNED_OUT', phoneName: (row.changes as HrChange[]).find(({ field }) => field === 'newPhone')?.to ?? null,
      }));
    },
  },
];

/** By the correction: the request that led to the times HR kept. The reason of such a line is what the person wrote, not HR. */
async function requestsKept(prisma: PrismaService, companyId: string, rows: HrDayCorrection[]): Promise<Map<string, AskedCorrectionDto>> {
  const typed = rows.filter(({ kind }) => kind === 'TIMES');
  if (!typed.length) return new Map();
  const requests = await prisma.hrCorrectionRequest.findMany({
    where: { companyId, status: 'APPROVED', correction: { undoneAt: null }, employeeId: { in: typed.map(({ employeeId }) => employeeId) }, date: { in: typed.map(({ date }) => date) } },
    orderBy: { decidedAt: 'desc' }, include: { correction: true },
  });
  const factsOf = ({ correctedAt: at, reason, checkIn, checkOut }: HrDayCorrection) => ({ at, reason, checkIn, checkOut });
  return new Map(typed.flatMap((row) => {
    const origin = requests.find(({ employeeId, date, correction }) =>
      correction && employeeId === row.employeeId && date.getTime() === row.date.getTime() && isKept(factsOf(row), factsOf(correction)));
    return origin ? [[row.id, askedOf(origin)] as const] : [];
  }));
}

/** Lines of the history with a change of this field. */
function named(field: string): Prisma.HrHistoryWhereInput {
  return { changes: { array_contains: [{ field }] } };
}

/** A check-in after midnight can belong to the day before, which only the days themselves know. */
async function withDays(prisma: PrismaService, asked: Asked, lines: Decided[]): Promise<Decided[]> {
  const checkIns = lines.flatMap(({ employeeId, punch }) => (punch ? [{ employeeId, day: businessDate(new Date(punch.time), asked.timeZone).getTime() }] : []));
  if (!checkIns.length) return lines;
  const days = checkIns.map(({ day }) => day);
  const [from, to] = [addDays(new Date(Math.min(...days)), -1), addDays(new Date(Math.max(...days)), 1)];
  const daysOf = await loadDays(prisma, { ...asked, employeeIds: [...new Set(checkIns.map(({ employeeId }) => employeeId))], from, to });
  const dateOf = new Map([...daysOf.values()].flatMap((theirs) => theirs.days.flatMap(({ date, punches }) => punches.map(({ id }) => [id, date] as const))));
  return lines.map(({ punchId, ...line }) => (line.punch ? { ...line, date: dateOf.get(punchId!) ?? formatDay(businessDate(new Date(line.punch.time), asked.timeZone)) } : line));
}

/** With the home shop of today, as in the list of what waits. */
async function withPeople(prisma: PrismaService, { companyId, todayDate }: Asked, lines: Decided[]): Promise<DecidedDto[]> {
  const ids = [...new Set(lines.map(({ employeeId }) => employeeId))];
  const [listed, facts] = await Promise.all([listPeople(prisma, companyId, { ids, shopDay: todayDate }), loadPeople(prisma, companyId, ids, todayDate, todayDate)]);
  const people = new Map(listed.flatMap((one) => (facts.has(one.id) ? [[one.id, personOf(one, facts.get(one.id)!, todayDate)] as const] : [])));
  // Somebody deleted between two queries is left out.
  return lines.flatMap((line) => (people.has(line.employeeId) ? [{ ...line, ...people.get(line.employeeId)! }] : []));
}
