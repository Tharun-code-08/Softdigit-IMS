import { RoleName } from '@prisma/client';
import type { HrRules } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import type { RuleValues } from '../../hr-settings/company-rules';

/** Who may send a run of the new payroll for review, and who may approve it. No database here. */

/** Besides the right to change pay. Whoever sends a run has seen every point of its check, so it takes everything that decides who is told of one. */
export const maySendForReview = (user: RequestUser, rules: HrRules): boolean => rules.mayChangePeople && holdsPermission(user.permissions ?? [], 'employee:private');

/** Somebody who works for HR. `employeeIds`: their staff records, none for somebody who is not in the staff list; null: nobody has said which is theirs. */
export type HrLogin = { name: string; employeeIds: string[] | null };

/** Why this person may not approve a run; null: they may. `inRun`: the ids of everybody with a payslip in it. So nobody of HR approves their own pay. */
export function whyNotApprove({ role, isHr }: Pick<RequestUser, 'role' | 'isHr'>, approvers: RuleValues['PAYROLL_APPROVAL'], logins: readonly HrLogin[], inRun: ReadonlySet<string>): string | null {
  if (role === RoleName.OWNER) return null;
  if (approvers !== 'HR') return 'Only the Owner approves payroll here.';
  if (!isHr) return 'Only the Owner and HR approve payroll.';
  const unknown = logins.find(({ employeeIds }) => !employeeIds);
  if (unknown) return `Nobody has said which staff record belongs to ${unknown.name}, so only the Owner can approve this run.`;
  const isPaidHere = logins.some(({ employeeIds }) => employeeIds?.some((id) => inRun.has(id)));
  return isPaidHere ? 'The pay of somebody in HR is in this run, so only the Owner can approve it.' : null;
}
