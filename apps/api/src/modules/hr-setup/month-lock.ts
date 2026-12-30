import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { firstOpenDay } from './refusals';

/**
 * Whether the month of a day is still open. Whoever changes what a day is takes shareMonths before every other lock, and asks
 * assertOpen before it writes. A month is closed under closeMonths, so nobody changes one of its days at that moment. What
 * comes from the phones, and what staff ask for, is never refused for it.
 */
type Tx = Prisma.TransactionClient;
type Raw = Pick<Tx, '$queryRaw'>;
const keyOf = (companyId: string) => `hr-setup:months:${companyId}`;

/** First in the transaction of every change of a day. Any number of changes have it at once. */
export async function shareMonths(tx: Pick<Tx, '$executeRaw'>, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${keyOf(companyId)}, 0))`;
}
/** For closing and reopening: waits until no change of a day is running, and lets none begin. */
export async function closeMonths(tx: Pick<Tx, '$executeRaw'>, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${keyOf(companyId)}, 0))`;
}

export const monthStart = (day: Date): Date => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
export const nextMonth = (month: Date): Date => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
/** 2027-01 */
export const monthKey = (day: Date): string => formatDay(day).slice(0, 7);
export const monthInWords = (month: Date): string => month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** `open`: the first day that can still change. `payFrom`: the first day on which unpaid leave can still become paid by itself. */
export type OpenDays = { open: Date; payFrom: Date };
/** Of the run `r`: somebody was paid from it. Then it does not go back to draft any more. */
const PAID_OUT = Prisma.sql`(r.status = 'PAID' OR (r.status = 'APPROVED' AND EXISTS (SELECT 1 FROM hr_payments m WHERE m.run_id = r.id AND m.state IN ('PAID', 'CAME_BACK', 'SENT'))))`;
/** And it is no run of the Owner's. */
const HAS_PAID = Prisma.sql`NOT r.owner_only AND ${PAID_OUT}`;
/**
 * Of the lock `l`: the pay of its month went out, by its own run, or by a later one that holds the month for one of `whose` payslips `p`.
 * While it has not, a closed month can be opened again.
 */
const isPaidFor = (whose: Prisma.Sql) => Prisma.sql`(
  EXISTS (SELECT 1 FROM payroll_runs r WHERE r.company_id = l.company_id AND r.period_year = EXTRACT(YEAR FROM l.month) AND r.period_month = EXTRACT(MONTH FROM l.month) AND r.type = 'MONTHLY' AND ${HAS_PAID})
  OR EXISTS (SELECT 1 FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.company_id = l.company_id AND p.holds_month = l.month AND ${whose} AND ${HAS_PAID})
)`;
/** The last pay of one person closes no month for anybody else, also not an earlier one whose own run is still to come. */
const OF_THE_MONTH = Prisma.sql`(r.type = 'MONTHLY' OR r.type = 'EXTRA' AND make_date(r.period_year, r.period_month, 1) > l.month)`;
const PAID_FOR_SOMEBODY = isPaidFor(OF_THE_MONTH);
/** For the person of the closed day `k`. */
const PAID_FOR_PERSON = isPaidFor(Prisma.sql`p.employee_id = k.employee_id`);
/** One of `whose` payslips `p` that holds the month, of somebody whose pay is not hidden, has paid it. */
const isPaidToShown = (whose: Prisma.Sql) => Prisma.sql`EXISTS (
  SELECT 1 FROM payslips p JOIN employees e ON e.id = p.employee_id AND e.pay_hidden_at IS NULL JOIN payroll_runs r ON r.id = p.run_id WHERE p.company_id = l.company_id AND p.holds_month = l.month AND ${whose} AND ${HAS_PAID}
)`;
/** A later run has paid the month to others, so nobody can open it again, unless the person was closed alone. Hidden pay is left out: only the Owner knows of it. */
const PAID_TO_OTHERS = Prisma.sql`(l.employee_id IS NULL AND ${isPaidToShown(OF_THE_MONTH)})`;
/** Where the month is paid: nobody but the Owner knows it, as runsNotThere in payroll/seen-pay.ts says it of a run of the new payroll. */
const onlyOwnerKnows = (whose: Prisma.Sql) => Prisma.sql`NOT (${isPaidToShown(whose)} OR EXISTS (
  SELECT 1 FROM payroll_runs r WHERE r.company_id = l.company_id AND r.period_year = EXTRACT(YEAR FROM l.month) AND r.period_month = EXTRACT(MONTH FROM l.month) AND r.type = 'MONTHLY' AND ${HAS_PAID}
    AND (r.method <> 'FULL' OR NOT EXISTS (SELECT 1 FROM payslips q WHERE q.run_id = r.id) OR EXISTS (SELECT 1 FROM payslips q JOIN employees e ON e.id = q.employee_id WHERE q.run_id = r.id AND e.pay_hidden_at IS NULL))
))`;
const ONLY_OWNER_KNOWS = onlyOwnerKnows(OF_THE_MONTH);
/** For the person of the closed day `k`, also by a last pay of their own. */
const ONLY_OWNER_KNOWS_OF_PERSON = onlyOwnerKnows(Prisma.sql`(${OF_THE_MONTH} OR p.employee_id = k.employee_id)`);
/** For the Owner alone: whoever was paid for the month, and by whichever run. */
const PAID_TO_ANYBODY = Prisma.sql`(l.employee_id IS NULL AND EXISTS (SELECT 1 FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.company_id = l.company_id AND p.holds_month = l.month AND ${OF_THE_MONTH} AND ${PAID_OUT}))`;
const PAID_BY_OWN_RUN = Prisma.sql`EXISTS (SELECT 1 FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.employee_id = k.employee_id AND p.holds_month = l.month AND r.owner_only AND ${PAID_OUT})`;
type Closing = { closeFrom: string | null; locked: string[] | null };

