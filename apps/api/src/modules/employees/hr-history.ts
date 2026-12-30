import { randomUUID } from 'node:crypto';
import type { HrOwnerAlertKind, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';

export type HrAction =
  | 'EMPLOYEE_ADDED' | 'EMPLOYEE_CHANGED' | 'NUMBER_SHOWN'
  | 'PAY_SET' | 'PAY_ENDED' | 'PAY_TAKEN_OUT' | 'COMPONENT_CHANGED'
  | 'PAY_HIDDEN' | 'PAY_SHOWN'
  | 'PAYSLIP_LINE_ADDED' | 'PAYSLIP_LINE_REMOVED'
  | PayslipAction
  | PayDueAction
  | PayReportAction
  | 'RUN_REVIEW' | 'RUN_APPROVED' | 'RUN_RETURNED' | 'RUN_PAID' | 'RUN_EXPORTED' | 'RUN_DELETED'
  // A run beside the monthly ones.
  | 'RUN_MADE'
  | PaySetupAction
  | PayRequestAction
  | 'PAY_OPENING_SET'
  | PayInputAction
  | OwedAction
  | PaymentAction
  | CoverAction
  | typeof TAX_LEFT
  | FactsAction
  | JobAction
  | AccountAction
  | AccountRequestAction
  | DocumentAction
  | StaffAction
  | LoginAction
  | RightsAction
  | NoticeAction
  | SetupAction
  | AttendanceAction
  | LeaveAction
  | PermissionAction
  | MonthAction;

/** What became of somebody's payslip of the new payroll. The changes name its month and its version. */
export type PayslipAction = 'PAYSLIP_RELEASED' | 'PAYSLIP_TAKEN_BACK' | 'PAYSLIP_DOWNLOADED' | 'PAYSLIP_EMAILED';

/** What was entered about a due for PF or ESI, and the files for it. The changes name the due and its month. */
export type PayDueAction = 'PAY_DUE_MOVED' | 'PAY_DUE_PAID' | 'PAY_DUE_PAYMENT_TAKEN_BACK' | 'PAY_DUE_FILE_MADE' | 'PAY_DUE_FILE_APPROVED' | 'PAY_DUE_LIST_MADE';

/** A report about pay that was taken out as a file. A line is about no one employee. */
export type PayReportAction = 'PAY_REPORT_EXPORTED';

/** What was entered for the new payroll, a pay part that was added there, and the start and its end. Only whoever sees pay reads these. */
export type PaySetupAction =
  | 'PAY_SETUP_CHANGED' | 'PAY_PLACE_ADDED' | 'PAY_PLACE_REMOVED' | 'PAY_PLACE_CONFIRMED' | 'PAY_SHOP_PLACE_SET' | 'PAY_PART_ADDED'
  | 'PAYROLL_STARTED' | 'PAYROLL_START_TAKEN_BACK' | 'PAY_ACCOUNT_SET';

/** What was typed for a person and a month of the new payroll. The changes begin with that month. */
export type PayInputAction = 'PAY_INPUT_ADDED' | 'PAY_INPUT_TAKEN_OUT';

/** What somebody owes: an advance with its plan, and what came back of a debt outside payroll or was given up. */
export type OwedAction = 'PAY_ADVANCE_GIVEN' | 'PAY_ADVANCE_CHANGED' | 'PAY_OWED_PAID_BACK' | 'PAY_OWED_CLOSED' | 'PAY_OWED_TAKEN_BACK';

/** What was done about the payment of a person from a run, and a bank file of the run. Never the account, and of a file no total. */
export const PAYMENT_STEPS = [
  'PAYMENT_HELD', 'PAYMENT_RELEASED', 'PAYMENT_CAME_BACK', 'PAYMENT_MISTAKE', 'PAYMENT_NOT_PAID', 'PAYMENT_BANK_REFUSED', 'PAYMENT_BANK_RETURNED', 'PAYMENT_BANK_CHECK',
] as const;
/** What the bank said, not a person. The one who released is told of it too: it is not their own change. */
export const BANK_SAYS: ReadonlySet<string> = new Set(['PAYMENT_BANK_REFUSED', 'PAYMENT_BANK_RETURNED', 'PAYMENT_BANK_CHECK'] satisfies (typeof PAYMENT_STEPS)[number][]);
export type PaymentAction = (typeof PAYMENT_STEPS)[number] | 'PAYMENT_PAID' | 'PAYMENT_FILE_MADE' | 'PAYMENT_SENT';
/** The number of a bank file that only the Owner knows of, also in a line that others read. */
export const OWNERS_FILES: readonly string[] = ['fileOwn', 'notPaidByOwn'];

/** Whether somebody is in PF or in ESI from a month on. The changes begin with that month. */
export type CoverAction = 'PAY_PF_SET' | 'PAY_ESI_SET' | 'PAY_TAX_SET';

/** Somebody else approved a payroll of this month, and only the Owner decides about the professional tax of a person in it. Nobody else reads the line. */
export const TAX_LEFT = 'PAY_TAX_LEFT';

/** What PF, ESI and the runs ask about a person. One of the facts is a disability, so only the Owner and HR read these. */
export type FactsAction = 'PERSON_FACTS_SET';

/** A change of pay that waits for the Owner, and the no of the Owner. The pay is as before; after a yes the change has a line of its own. */
export const PAY_REQUESTS = ['PAY_CHANGE_ASKED', 'PAY_CHANGE_REFUSED'] as const;
export type PayRequestAction = (typeof PAY_REQUESTS)[number];

/** Somebody's job from a day on, their joining day and their last day. */
export const JOB_ACTIONS = ['JOB_CHANGED', 'JOB_CHANGE_TAKEN_BACK', 'LAST_DAY_SET', 'LAST_DAY_TAKEN_BACK'] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

/** Another bank account or UPI ID from a day on. One that is typed into the record itself is EMPLOYEE_CHANGED. */
export const ACCOUNT_ACTIONS = ['BANK_ACCOUNT_SET', 'BANK_ACCOUNT_TAKEN_BACK'] as const;
export type AccountAction = (typeof ACCOUNT_ACTIONS)[number];

/** The same about an account as PayRequestAction. Apart from ACCOUNT_ACTIONS, because nothing about the person has changed. */
export const ACCOUNT_REQUESTS = ['BANK_CHANGE_ASKED', 'BANK_CHANGE_REFUSED', 'BANK_CHANGE_TAKEN_BACK'] as const;
export type AccountRequestAction = (typeof ACCOUNT_REQUESTS)[number];

/** The lines that ask the Owner for a yes, and change nothing. */
export const ASKS_OWNER = ['PAY_CHANGE_ASKED', 'BANK_CHANGE_ASKED'] as const satisfies readonly HrAction[];

/** The line of money that somebody was given and has not earned yet. */
export const GIVES_ADVANCE = 'PAY_ADVANCE_GIVEN' satisfies HrAction;

export const DOCUMENT_ACTIONS = ['DOCUMENT_ADDED', 'DOCUMENT_OPENED', 'DOCUMENT_DELETED'] as const;
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

/** What was taken out about the staff of the whole company. A line is about no one employee. */
export type StaffAction = 'STAFF_EXPORTED';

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

/**
 * What HR changed about the days of an employee. The changes of each day come after its date. Times are those of the clocks of
 * the company, as in "2026-12-24 08:58".
 */
export type AttendanceAction = 'CHECK_INS_ACCEPTED' | 'CHECK_INS_REJECTED' | 'DAY_ENDS_CONFIRMED' | 'DAYS_CORRECTED' | 'CORRECTION_UNDONE' | 'CORRECTION_KEPT'
  | 'DAY_KEPT' | 'REQUEST_APPROVED' | 'REQUEST_REJECTED' | 'EXTRA_TIME_CONFIRMED' | 'HOLIDAY_WORK_SET' | 'HOLIDAY_WORK_TAKEN_BACK'
  // The registered picture of the face check.
  | 'FACE_REGISTERED' | 'FACE_CONFIRMED' | 'FACE_ASKED_AGAIN';

/** What HR changed about leave. In a line about a leave type the first change names it; the others are about the days of an employee. */
export type LeaveAction = 'LEAVE_TYPE_ADDED' | 'LEAVE_TYPE_CHANGED' | 'LEAVE_TYPE_ARCHIVED' | 'LEAVE_OPENING_SET' | 'LEAVE_DAYS_ADJUSTED'
  | 'LEAVE_FILED' | 'LEAVE_APPROVED' | 'LEAVE_REJECTED' | 'LEAVE_RECORDED' | 'LEAVE_CHANGED' | 'LEAVE_CANCELLED' | 'LEAVE_COUNTED_AGAIN'
  // For everybody, and with the employee where HR chose another number than the rules give.
  | 'LEAVE_YEAR_CONFIRMED'
  // Unused days with a last pay, and `from` when that run went back.
  | 'LEAVE_PAID_OUT';

/** A month that was closed or opened again, for everybody or with the employee, and a day of a month that is paid. */
export type MonthAction = 'MONTH_LOCKED' | 'MONTH_REOPENED' | 'PAID_DAY_CHANGED' | 'PAID_DAY_TAKEN_BACK' | 'LOCKED_DAY_KEPT';

/** What became of a permission of an employee. */
export type PermissionAction = 'PERMISSION_FILED' | 'PERMISSION_APPROVED' | 'PERMISSION_REJECTED' | 'PERMISSION_RECORDED' | 'PERMISSION_CHANGED' | 'PERMISSION_CANCELLED' | 'PERMISSION_COUNTED_AGAIN';

export type HrChange = { field: string; from?: string | null; to?: string | null };

/** Where the salary goes: a change needs a fresh code, and the Owner is told of it. */
export const BANK_FIELDS = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'] as const;

/** What a line says about who works here. BACK: somebody who had left. STAYS: a last day that is taken back before it came. */
export type StaffStep = 'ADDED' | 'LEAVES' | 'STAYS' | 'BACK' | 'JOINING_DAY';

/** The lines about somebody's record and job. A shift or a pay part has fields of the same names. */
const ABOUT_WORK = new Set<string>(['EMPLOYEE_CHANGED', ...JOB_ACTIONS]);

export function staffSteps({ action, changes }: { action: string; changes: HrChange[] }): StaffStep[] {
  if (action === 'EMPLOYEE_ADDED') return ['ADDED'];
  if (!ABOUT_WORK.has(action)) return [];
  const change = (field: string) => changes.find((one) => one.field === field && (one.from || one.to));
  const [lastDay, status, isActive] = [change('exitDate'), change('status'), change('isActive')];
  const leaves = !!lastDay?.to || status?.to === 'EXITED' || isActive?.to === 'false';
  const isBack = !leaves && (status?.from === 'EXITED' || isActive?.to === 'true');
  const stays = !leaves && !isBack && !!lastDay;
  return [...(leaves ? (['LEAVES'] as const) : []), ...(isBack ? (['BACK'] as const) : []), ...(stays ? (['STAYS'] as const) : []), ...(change('joiningDate') ? (['JOINING_DAY'] as const) : [])];
}

/**
 * What the Owner is told of a line: other bank details, other pay, an advance, one of the first two that waits for a yes, or who works here and from when to when. What is typed
 * into the payslips of one month is not here, because the Owner sees it before approving the run.
 */
export function ownerAlertKinds({ action, changes }: { action: HrAction; changes: HrChange[] }): HrOwnerAlertKind[] {
  // Numbers are masked here, so another account can look like the one before: only "nothing, and still nothing" is no change.
  const has = (...fields: string[]) => changes.some(({ field, from, to }) => fields.includes(field) && (from || to));
  const isBank = (['EMPLOYEE_ADDED', 'EMPLOYEE_CHANGED', ...ACCOUNT_ACTIONS, 'BANK_CHANGE_ASKED'] as HrAction[]).includes(action) && has(...BANK_FIELDS);
  const isPay =
    (PAYMENT_STEPS as readonly HrAction[]).includes(action) ||
    action === 'PAY_SET' || action === 'PAY_ENDED' || action === 'PAY_TAKEN_OUT' || action === 'PAY_CHANGE_ASKED' || action === GIVES_ADVANCE || action === TAX_LEFT ||
    // Everybody new has a pay type, also without pay.
    (action === 'EMPLOYEE_ADDED' && has('basicSalary')) ||
    (action === 'EMPLOYEE_CHANGED' && has('basicSalary', 'payType')) ||
    // With a last day the part ends for everybody who has it. Without one nobody has it.
    (action === 'COMPONENT_CHANGED' && has('lastDay'));
  return [...(isBank ? (['BANK'] as const) : []), ...(isPay ? (['PAY'] as const) : []), ...(staffSteps({ action, changes }).length ? (['STAFF'] as const) : [])];
}

/** Who changed something. */
export type HrActor = Pick<RequestUser, 'id' | 'companyId' | 'isHr' | 'seesPay'>;

/** `ownerOnly`: nobody but the Owner ever reads the line. One about a run always says it, so that nobody forgets a run of the Owner's. */
type AboutRun = { runId: string; ownerOnly: boolean } | { runId?: undefined; ownerOnly?: boolean };

const alertsOf = (companyId: string, user: HrActor, entry: { action: HrAction; changes: HrChange[] }, changesPay = false) => {
  const kinds = ownerAlertKinds(entry);
  return (changesPay && !kinds.includes('PAY') ? [...kinds, 'PAY' as const] : kinds).map((kind) => ({ companyId, kind, marked: !!user.isHr || !!user.seesPay }));
};

/**
 * Keeps a change to staff, pay or the HR setup. In the same transaction as the change, so neither exists without the other. Salary
 * amounts belong here and not in the audit log: this table is read only by HR code, which checks payroll:read. Bank and
 * ID numbers must be masked by the caller. What the Owner has to be told is kept with it, for the job in hr-owner-alerts.
 * `byTime`: nobody did it now. A day came that was entered before, and the Owner was told of it then. `changesPay`: a pay part
 * counts in another way for people who have it, which its fields do not say. Answers the line.
 */
export async function recordHrChange(
  tx: Prisma.TransactionClient,
  user: HrActor,
  { byTime, changesPay, ...entry }: { action: HrAction; employeeId?: string; changes: HrChange[]; reason?: string; byTime?: boolean; changesPay?: boolean } & AboutRun,
) {
  const companyId = requireCompanyId(user as RequestUser);
  const alerts = byTime ? [] : alertsOf(companyId, user, entry, changesPay);
  return tx.hrHistory.create({ data: { ...entry, companyId, actorId: user.id, ...(alerts.length ? { alerts: { create: alerts } } : {}) } });
}

type OfPerson = { employeeId: string; changes: HrChange[] };
/** What was typed for a month, what became of a payslip and who is in a file for PF says of each person whether nobody but the Owner reads it: one change of inputs can be about people of both kinds. */
type ManyChanges = { reason?: string } & (
  | { action: PayInputAction | PayDueAction; runId?: undefined; ownerOnly?: undefined; people: (OfPerson & { ownerOnly: boolean })[] }
  | { action: PayslipAction; runId: string; ownerOnly?: undefined; people: (OfPerson & { ownerOnly: boolean })[] }
  | ({ action: Exclude<HrAction, PayInputAction | PayDueAction | PayslipAction>; people: (OfPerson & { ownerOnly?: undefined })[] } & AboutRun));

/** The same for one change to many employees, in few statements: a line for each of them, and what the Owner has to be told of it. */
export async function recordHrChanges(tx: Prisma.TransactionClient, user: HrActor, { action, reason, runId, ownerOnly, people }: ManyChanges) {
  const companyId = requireCompanyId(user as RequestUser);
  const lines = people.map((person) => ({ ...person, id: randomUUID(), action, reason, runId, ownerOnly: person.ownerOnly ?? ownerOnly, companyId, actorId: user.id }));
  await tx.hrHistory.createMany({ data: lines });
  const alerts = lines.flatMap((line) => alertsOf(companyId, user, line).map((alert) => ({ ...alert, historyId: line.id })));
  if (alerts.length) await tx.hrOwnerAlert.createMany({ data: alerts });
}

/**
 * The same for an employee's login. The person may do it alone, before they work in any company, so it takes ids and not
 * a request user. PHONE_APPROVED names the setting when that approved the phone and nobody pressed Approve. What the Owner
 * or HR did with a phone names the phone: `newPhone` when it waited for approval, else `phone`.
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
