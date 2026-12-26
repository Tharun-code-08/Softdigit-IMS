import type { PayrollRun, Prisma } from '@prisma/client';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { payMonth, type PayMonth } from '../month-pay';
import { monthText } from '../pay-months';
import { loadOther } from '../run/other.loader';
import { isOtherType } from '../run/other-runs';
import { belongs, isOwners, seesOwnersRuns } from '../run/whose-month';
import type { PayGap } from '../run-staff';
import { calcHash } from './month-lines';
import type { Note } from './month-notes';
import { otherRun } from './other-run';
import { type LoadedPerson, loadRun } from './month.loader';
import { comesUpIn, type Problem, type ProblemCode } from './person-month';
import { personRun, type Slip } from './person-run';

export type RunOf = Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth' | 'ownerOnly'>;
type TypeOf = Pick<PayrollRun, 'type' | 'lastDay'>;
/** `reviewedAt`: only what was finished before the review counts for a run that is past the draft. */
export type RunNow = RunOf & TypeOf & Pick<PayrollRun, 'reviewedAt'>;
export const monthOfRun = ({ periodYear, periodMonth }: Pick<RunOf, 'periodYear' | 'periodMonth'>): PayMonth => payMonth(periodYear, periodMonth);

/** Somebody without a payslip, and where that is put right. */
type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: ProblemCode; text: string; link: string };
export const openPerson = ({ person: { id, name, employeeCode }, problem: { code, text, link } }: MonthNow['left'][number]): OpenPerson => ({ employeeId: id, name, employeeCode, reason: code, text, link });

/** One payslip. `hash`: null while nobody has chosen where the days of a month come from. */
type Included = Omit<Slip, 'daysWithoutPay'> & { person: LoadedPerson; hash: string | null };
export type MonthNow = Awaited<ReturnType<typeof monthNow>>;

/**
 * What calculating a run would give now: who gets which payslips, and who gets none. The payslips of one person stand together, the oldest
 * month first. What the run itself has taken does not count as taken, whatever its state is, so no run is out of date by itself. Whoever
 * belongs to another run of the month is in neither list. `points`: what a run says about a person beside the payslips, also about whoever
 * is left out of it. For a run of HR's the Owner also hears how many people are the Owner's.
 */
export async function monthNow(db: Prisma.TransactionClient, user: RequestUser, run: RunNow) {
  const { type, lastDay, ownerOnly } = run;
  // The address with a month is the monthly run of HR's.
  const month: PayMonth = { ...monthOfRun(run), ...((ownerOnly || isOtherType(type)) && { ownRunId: run.id }) };
  const other = isOtherType(type) ? { type, ...(await loadOther(db, run)) } : null;
  const { rules, people, ...company } = await loadRun(db, run.companyId, { id: run.id, month: month.start, reviewedAt: run.reviewedAt, ...(other && { other: { people: other.people, ownerOnly } }) });
  const included: Included[] = [];
  const left: { person: LoadedPerson; problem: Problem }[] = [];
  const points: { person: LoadedPerson; isLeftOut: boolean; notes: Note[] }[] = [];
  const payGaps: PayGap[] = [];
  /** People whose month another run holds. */
  const elsewhere: { person: LoadedPerson; runId: string; ownerOnly: boolean }[] = [];
  let owners = 0;
  for (const person of people) {
    const { taken } = person.whose;
    if (!other && taken && taken.runId !== run.id) elsewhere.push({ person, runId: taken.runId, ownerOnly: taken.ownerOnly });
    if (!other && !belongs(person.whose, run) && isOwners(person.whose) && comesUpIn(person, month)) owners += 1;
    const scope = { id: run.id, month, ownerOnly };
    const result = other ? otherRun(person, company, { ...scope, type: other.type, lastDay }, other.factsOf(person.id), isOwnerOrHr(user)) : personRun(person, company, scope, isOwnerOrHr(user));
    if (!result) continue;
    if ('problem' in result) {
      left.push({ person, problem: result.problem });
      continue;
    }
    if (result.points.length) points.push({ person, isLeftOut: !result.slips.length, notes: result.points });
    for (const { daysWithoutPay, ...slip } of result.slips) {
      const hash = rules && calcHash(rules, slip.lines, slip.statutory, { month: monthText(slip.month), holdsMonth: slip.holdsMonth });
      included.push({ person, ...slip, hash });
      if (daysWithoutPay && slip.month.getTime() === month.start.getTime()) payGaps.push({ employeeId: person.id, name: person.name, employeeCode: person.employeeCode, unpaidDays: daysWithoutPay });
    }
  }
  return { month, rules, parts: company.parts, included, left, points, payGaps, elsewhere, ownerOnlyCount: seesOwnersRuns(user) && !run.ownerOnly ? owners : 0, /** What is typed for a leaver or an extra run, by the id of the person. */ typedFor: new Map(people.map(({ id }) => [id, other?.factsOf(id).typed ?? []])) };
}

type StoredHash = { employeeId: string; forYear: number; forMonth: number; calcHash: string | null };
/** Somebody can have a payslip for each of several months in one run. */
export const slipKey = (employeeId: string, month: Date): string => `${employeeId} ${monthText(month)}`;
export const storedKey = ({ employeeId, forYear, forMonth }: Omit<StoredHash, 'calcHash'>): string => slipKey(employeeId, payMonth(forYear, forMonth).start);

/** Whether these are the payslips that calculating would give now. Calculating again changes nothing for somebody who only keeps a place and still has a problem. */
export function isSameAsNow({ included, left }: Pick<MonthNow, 'included' | 'left'>, payslips: readonly StoredHash[]): boolean {
  const waiting = new Set(left.map(({ person }) => person.id));
  const stored = new Map(payslips.filter(({ employeeId, calcHash: hash }) => hash !== null || !waiting.has(employeeId)).map((payslip) => [storedKey(payslip), payslip.calcHash]));
  return stored.size === included.length && included.every(({ person, month, hash }) => hash !== null && stored.get(slipKey(person.id, month)) === hash);
}

/** Which payslips a run has: another text as soon as one of them is another one, or somebody is in it or out of it. Null without any. */
export const calculationOf = (payslips: readonly Pick<StoredHash, 'employeeId' | 'calcHash'>[]): string | null =>
  (payslips.length ? idempotencyFingerprint(payslips.map(({ employeeId, calcHash: hash }) => `${employeeId} ${hash}`).sort()) : null);