/** The earlier one of the first day of last month and of the first month that waits to be closed: otherwise an old one could never be put right. */
export function openDaysOf({ closeFrom, locked }: Closing, today: Date): OpenDays {
  const usual = firstOpenDay(today);
  if (!closeFrom) return { open: usual, payFrom: usual };
  const closed = new Set(locked ?? []);
  let month = parseDay(closeFrom);
  while (closed.has(formatDay(month))) month = nextMonth(month);
  const open = month < usual ? month : usual;
  return { open, payFrom: month > open && closed.size ? month : open };
}

async function loadClosing(db: Raw, companyId: string): Promise<Closing> {
  const [found] = await db.$queryRaw<Closing[]>`
    SELECT (SELECT value #>> '{}' FROM hr_company_rules WHERE company_id = ${companyId}::uuid AND key = 'CLOSE_FROM' ORDER BY valid_from DESC LIMIT 1) AS "closeFrom",
      (SELECT array_agg(to_char(month, 'YYYY-MM-DD')) FROM hr_month_locks WHERE company_id = ${companyId}::uuid AND employee_id IS NULL AND reopened_at IS NULL) AS locked`;
  return { closeFrom: found?.closeFrom ?? null, locked: found?.locked ?? null };
}
export const loadOpenDays = async (db: Raw, companyId: string, today: Date): Promise<OpenDays> => openDaysOf(await loadClosing(db, companyId), today);

/** Whether the days of a month are done with: it is closed, or lies before the first month that is closed here. Where nobody closes months, once its days can no longer change. */
export function isMonthDone({ closeFrom, locked }: Closing, month: Date, today: Date): boolean {
  const day = formatDay(month);
  return closeFrom ? day < closeFrom || (locked ?? []).includes(day) : nextMonth(month) <= firstOpenDay(today);
}
/** For several months at once. */
export async function monthsDone(db: Raw, companyId: string, today: Date): Promise<{ isDone: (month: Date) => boolean; /** Whether the company closes its months. */ closes: boolean }> {
  const closing = await loadClosing(db, companyId);
  return { isDone: (month) => isMonthDone(closing, month, today), closes: closing.closeFrom !== null };
}

