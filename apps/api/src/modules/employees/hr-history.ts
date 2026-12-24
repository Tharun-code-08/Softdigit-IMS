import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';

export type HrAction =
  | 'EMPLOYEE_ADDED' | 'EMPLOYEE_CHANGED' | 'NUMBER_SHOWN'
  | 'PAY_SET' | 'PAY_ENDED' | 'PAY_TAKEN_OUT' | 'COMPONENT_CHANGED'
  | 'PAY_HIDDEN' | 'PAY_SHOWN'
  | 'PAYSLIP_LINE_ADDED' | 'PAYSLIP_LINE_REMOVED'
  | 'RUN_REVIEW' | 'RUN_APPROVED' | 'RUN_RETURNED' | 'RUN_PAID' | 'RUN_EXPORTED'
  | JobAction
  | DocumentAction
  | LoginAction
  | RightsAction
  | NoticeAction
  | SetupAction;

/** Somebody's job from a day on, their joining day and their last day. */
export const JOB_ACTIONS = ['JOB_CHANGED', 'JOB_CHANGE_TAKEN_BACK', 'LAST_DAY_SET', 'LAST_DAY_TAKEN_BACK'] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

export const DOCUMENT_ACTIONS = ['DOCUMENT_ADDED', 'DOCUMENT_OPENED', 'DOCUMENT_DELETED'] as const;
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

/** What happened to somebody's login for the HR phone app, and to the phones they use it on. */
export type LoginAction =
  | 'LOGIN_INVITED' | 'LOGIN_NUMBER_CORRECTED' | 'LOGIN_INVITATION_CANCELLED' | 'LOGIN_CODE_SHOWN' | 'LOGIN_JOINED' | 'LOGIN_CODE_USED'
  | 'LOGIN_BLOCKED' | 'LOGIN_UNBLOCKED' | 'LOGIN_RESET' | 'LOGIN_CLOSED' | 'LOGIN_OPENED_AGAIN'
  | 'PHONE_NEW' | 'PHONE_APPROVED' | 'PHONE_SIGNED_OUT';

/** Who works for HR and who sees salaries, decided by the Owner. The one change names the login, or the invited email. */
export type RightsAction = 'HR_INVITED' | 'HR_INVITATION_CANCELLED' | 'HR_JOINED' | 'HR_GIVEN' | 'HR_TAKEN' | 'SALARIES_ALLOWED' | 'SALARIES_REFUSED';

/** What a person said about the privacy notice on paper, and the end of their yes for the bank account, also from the app. */
export type NoticeAction = 'NOTICE_ON_PAPER' | 'BANK_YES_ON_PAPER' | 'BANK_YES_ENDED';

/**
 * What was changed for shops, shifts, holidays, the roster, the way of checking in, the settings, the departments and the
 * privacy notice. A line of the roster or of checking in is about its employee; in the others the first change names the thing.
 */
export type SetupAction =
  | 'SHOP_RULES_CHANGED'
  | 'SHIFT_ADDED' | 'SHIFT_RENAMED' | 'SHIFT_TIMES_CHANGED' | 'SHIFT_CHANGE_TAKEN_BACK' | 'SHIFT_ARCHIVED' | 'SHIFT_RESTORED'
  | 'HOLIDAY_ADDED' | 'HOLIDAY_CHANGED' | 'HOLIDAY_REMOVED'
  | 'USUAL_SHIFT_SET' | 'USUAL_SHIFT_TAKEN_BACK' | 'ROSTER_DAYS_CHANGED'
  | 'CHECK_IN_RULE_SET' | 'CHECK_IN_RULE_TAKEN_BACK'
  | 'SETTING_SET' | 'SETTING_TAKEN_BACK'
  | 'DEPARTMENT_ADDED' | 'DEPARTMENT_CHANGED'
  | 'NOTICE_PUBLISHED' | 'NOTICE_TAKEN_BACK';

export type HrChange = { field: string; from?: string | null; to?: string | null };

/**
 * Keeps a change to staff, pay or the HR setup. In the same transaction as the change, so neither exists without the other. Salary
 * amounts belong here and not in the audit log: this table is read only by HR code, which checks payroll:read. Bank and
 * ID numbers must be masked by the caller.
 */
export async function recordHrChange(
  tx: Prisma.TransactionClient,
  user: Pick<RequestUser, 'id' | 'companyId'>,
  entry: { action: HrAction; employeeId?: string; runId?: string; changes: HrChange[]; reason?: string },
) {
  await tx.hrHistory.create({ data: { ...entry, companyId: requireCompanyId(user as RequestUser), actorId: user.id } });
}

/** The same for one change to many employees: a line for each of them. */
export async function recordHrChanges(
  tx: Prisma.TransactionClient,
  user: RequestUser,
  { action, reason, people }: { action: HrAction; reason?: string; people: { employeeId: string; changes: HrChange[] }[] },
) {
  const companyId = requireCompanyId(user);
  await tx.hrHistory.createMany({ data: people.map((person) => ({ ...person, action, reason, companyId, actorId: user.id })) });
}

/**
 * The same for an employee's login. The person may do it alone, before they work in any company, so it takes ids and not
 * a request user. PHONE_APPROVED names the setting when that approved the phone and nobody pressed Approve.
 */
export async function recordLoginEvent(tx: Pick<Prisma.TransactionClient, 'hrHistory'>, entry: { companyId: string; actorId: string; employeeId: string; action: LoginAction; changes?: HrChange[]; reason?: string }) {
  await tx.hrHistory.create({ data: { changes: [], ...entry } });
}

const asText = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
};

/** The named fields that differ between two versions of a record. */
export function changedFields<T extends object>(before: Partial<T>, after: Partial<T>, fields: readonly (keyof T & string)[]): HrChange[] {
  return fields.flatMap((field) => {
    const [from, to] = [asText(before[field]), asText(after[field])];
    return from === to ? [] : [{ field, from, to }];
  });
}
