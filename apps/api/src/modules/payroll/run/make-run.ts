import { ConflictException } from '@nestjs/common';
import { type PayrollRun, Prisma } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { recordHrChange } from '../../employees/hr-history';
import { lawOn, loadLawValues, TAMIL_NADU } from '../../hr-settings/law-values';
import { refused } from '../../hr-setup/refusals';
import { payMonth } from '../month-pay';
import { monthStart } from '../pay-months';
import { methodOfNewRun } from '../run-method';
import { firstPayMonth } from '../setup/setup.loader';
import { heldMonths } from './held';
import { leaveMonths } from './leaver';
import { aboutOther } from './other-drafts';
import { type OtherType, ownerOf, whyNoExtraRun, whyNoLeaverRun } from './other-runs';
import { refusalOf } from './refusal';
import { seesOwnersRuns } from './whose-month';

/** Starts a leaver or an extra run. */

type Tx = Prisma.TransactionClient;
/** `month`: only of an extra run. `key`: made once by the page. */
export type AskedRun = { type: OtherType; month: Date | null; employeeIds: string[]; ownerOnly: boolean; key: string; notes: string | null };
export type MadeRun = Pick<PayrollRun, 'id' | 'type' | 'periodYear' | 'periodMonth' | 'status' | 'ownerOnly'>;

const MADE = { id: true, type: true, periodYear: true, periodMonth: true, status: true, ownerOnly: true } satisfies Prisma.PayrollRunSelect;

/** With whether it is new: the same request again answers the first run. */
export async function makeOtherRun(tx: Tx, user: RequestUser, rules: HrRules, companyId: string, asked: AskedRun, isOn: boolean): Promise<{ run: MadeRun; isNew: boolean }> {
  const { type, key, notes } = asked;
  const isLeaver = type === 'LEAVER';
  const employeeIds = [...new Set(asked.employeeIds.map((id) => id.toLowerCase()))].sort();
  if (!employeeIds.length || (isLeaver && employeeIds.length > 1)) throw refused('employeeIds', isLeaver ? 'Choose the person who leaves.' : 'Choose at least one person.');
  // The people first, as every step of such a run: a last working day has the person too.
  await lockPeople(tx, companyId, employeeIds);

  const before = await tx.payrollRun.findUnique({ where: { companyId_key: { companyId, key } }, select: { ...MADE, people: { select: { employeeId: true } } } });
  if (before) {
    const { people, ...run } = before;
    const isSame = run.type === type && people.length === employeeIds.length && people.every(({ employeeId }) => employeeIds.includes(employeeId))
      && (isLeaver || (run.ownerOnly === asked.ownerOnly && payMonth(run.periodYear, run.periodMonth).start.getTime() === asked.month!.getTime()));
    if (!isSame || (run.ownerOnly && !seesOwnersRuns(user))) throw new ConflictException({ message: 'This was sent before with other content.', code: 'KEY_USED' });
    return { run, isNew: false };
  }

  const [firstMonth, today] = [await firstPayMonth(tx, companyId), await companyToday(tx, companyId)];
  if (!firstMonth) throw new ConflictException({ message: 'The new payroll has not been started.', code: 'NOT_STARTED' });
  methodOfNewRun(firstMonth, firstMonth, isOn);
  const people = await tx.employee.findMany({
    where: { companyId, id: { in: employeeIds } }, orderBy: { id: 'asc' },
    select: { id: true, name: true, userId: true, payHiddenAt: true, joiningDate: true, exitDate: true, status: true, isActive: true },
  });
  if (people.length !== employeeIds.length) throw refused('employeeIds', 'Choose people from the list.');
  const [leaver] = people;
  if (isLeaver) rules.assertNotOwn(leaver);

  const lastDay = isLeaver ? leaver.exitDate : null;
  // Before anything about the state of somebody whose pay is hidden is told.
  const isHiddenHere = people.some(({ payHiddenAt }) => payHiddenAt) && !seesOwnersRuns(user);
  const why = isHiddenHere ? null : isLeaver ? whyNoLeaverRun({ name: leaver.name, lastDay }, firstMonth, today) : whyNoExtraRun(asked.month!, firstMonth, today);
  if (why) throw refusalOf(why);
  const month = lastDay ? monthStart(lastDay.toISOString().slice(0, 7)) : (asked.month ?? firstMonth);

  const needed = lastDay ? [month, ...leaveMonths(lastDay, leaver, lawOn(await loadLawValues(tx), 'LEAVE_DAY_PAY', TAMIL_NADU, lastDay)!.months)] : [month];
  const held = await heldMonths(tx, companyId, { employeeId: { in: employeeIds }, holdsMonth: { in: needed } });
  const isWithOwner = (id: string) => (held.get(id) ?? []).some(({ ownerOnly }) => ownerOnly);
  const whose = ownerOf(type, people.map(({ id, name, payHiddenAt }) => ({ id, name, isHidden: payHiddenAt !== null, isWithOwner: isWithOwner(id) })), { isOwner: seesOwnersRuns(user), asked: asked.ownerOnly, month });
  if ('text' in whose) throw refusalOf(whose);
  if (isLeaver) await assertNoOther(tx, user, companyId, leaver);

  const { ownerOnly } = whose;
  const run = await tx.payrollRun.create({
    data: {
      companyId, type, method: 'FULL', ownerOnly, periodYear: month.getUTCFullYear(), periodMonth: month.getUTCMonth() + 1, lastDay, key, notes, createdById: user.id,
      people: { create: employeeIds.map((employeeId) => ({ employeeId, companyId })) },
    },
    select: { ...MADE, lastDay: true },
  });
  await recordHrChange(tx, user, { action: 'RUN_MADE', runId: run.id, ownerOnly, ...(isLeaver && { employeeId: leaver.id }), changes: aboutOther(run) });
  return { run, isNew: true };
}

/** One leaver run at a time. Another one can follow once the first is approved, such as for a gratuity. */
async function assertNoOther(tx: Tx, user: RequestUser, companyId: string, { id: employeeId, name }: { id: string; name: string }): Promise<void> {
  const other = await tx.payrollRun.findFirst({ where: { companyId, type: 'LEAVER', status: { in: ['DRAFT', 'REVIEW'] }, people: { some: { employeeId } } }, select: { id: true, ownerOnly: true } });
  if (!other) return;
  const isTold = !other.ownerOnly || seesOwnersRuns(user);
  throw new ConflictException({ message: isTold ? `There is already a leaver run for ${name}.` : 'Ask the Owner.', code: 'DUPLICATE_RECORD', ...(isTold && { details: { id: other.id } }) });
}