/** Without `to` there is no end. */
export type Days = { from: Date; to: Date | null };
/**
 * `onlyOwnerKnows`: that it is paid, because everybody who was paid is hidden. `isPaidToOthers` and the next two are only asked for a person.
 * `isPaidToAnybody`, `isPaidByOwnRun`: nobody but the Owner may be told, of hidden pay and of an own run.
 */
export type ClosedMonth = { month: string; at: Date; by: string | null; isPaid: boolean; onlyOwnerKnows: boolean; isPaidToOthers?: boolean; isPaidToAnybody?: boolean; isPaidByOwnRun?: boolean };

/** `employeeIds`: whose days change; a day is closed when a copy of it stands. EVERYBODY: only a lock for everybody counts, and who was closed alone keeps the copy. `isPaidFine`: only a month counts that can be opened again. */
export async function closedMonth(db: Raw, companyId: string, employeeIds: string[] | 'EVERYBODY', days: readonly Days[], { isPaidFine = false } = {}): Promise<ClosedMonth | null> {
  if (!days.length || !employeeIds.length) return null;
  const [froms, tos] = [days.map(({ from }) => from), days.map(({ to }) => to ?? new Date('9999-12-31'))];
  const rows = employeeIds === 'EVERYBODY'
    ? await db.$queryRaw<ClosedMonth[]>`
      SELECT to_char(l.month, 'YYYY-MM-DD') AS month, l.locked_at AS at, u.name AS by, ${PAID_FOR_SOMEBODY} AS "isPaid", ${ONLY_OWNER_KNOWS} AS "onlyOwnerKnows"
      FROM hr_month_locks l LEFT JOIN users u ON u.id = l.locked_by_id JOIN unnest(${froms}::date[], ${tos}::date[]) AS d(first, last) ON d.first < l.month + interval '1 month' AND d.last >= l.month
      WHERE l.company_id = ${companyId}::uuid AND l.employee_id IS NULL AND l.reopened_at IS NULL AND NOT (${isPaidFine} AND ${PAID_FOR_SOMEBODY}) ORDER BY l.month LIMIT 1`
    : await db.$queryRaw<ClosedMonth[]>`
      SELECT to_char(l.month, 'YYYY-MM-DD') AS month, l.locked_at AS at, u.name AS by, ${PAID_FOR_PERSON} AS "isPaid", ${ONLY_OWNER_KNOWS_OF_PERSON} AS "onlyOwnerKnows",
        ${PAID_TO_OTHERS} AS "isPaidToOthers", ${PAID_TO_ANYBODY} AS "isPaidToAnybody", ${PAID_BY_OWN_RUN} AS "isPaidByOwnRun"
      FROM hr_locked_days k JOIN hr_month_locks l ON l.id = k.lock_id LEFT JOIN users u ON u.id = l.locked_by_id JOIN unnest(${froms}::date[], ${tos}::date[]) AS d(first, last) ON k.date BETWEEN d.first AND d.last
      WHERE k.company_id = ${companyId}::uuid AND k.employee_id = ANY(${employeeIds}::uuid[]) AND k.standing AND NOT (${isPaidFine} AND ${PAID_FOR_PERSON}) ORDER BY k.date LIMIT 1`;
  return rows[0] ?? null;
}

/** Of each of these people the first month that is closed for them from a day on, in one query. Who has none is not in it. */
export async function closedSince(db: Raw, companyId: string, employeeIds: string[], from: Date): Promise<ReadonlyMap<string, ClosedMonth>> {
  if (!employeeIds.length) return new Map();
  const rows = await db.$queryRaw<(ClosedMonth & { employeeId: string })[]>`
    SELECT e.id AS "employeeId", c.* FROM unnest(${employeeIds}::uuid[]) AS e(id) CROSS JOIN LATERAL (
      SELECT to_char(l.month, 'YYYY-MM-DD') AS month, l.locked_at AS at, u.name AS by, ${PAID_FOR_PERSON} AS "isPaid", ${ONLY_OWNER_KNOWS_OF_PERSON} AS "onlyOwnerKnows"
      FROM hr_locked_days k JOIN hr_month_locks l ON l.id = k.lock_id LEFT JOIN users u ON u.id = l.locked_by_id
      WHERE k.company_id = ${companyId}::uuid AND k.employee_id = e.id AND k.standing AND k.date >= ${from}::date ORDER BY k.date LIMIT 1
    ) c`;
  return new Map(rows.map(({ employeeId, ...closed }) => [employeeId, closed]));
}

