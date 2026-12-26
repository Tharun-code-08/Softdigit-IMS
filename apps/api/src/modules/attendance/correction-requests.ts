import type { Prisma } from '@prisma/client';
import { ruleOn, type RuleLine } from '../hr-settings/company-rules';
import type { DeciderView } from '../hr-leave/request-people';
import type { HrContact } from '../hr-settings/hr-contact';
import { firstOpenDay } from '../hr-setup/refusals';
import { formatDay } from '../payroll/pay-lines';
import type { AskedCorrectionDto, MyCorrectionDto, MyCorrectionStepDto } from './my-corrections.dto';
import { addDays } from './person-days';

/** What a person asks HR to correct on a day, and how the app and the website tell it. No database here. */

/** The first day a person can still ask about. A later one than HR can correct, or the same. `today`: when the server has the request. */
export function firstDayToAsk(settings: readonly RuleLine[], today: Date): Date {
  const first = addDays(today, -ruleOn(settings, 'CORRECTION_DAYS', today));
  const open = firstOpenDay(today);
  return first > open ? first : open;
}
/** The same where something else begins later, such as leave or the job: no day before it can be asked for. */
export const latestDay = (first: Date, ...others: (Date | null)[]): Date => others.reduce<Date>((latest, day) => (day && day > latest ? day : latest), first);
/** For how many months the app shows the requests of a person. */
export const SHOWN_MONTHS = 12;

/** Who decided, and whether the correction that a yes made was undone later. */
export const WITH_ANSWER = { decidedBy: { select: { name: true } }, correction: { select: { undoneAt: true, undoneBy: { select: { id: true, name: true } } } } } satisfies Prisma.HrCorrectionRequestInclude;
/** The same with who has it, and with what happened to it. */
export const WITH_LINE = { ...WITH_ANSWER, line: { select: { waitingAs: true, approverId: true, steps: { orderBy: { at: 'asc' }, select: { kind: true, at: true, byId: true, byAs: true, comment: true, waitsAs: true } } } } } satisfies Prisma.HrCorrectionRequestInclude;
type AnsweredRow = Prisma.HrCorrectionRequestGetPayload<{ include: typeof WITH_ANSWER }>;
export type RequestRow = Prisma.HrCorrectionRequestGetPayload<{ include: typeof WITH_LINE }>;

const isoOf = (time: Date | null) => time?.toISOString() ?? null;

/** What was asked, beside what counted when it was sent. */
export function askedOf(row: Omit<AnsweredRow, keyof typeof WITH_ANSWER>): AskedCorrectionDto {
  const { id, reason, askedAt, checkIn, checkOut, recordedCheckIn, recordedCheckOut, recordedClosedAt } = row;
  return {
    id, reason, askedAt: askedAt.toISOString(),
    asked: { checkIn: isoOf(checkIn), checkOut: isoOf(checkOut) },
    recorded: { checkIn: isoOf(recordedCheckIn), checkOut: isoOf(recordedCheckOut), closedAt: isoOf(recordedClosedAt) },
  };
}

/** The request as the app shows it. `contacts`: who can stand for HR. `waitingFor`: who has it, null once it is decided. */
export function myCorrectionOf(row: RequestRow, contacts: HrContact[], waitingFor: DeciderView | null, nameOf: (id: string) => string | null): MyCorrectionDto {
  const { status, date, decidedAt, decidedById, decidedBy, comment, correction, line } = row;
  // Null once they stand for nobody here any more.
  const roleOf = (id: string | null | undefined) => contacts.find(({ userId }) => userId === id)?.role ?? null;
  const sent: MyCorrectionStepDto = { kind: 'SENT', at: row.askedAt.toISOString(), by: null, as: null, comment: null };
  // The yes of a manager after which HR decides, and each time somebody else got it.
  const between = line.steps.filter(({ kind, waitsAs }) => kind === 'MOVED' || (kind === 'APPROVED' && waitsAs)).map(({ kind, at, byId, byAs, comment: said, waitsAs }): MyCorrectionStepDto => (
    kind === 'MOVED' ? { kind, at: at.toISOString(), by: null, as: waitsAs, comment: null } : { kind: 'APPROVED', at: at.toISOString(), by: byId && nameOf(byId), as: byAs, comment: said }));
  const answeredAs = line.steps.find(({ kind, waitsAs }) => kind === status && !waitsAs)?.byAs;
  const decided: MyCorrectionStepDto[] = status === 'WAITING' || !decidedAt ? [] : [{
    kind: status, at: decidedAt.toISOString(), by: decidedBy?.name ?? null, comment, as: decidedById ? (answeredAs ?? roleOf(decidedById)) : null,
  }];
  const undone: MyCorrectionStepDto[] = correction?.undoneAt ? [{
    kind: 'UNDONE', at: correction.undoneAt.toISOString(), by: correction.undoneBy?.name ?? null, comment: null, as: roleOf(correction.undoneBy?.id),
  }] : [];
  return {
    ...askedOf(row), date: formatDay(date), status,
    waitingFor: waitingFor && { as: waitingFor.as, name: waitingFor.name ?? '' },
    steps: [sent, ...between, ...decided, ...undone],
  };
}
