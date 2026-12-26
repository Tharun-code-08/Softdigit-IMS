import { ConflictException } from '@nestjs/common';
import { type HrPayInput, type PayrollRun, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { earnedLeft } from '../../hr-leave/leave-paid-out';
import { refused } from '../../hr-setup/refusals';
import { workingPeriod } from '../../hr-setup/roster-day';
import { type LoadedPerson, loadRun } from '../month/month.loader';
import { monthOfRun } from '../month/month-now';
import { isOwnersMonth, monthsIn, monthsOfLeave, type OtherScope, spanOfMonths } from '../month/other-run';
import type { RunCompany } from '../month/person-run';
import { monthOf } from '../month-pay';
import { daysInclusive } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import { knownRun } from './known-run';
import { loadOther } from './other.loader';
import { isOtherType, type RunInputKind, takesOf, wrongLeaveNumber } from './other-runs';

/** What is typed for a leaver or an extra run. */

type Tx = Prisma.TransactionClient;
type OtherRunRow = PayrollRun & { type: OtherScope['type'] };

/** One beside the monthly runs, that this person may know of. */
export async function knownOtherRun(db: Tx, user: RequestUser, runId: string): Promise<OtherRunRow> {
  const run = await knownRun(db, user, runId);
  if (!isOtherType(run.type)) throw refused('runId', 'Load the page again.');
  return run as OtherRunRow;
}

type Loaded = { people: LoadedPerson[]; company: RunCompany; scope: OtherScope; factsOf: Awaited<ReturnType<typeof loadOther>>['factsOf'] };
async function loadAll(db: Tx, run: OtherRunRow): Promise<Loaded> {
  const { id, companyId, ownerOnly, type, lastDay, reviewedAt } = run;
  const month = monthOfRun(run);
  const { people: ids, factsOf } = await loadOther(db, run);
  const { people, rules: _rules, ...company } = await loadRun(db, companyId, { id, month: month.start, reviewedAt, other: { people: ids, ownerOnly, type } });
  return { people, company, scope: { id, month, ownerOnly, type, lastDay }, factsOf };
}

type OfPerson = {
  employeeId: string; takes: RunInputKind[];
  /** `left`: by the leave here; null while it is not in use. `months`: in which the days worked count. `before`: those whose pay nobody knows here. */
  leave: { /** Whether the run waits for it. Not when an earlier leaver run for the last day has asked. */ isAsked: boolean; left: string | null; months: { from: string; to: string }; before: { from: string; to: string } | null } | null;
};
/** What can be typed for each person of the run, and which months it pays. `hasLeave`: leave is switched on. */
export async function openForRun(db: Tx, run: OtherRunRow, hasLeave: boolean): Promise<{ months: string[]; people: OfPerson[] }> {
  const { people, company, scope, factsOf } = await loadAll(db, run);
  const months = new Set<string>();
  const rows: OfPerson[] = [];
  for (const person of people) {
    const { isLeavePaid, typed } = factsOf(person.id);
    // What is typed for a month of the Owner's is not for others.
    const notPaid = monthsIn(person, company, scope).notPaid.filter((month) => run.ownerOnly || !isOwnersMonth(person, company, month));
    for (const month of notPaid) months.add(monthText(month));
    if (scope.type !== 'LEAVER') {
      rows.push({ employeeId: person.id, takes: takesOf(scope.type, { withLeave: false }), leave: null });
      continue;
    }
    const ofLeave = monthsOfLeave(person, company, scope.lastDay!);
    const isKnown = (month: Date) => [...notPaid, ...person.slips.filter(({ holdsMonth }) => holdsMonth).map((slip) => slip.month)].some((one) => one.getTime() === month.getTime());
    const earned = hasLeave ? await earnedLeft(db, { companyId: run.companyId, employeeId: person.id, lastDay: scope.lastDay! }) : null;
    if (isLeavePaid && earned && earned.left <= 0 && !typed.some(({ kind }) => kind === 'LEAVE_DAYS')) {
      rows.push({ employeeId: person.id, takes: takesOf(scope.type, { withLeave: false }), leave: null });
      continue;
    }
    rows.push({ employeeId: person.id, takes: takesOf(scope.type, { withLeave: true }), leave: { isAsked: !isLeavePaid, left: earned && String(earned.left), months: spanOfMonths(ofLeave)!, before: spanOfMonths(ofLeave.filter((month) => !isKnown(month))) } });
  }
  return { months: [...months].sort(), people: rows };
}

type Sent = Pick<HrPayInput, 'employeeId' | 'month' | 'kind' | 'number'>;
/** Refuses what cannot be typed for the run. With the person locked. The part of the pay is checked as for a month. */
export async function assertForRun(tx: Tx, run: OtherRunRow, { employeeId, month, kind, number }: Sent, name: string, hasLeave: boolean): Promise<void> {
  if (!(await tx.hrRunPerson.findUnique({ where: { runId_employeeId: { runId: run.id, employeeId } }, select: { runId: true } }))) {
    throw new ConflictException({ message: `${name} is not in this run.`, code: 'NOT_IN_RUN' });
  }
  assertDraft(run);
  const ofRun = monthOfRun(run);
  if (month.getTime() !== ofRun.start.getTime()) throw refused('month', `This run is for ${monthInWords(ofRun.start)}.`);
  if (kind === 'HOLD') return;
  if (!(takesOf(run.type, { withLeave: true }) as HrPayInput['kind'][]).includes(kind)) throw refused('kind', 'This cannot be typed for this run.');
  if (kind !== 'LEAVE_DAYS' && kind !== 'DAYS_WORKED' && kind !== 'EARLIER_DAYS') return;
  const { people, company } = await loadAll(tx, run);
  const person = people.find(({ id }) => id === employeeId)!;
  const lastDay = run.lastDay!;
  const earned = kind === 'LEAVE_DAYS' && hasLeave ? await earnedLeft(tx, { companyId: run.companyId, employeeId, lastDay }) : null;
  const most = monthsOfLeave(person, company, lastDay).reduce((days, start) => {
    const works = workingPeriod(person, start, monthOf(start).end);
    return works ? days + daysInclusive(works.first, works.last!) : days;
  }, 0);
  const wrong = wrongLeaveNumber(kind, number!, { most, left: earned && new Prisma.Decimal(earned.left) });
  if (wrong) throw refused('number', wrong);
}

/** Before something typed for the run is added or taken out. */
export function assertDraft({ status }: Pick<PayrollRun, 'status'>): void {
  if (status !== 'DRAFT') throw new ConflictException({ message: 'This run is no longer a draft, so nothing can be typed for it or taken out.', code: 'RUN_NOT_DRAFT' });
}
