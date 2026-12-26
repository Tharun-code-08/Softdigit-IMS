import type { PayrollRun, Prisma } from '@prisma/client';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { payMonth, type PayMonth } from '../month-pay';
import { belongs, isOwners, seesOwnersRuns } from '../run/whose-month';
import type { PayGap } from '../run-staff';
import { calcHash, type MonthLine } from './month-lines';
import type { Note } from './month-notes';
import { loadMonth, type LoadedPerson } from './month.loader';
import { personMonth, type Problem, type ProblemCode } from './person-month';
import type { Statutory } from './statutory';

export type RunOf = Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth' | 'ownerOnly'>;
export const monthOfRun = ({ periodYear, periodMonth }: Pick<RunOf, 'periodYear' | 'periodMonth'>): PayMonth => payMonth(periodYear, periodMonth);

/** Somebody without a payslip, and where that is put right. */
type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: ProblemCode; text: string; link: string };
export const openPerson = ({ person: { id, name, employeeCode }, problem: { code, text, link } }: MonthNow['left'][number]): OpenPerson => ({ employeeId: id, name, employeeCode, reason: code, text, link });

/** `hash`: null while nobody has chosen where the days of a month come from. */
type Included = { person: LoadedPerson; lines: MonthLine[]; statutory: Statutory; hash: string | null; notes: Note[] };
export type MonthNow = Awaited<ReturnType<typeof monthNow>>;

/**
 * What calculating a run would give now: who gets which payslip, and who gets none. What the payslips of the run itself have taken
 * does not count as taken, whatever its state is, so no run is out of date by itself. Whoever belongs to another run of the month is in
 * neither list. For a run of HR's the Owner also hears how many people are the Owner's.
 */
export async function monthNow(db: Prisma.TransactionClient, user: RequestUser, run: RunOf) {
  const month: PayMonth = { ...monthOfRun(run), ...(run.ownerOnly && { ownRunId: run.id }) };
  const { rules, people, ...company } = await loadMonth(db, run.companyId, month.start, { runId: run.id });
  const included: Included[] = [];
  const left: { person: LoadedPerson; problem: Problem }[] = [];
  const payGaps: PayGap[] = [];
  let owners = 0;
  for (const person of people) {
    const result = personMonth(person, company, month, isOwnerOrHr(user));
    if (!result) continue;
    if (!belongs(person.whose, run)) {
      if (isOwners(person.whose)) owners += 1;
      continue;
    }
    if ('problem' in result) {
      left.push({ person, problem: result.problem });
      continue;
    }
    const { lines, statutory, notes, daysWithoutPay } = result;
    included.push({ person, lines, statutory, hash: rules && calcHash(rules, lines, statutory), notes });
    if (daysWithoutPay) payGaps.push({ employeeId: person.id, name: person.name, employeeCode: person.employeeCode, unpaidDays: daysWithoutPay });
  }
  return { month, rules, parts: company.parts, included, left, payGaps, ownerOnlyCount: seesOwnersRuns(user) && !run.ownerOnly ? owners : 0 };
}

type StoredHash = { employeeId: string; calcHash: string | null };

/** Whether these are the payslips that calculating would give now. Calculating again changes nothing for somebody who only keeps a place and still has a problem. */
export function isSameAsNow({ included, left }: Pick<MonthNow, 'included' | 'left'>, payslips: readonly StoredHash[]): boolean {
  const waiting = new Set(left.map(({ person }) => person.id));
  const stored = new Map(payslips.filter(({ employeeId, calcHash: hash }) => hash !== null || !waiting.has(employeeId)).map(({ employeeId, calcHash: hash }) => [employeeId, hash]));
  return stored.size === included.length && included.every(({ person, hash }) => hash !== null && stored.get(person.id) === hash);
}

/** Which payslips a run has: another text as soon as one of them is another one, or somebody is in it or out of it. Null without any. */
export const calculationOf = (payslips: readonly StoredHash[]): string | null =>
  (payslips.length ? idempotencyFingerprint(payslips.map(({ employeeId, calcHash: hash }) => `${employeeId} ${hash}`).sort()) : null);
