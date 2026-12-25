import type { Prisma } from '@prisma/client';
import type { HrContact } from '../hr-settings/hr-contact';
import { formatDay } from '../payroll/pay-lines';
import type { AskedCorrectionDto, MyCorrectionDto, MyCorrectionStepDto } from './my-corrections.dto';

/** What a person asks HR to correct on a day, and how the app and the website tell it. No database here. */

/** A person can ask about today and this many days before it. HR can go further back. */
export const ASK_DAYS_BACK = 7;
/** For how many months the app shows the requests of a person. */
export const SHOWN_MONTHS = 12;

/** Who decided, and whether the correction that a yes made was undone later. */
export const WITH_ANSWER = { decidedBy: { select: { name: true } }, correction: { select: { undoneAt: true, undoneBy: { select: { id: true, name: true } } } } } satisfies Prisma.HrCorrectionRequestInclude;
export type RequestRow = Prisma.HrCorrectionRequestGetPayload<{ include: typeof WITH_ANSWER }>;

const isoOf = (time: Date | null) => time?.toISOString() ?? null;

/** What was asked, beside what counted when it was sent. */
export function askedOf(row: Omit<RequestRow, keyof typeof WITH_ANSWER>): AskedCorrectionDto {
  const { id, reason, askedAt, checkIn, checkOut, recordedCheckIn, recordedCheckOut, recordedClosedAt } = row;
  return {
    id, reason, askedAt: askedAt.toISOString(),
    asked: { checkIn: isoOf(checkIn), checkOut: isoOf(checkOut) },
    recorded: { checkIn: isoOf(recordedCheckIn), checkOut: isoOf(recordedCheckOut), closedAt: isoOf(recordedClosedAt) },
  };
}

/**
 * The request as the app shows it. `contacts`: who can stand for HR. `waitsFor`: who decides about this person while it
 * waits.
 */
export function myCorrectionOf(row: RequestRow, contacts: HrContact[], waitsFor: HrContact | null): MyCorrectionDto {
  const { status, date, decidedAt, decidedById, decidedBy, comment, correction } = row;
  // Null once they stand for nobody here any more.
  const roleOf = (id: string | null | undefined) => contacts.find(({ userId }) => userId === id)?.role ?? null;
  const sent: MyCorrectionStepDto = { kind: 'SENT', at: row.askedAt.toISOString(), by: null, as: null, comment: null };
  const decided: MyCorrectionStepDto[] = status === 'WAITING' || !decidedAt ? [] : [{
    kind: status, at: decidedAt.toISOString(), by: decidedBy?.name ?? null, comment, as: roleOf(decidedById),
  }];
  const undone: MyCorrectionStepDto[] = correction?.undoneAt ? [{
    kind: 'UNDONE', at: correction.undoneAt.toISOString(), by: correction.undoneBy?.name ?? null, comment: null, as: roleOf(correction.undoneBy?.id),
  }] : [];
  return {
    ...askedOf(row), date: formatDay(date), status,
    waitingFor: status === 'WAITING' && waitsFor ? { as: waitsFor.role, name: waitsFor.name } : null,
    steps: [sent, ...decided, ...undone],
  };
}
