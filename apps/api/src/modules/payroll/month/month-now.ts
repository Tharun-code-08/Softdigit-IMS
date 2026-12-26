import { type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { payMonth, type PayMonth } from '../month-pay';
import type { PayGap } from '../run-staff';
import { calcHash, type MonthLine } from './month-lines';
import type { Note } from './month-notes';
import { loadMonth, type LoadedPerson } from './month.loader';
import { personMonth, type Problem, type ProblemCode } from './person-month';
import type { Statutory } from './statutory';

export type RunOf = Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth'>;
export const monthOfRun = ({ periodYear, periodMonth }: Pick<RunOf, 'periodYear' | 'periodMonth'>): PayMonth => payMonth(periodYear, periodMonth);

/** Somebody without a payslip, and where that is put right. */
type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: ProblemCode; text: string; link: string };
export const openPerson = ({ person: { id, name, employeeCode }, problem: { code, text, link } }: MonthNow['left'][number]): OpenPerson => ({ employeeId: id, name, employeeCode, reason: code, text, link });

/** `hash`: null while nobody has chosen where the days of a month come from. */
type Included = { person: LoadedPerson; lines: MonthLine[]; statutory: Statutory; hash: string | null; notes: Note[] };
export type MonthNow = Awaited<ReturnType<typeof monthNow>>;

/**
 * What calculating a run would give now: who gets which payslip, and who gets none. What the payslips of the run itself have taken
 * does not count as taken, whatever its state is, so no run is out of date by itself. Hidden people are in neither list. Only the
 * Owner hears of them, and only how many there are.
 */
export async function monthNow(db: Prisma.TransactionClient, user: RequestUser, run: RunOf) {
  const month = monthOfRun(run);
  const { rules, people, ...company } = await loadMonth(db, run.companyId, month.start, { runId: run.id });
  const included: Included[] = [];
  const left: { person: LoadedPerson; problem: Problem }[] = [];
  const payGaps: PayGap[] = [];
  let hidden = 0;
  for (const person of people) {
    const result = personMonth(person, company, month, isOwnerOrHr(user));
    if (!result) continue;
    if (person.payHiddenAt) {
      hidden += 1;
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
  return { month, rules, parts: company.parts, included, left, payGaps, ownerOnlyCount: user.role === RoleName.OWNER ? hidden : 0 };
}

type StoredHash = { employeeId: string; calcHash: string | null };

/** Whether these are the payslips that calculating would give now. */
export function isSameAsNow({ included }: Pick<MonthNow, 'included'>, payslips: readonly StoredHash[]): boolean {
  const stored = new Map(payslips.map(({ employeeId, calcHash: hash }) => [employeeId, hash]));
  return stored.size === included.length && included.every(({ person, hash }) => hash !== null && stored.get(person.id) === hash);
}

/** Which payslips a run has: another text as soon as one of them is another one, or somebody is in it or out of it. Null without any. */
export const calculationOf = (payslips: readonly StoredHash[]): string | null =>
  (payslips.length ? idempotencyFingerprint(payslips.map(({ employeeId, calcHash: hash }) => `${employeeId} ${hash}`).sort()) : null);
