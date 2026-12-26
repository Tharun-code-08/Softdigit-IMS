import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';

/** Who may approve a run of the new payroll. No database here. */

/** Who says yes to a run: OWNER and OWNER_ALL nobody but the Owner, HR also somebody who works for HR. */
export type Approvers = 'OWNER' | 'HR' | 'OWNER_ALL';
/** Somebody who works for HR. `employeeIds`: their staff records, none for somebody who is not in the staff list; null: nobody has said which is theirs. */
export type HrLogin = { name: string; employeeIds: string[] | null };

/** Why this person may not approve a run; null: they may. `inRun`: the ids of everybody with a payslip in it. So nobody of HR approves their own pay. */
export function whyNotApprove({ role, isHr }: Pick<RequestUser, 'role' | 'isHr'>, approvers: Approvers, logins: readonly HrLogin[], inRun: ReadonlySet<string>): string | null {
  if (role === RoleName.OWNER) return null;
  if (approvers !== 'HR') return 'Only the Owner approves payroll here.';
  if (!isHr) return 'Only the Owner and HR approve payroll.';
  const unknown = logins.find(({ employeeIds }) => !employeeIds);
  if (unknown) return `Nobody has said which staff record belongs to ${unknown.name}, so only the Owner can approve this run.`;
  const isPaidHere = logins.some(({ employeeIds }) => employeeIds?.some((id) => inRun.has(id)));
  return isPaidHere ? 'The pay of somebody in HR is in this run, so only the Owner can approve it.' : null;
}
