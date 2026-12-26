import type { Prisma } from '@prisma/client';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import type { HrRules } from '../../../common/auth/hr-office.service';
import { lockEmployee } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { bringAccountsUpToDate, loadLines } from '../../employees/account-store';
import { noVaultKey } from '../../employees/employee-secrets';
import { type AccountAction, type HrActor, type HrChange, recordHrChange } from '../../employees/hr-history';
import { lastChange } from '../../employees/last-change';
import { noEmployee } from '../../hr-job/job-refusals';
import type { By } from '../../hr-job/job-state';
import type { Who } from '../../hr-job/job-store';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';

export type AccountLines = Awaited<ReturnType<typeof loadLines>>;
export type AccountStep = { tx: Prisma.TransactionClient; who: Who; lines: AccountLines; today: Date; by: By };
/** What the history keeps. Null: nothing is different, and then nothing is written. */
export type AccountDone = { action: AccountAction; changes: HrChange[] } | null;
/** `user`: whose rights count. `actor`: who changes the account. `version`: the one the page was opened with; undefined: there was no page. */
type Changer = { user: RequestUser; rules: HrRules; actor: HrActor; version: number | undefined };

/** Changes an account or a UPI ID of one person, with the person locked and up to date, and writes the history. */
export async function changeAccounts(tx: Prisma.TransactionClient, who: Who, { user, rules, actor, version }: Changer, work: (step: AccountStep) => Promise<AccountDone>): Promise<AccountDone> {
  const { companyId, employeeId } = who;
  const person = await lockEmployee(tx, companyId, employeeId);
  if (!person) throw noEmployee();
  assertPayShown(user, person);
  rules.assertNotOwn(person);
  const now = new Date();
  const today = await companyToday(tx, companyId, now);
  // Again under the lock: midnight can have come since, or another change.
  await bringAccountsUpToDate(tx, who, today, { id: null, now });
  const { recordVersion, bankAccountNumber } = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { recordVersion: true, bankAccountNumber: true } });
  if (version !== recordVersion) await assertUnchanged(tx, version, { version: recordVersion, ...(await lastChange(tx, who)) });
  // A number that is not encrypted yet has no line, so another account would take its place without a trace.
  if (bankAccountNumber) throw noVaultKey();
  const change = await work({ tx, who, lines: await loadLines(tx, who), today, by: { id: actor.id, now } });
  if (!change) return null;
  await tx.employee.update({ where: { id: employeeId }, data: { recordVersion: { increment: 1 }, updatedById: actor.id }, select: { id: true } });
  await recordHrChange(tx, actor, { ...change, employeeId });
  return change;
}
