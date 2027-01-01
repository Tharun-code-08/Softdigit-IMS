import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { type HrRules, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { byName, type Named } from '../../hr-setup-list/setup-facts';
import { counted } from '../../hr-setup-list/setup-lines';
import type { BooksRun, PayrollBooks } from '../books/payroll-books.service';
import { hasPayOfMonth } from '../month/full-run';
import { calculationOf, isSameAsNow, type MonthNow, monthNow, type RunNow } from '../month/month-now';
import { loadCheck } from './check.loader';
import { payMonth } from '../month-pay';
import type { SlipLine } from './compare';
import { aboutBooks, type Finding, findingsOf, heldArrears, leftAfterReview, monthCloseOff, notConfirmed, notesFor, type Reader } from './findings';
import { SLIP_LINE } from './held';
import type { RunCheckDto } from './run-check.dto';
import { seesOwnersRuns } from './whose-month';

type Tx = Prisma.TransactionClient;
type Checked = RunNow & BooksRun;
/** Who asks, and whether attendance is switched on. Both are read before a transaction starts. */
export type Asker = { user: RequestUser; rules: HrRules; hasAttendance: boolean; hasMonthClose: boolean; books: PayrollBooks };

const loadSlips = (db: Tx, runId: string) => db.payslip.findMany({ where: { runId }, select: { employeeId: true, forYear: true, forMonth: true, calcHash: true, lines: { select: SLIP_LINE } } });
type Slips = Awaited<ReturnType<typeof loadSlips>>;

/** What has to be put right before a run is sent for review and what somebody has to look at, as this person may know it. */
export const checkRun = async (db: Tx, asker: Asker, run: Checked): Promise<RunCheckDto> => checkOf(db, asker, run, await monthNow(db, asker.user, run), await loadSlips(db, run.id));

async function checkOf(db: Tx, { user, rules, hasAttendance, hasMonthClose, books }: Asker, run: Checked, now: MonthNow, slips: Slips): Promise<RunCheckDto> {
  const reader: Reader = { owner: seesOwnersRuns(user), facts: isOwnerOrHr(user), numbers: holdsPermission(user.permissions ?? [], 'employee:private'), attendance: rules.mayChangePeople };
  // Those with the pay of the month of the run: one without lines only keeps a place (KEEPS_PLACE), and others are for earlier months.
  const isOfRun = ({ forYear, forMonth, lines }: Slips[number]) => payMonth(forYear, forMonth).start.getTime() === now.month.start.getTime() && hasPayOfMonth(lines);
  const linesOf = new Map(slips.filter(isOfRun).map(({ employeeId, lines }) => [employeeId, lines as SlipLine[]]));
  const { people, leftLater, leftOut, heldArrears: arrears, since, ...facts } = await loadCheck(db, user, run, now, linesOf, reader, hasAttendance);
  const found: (Named & { mustFix: Finding[]; lookAt: Finding[] })[] = [
    ...people.map((person) => ({ id: person.id, name: person.name, ...findingsOf(person, now.month, reader) })),
    ...leftOut.map(({ person, notes }) => ({ ...person, mustFix: [], lookAt: notesFor(person, notes, reader) })),
    ...arrears.map(({ person, hold }) => ({ ...person, mustFix: [], lookAt: [heldArrears(person, hold, now.month)] })),
    ...leftLater.map(({ person, lastDay, paid }) => ({ ...person, mustFix: [], lookAt: [leftAfterReview(person, lastDay, paid)] })),
  ].sort(byName);
  const ofBooks = (await books.points(db, run)).map(aboutBooks);
  const isOpen = now.left.some(({ problem }) => problem.code === 'NOT_LOCKED');
  const ofCompany = isOpen && !hasMonthClose ? [monthCloseOff()] : [];
  return {
    calculation: calculationOf(slips), reviewedAt: run.reviewedAt?.toISOString() ?? null, upToDate: slips.length > 0 && isSameAsNow(now, slips),
    mustFix: [...ofCompany, ...found.flatMap(({ mustFix }) => mustFix), ...ofBooks], lookAt: found.flatMap(({ lookAt }) => lookAt), since: since?.toISOString() ?? null, ...facts,
  };
}

export const outOfDate = () => new ConflictException({ message: 'Something changed since this was calculated. Calculate again, then send the run for review.', code: 'RUN_OUT_OF_DATE' });

/** Whether calculating a run of the new payroll in review would give other payslips now, as the run says it with `outOfDate`. */
export async function hasChangedSinceReview(tx: Tx, user: RequestUser, run: RunNow): Promise<boolean> {
  const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { employeeId: true, forYear: true, forMonth: true, calcHash: true } });
  return slips.length > 0 && !isSameAsNow(await monthNow(tx, user, run), slips);
}
/** For a yes that does not say that the person knows it. A page or an app that cannot ask shows this sentence, so it names both ways on. `again`: what comes after sending the run back. */
export const changedSinceReview = (again: string) => new ConflictException({
  message: `Something changed since this run was sent for review, and it is not in these numbers. To take it in, send the run back to draft and ${again}. To approve it without that, open the run again on the website or in the newest app, and tick that you know it.`,
  code: 'CHANGED_SINCE_REVIEW',
});

/** `calculation`: the payslips that the page showed. `confirmed`: the points of their check that somebody has looked at. */
type Sent = { calculation?: string | null; confirmed?: Pick<Finding, 'hash'>[] };

/**
 * Refuses a draft that cannot go to review as it was shown: other payslips, a change since they were calculated, something to put
 * right, or a point that nobody has said yes to. Answers what calculating gives now, which is what is stored, and how many points
 * were confirmed.
 */
export async function assertReady(tx: Tx, asker: Asker, run: Checked, { calculation, confirmed }: Sent): Promise<{ now: MonthNow; points: number }> {
  const slips = await loadSlips(tx, run.id);
  if (!slips.length) throw new BadRequestException('There are no payslips yet. Calculate first.');
  if (confirmed && calculation !== calculationOf(slips)) {
    throw new ConflictException({ message: 'This run was calculated again since you opened it. Look at it once more.', code: 'RUN_CHANGED' });
  }
  const now = await monthNow(tx, asker.user, run);
  const check = await checkOf(tx, asker, run, now, slips);
  if (!check.upToDate) throw outOfDate();
  const { mustFix, lookAt } = check;
  if (mustFix.length) {
    throw new ConflictException({ message: `This run cannot be sent for review yet. ${counted(mustFix.length, 'point', 'points')} must be put right first.`, code: 'RUN_NOT_READY', details: { mustFix } });
  }
  // A page from before there was a check confirms nothing, and nobody has seen that there is nothing to confirm.
  if (!confirmed || notConfirmed(lookAt, confirmed).length) {
    throw new ConflictException({ message: 'Look at the list under Check on the website, and confirm every point there.', code: 'FINDINGS_CHANGED', details: { check } });
  }
  // The number stands in the history, which others read too.
  return { now, points: lookAt.filter(({ code }) => code !== 'PT_WITH_OWNER').length };
}