export async function assertOpen(db: Raw, companyId: string, employeeIds: string[] | 'EVERYBODY', days: readonly Days[], options: { isPaidFine?: boolean } = {}): Promise<void> {
  const closed = await closedMonth(db, companyId, employeeIds, days, options);
  if (closed) throw monthIsClosed(closed);
}

type Said = Pick<ClosedMonth, 'month' | 'isPaid' | 'isPaidToOthers'> & Partial<Pick<ClosedMonth, 'onlyOwnerKnows'>>;
/** For somebody who is not paid yet for a month that others are paid for. */
export const paidToOthers = (month: string): string =>
  `${monthInWords(parseDay(month))} is closed, and paid to others already, so it stays closed. Once this person is paid for it too, the day can be changed under Month close.`;
/** The same for everybody who reads it, so it tells of no hidden pay. */
export const closedSentence = ({ month, isPaid, isPaidToOthers, onlyOwnerKnows }: Said): string => {
  const name = monthInWords(parseDay(month));
  if (isPaid && onlyOwnerKnows) return `${name} is closed. Only the Owner can open this month again now.`;
  if (!isPaid && isPaidToOthers) return paidToOthers(month);
  return isPaid ? `${name} is closed and paid. Change the paid day under Month close instead.` : `${name} is closed. Open the month again first, under Month close.`;
};
export const monthIsClosed = (closed: ClosedMonth) =>
  new ConflictException({ code: closed.isPaid && !closed.onlyOwnerKnows ? 'MONTH_PAID' : 'MONTH_LOCKED', message: closedSentence(closed), details: { month: closed.month.slice(0, 7), by: closed.by, at: closed.at.toISOString() } });

/** Whether one of these days, written as 2027-01-15, is closed for the person. */
export const isClosedFor = async (db: Raw, companyId: string, employeeId: string, dates: readonly string[]): Promise<boolean> =>
  (await closedMonth(db, companyId, [employeeId], [...new Set(dates)].map((date) => ({ from: parseDay(date), to: parseDay(date) })))) !== null;

/** The days of one person that are closed, each with the sentence that says so. */
export async function closedDays(db: Raw, companyId: string, employeeId: string, dates: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (!dates.length) return new Map();
  const rows = await db.$queryRaw<({ date: string } & Pick<ClosedMonth, 'month' | 'isPaid' | 'isPaidToOthers' | 'onlyOwnerKnows'>)[]>`
    SELECT to_char(k.date, 'YYYY-MM-DD') AS date, to_char(l.month, 'YYYY-MM-DD') AS month, ${PAID_FOR_PERSON} AS "isPaid", ${ONLY_OWNER_KNOWS_OF_PERSON} AS "onlyOwnerKnows", ${PAID_TO_OTHERS} AS "isPaidToOthers"
    FROM hr_locked_days k JOIN hr_month_locks l ON l.id = k.lock_id
    WHERE k.company_id = ${companyId}::uuid AND k.employee_id = ${employeeId}::uuid AND k.standing AND k.date = ANY(${[...new Set(dates)].map(parseDay)}::date[])`;
  return new Map(rows.map(({ date, ...closed }) => [date, closedSentence(closed)]));
}

export const hasClosedMonth = async (db: Pick<Tx, 'hrMonthLock'>, companyId: string): Promise<boolean> => (await db.hrMonthLock.findFirst({ where: { companyId }, select: { id: true } })) !== null;
export const monthsHaveBegun = () => new ConflictException({ code: 'MONTHS_ARE_CLOSED', message: 'A month was closed already, so this cannot change any more.' });
