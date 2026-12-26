import type { Prisma } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import type { Source } from './decided';

/** What HR confirmed of the extra time and entered for work on holidays, for the list of what was decided. */
const NOTHING = { comment: null, request: null, leave: null, permission: null, punch: null, times: null, result: null, phoneName: null, extra: null, holidayWork: null };
const WITH_NAME = { select: { name: true } } satisfies Prisma.UserDefaultArgs;

export const EXTRA_SOURCES: Source[] = [
  {
    kind: 'EXTRA_TIME',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrExtraTime.findMany({
        where: { companyId, employeeId: who, OR: [{ confirmedAt: at }, ...(sameMoment ? [{ confirmedAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }], take, include: { confirmedBy: WITH_NAME },
      });
      return rows.map(({ id, employeeId, date, confirmedAt, confirmedBy, reason, part, found, confirmed }) => ({
        ...NOTHING, id, employeeId, kind: 'EXTRA_TIME', date: formatDay(date), at: confirmedAt.toISOString(), by: confirmedBy?.name ?? null,
        decision: 'CONFIRMED', comment: reason, extra: { part, found, minutes: confirmed },
      }));
    },
  },
  {
    // One that was taken back is no decision any more.
    kind: 'HOLIDAY_WORK',
    load: async (prisma, { companyId, who, at, sameMoment, take }) => {
      const rows = await prisma.hrHolidayWork.findMany({
        where: { companyId, employeeId: who, takenBackAt: null, OR: [{ enteredAt: at }, ...(sameMoment ? [{ enteredAt: sameMoment.at, id: { lt: sameMoment.id } }] : [])] },
        orderBy: [{ enteredAt: 'desc' }, { id: 'desc' }], take, include: { enteredBy: WITH_NAME },
      });
      return rows.map(({ id, employeeId, date, enteredAt, enteredBy, choice, otherDay, madeBy }) => ({
        ...NOTHING, id, employeeId, kind: 'HOLIDAY_WORK', date: formatDay(date), at: enteredAt.toISOString(), by: enteredBy?.name ?? null,
        decision: choice, holidayWork: { otherDay: otherDay && formatDay(otherDay), madeBy },
      }));
    },
  },
];
