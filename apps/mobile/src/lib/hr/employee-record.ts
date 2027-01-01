import { formatDate } from '@/lib/hr/dates';
import { dayPart, PRIVATE_FIELDS, wasShown } from '@/lib/hr/employee-form';
import { EMPLOYEE_STATUS, EMPLOYMENT_TYPES, RELATIVES } from '@/lib/hr/employee-status';
import type { Employee } from '@/lib/hr/employee-types';
import type { HrRights } from '@/lib/hr/hr-rights';
import { labelOf } from '@/lib/hr/job-text';
import type { StatusName } from '@/lib/hr/status-words';
import type { AuthUser } from '@/store/authStore';

/** One staff record: what it says, and what whoever is signed in may see and do there. The website's features/hr/employees/EmployeePage. */

/** What the server refuses on one's own record: the job only in a company with the settings of HR. */
export const ownRecordNote = (withJob: boolean) => `This is your own record. Only the Owner can change your ${withJob ? 'job, ' : ''}pay, bank details, ID numbers, dates, status and login.`;
export const OWN_JOB_NOTE = 'This is your own record. Only the Owner can change your job, your joining day and your last day.';
export const PAY_HIDDEN_NOTE = 'The pay of this person is hidden. Only the Owner sees and changes their pay, bank details, mobile number and login.';

export type RecordRights = {
  isOwn: boolean;
  /** The Owner has hidden the pay of this person from whoever is signed in. */
  isPayHidden: boolean;
  /** Holds the right to change staff records. An Admin can have it, and still may not edit in a company with an HR role. */
  canChange: boolean;
  canEdit: boolean;
  canSeePay: boolean;
  /** Bank details and ID numbers. A field the server left out is not an empty one: the page would say "None". */
  canSeeBank: boolean;
  /** What is hidden can be shown again also after the HR role was switched off. */
  canHidePay: boolean;
};

type Asking = Pick<HrRights, 'holds' | 'changePeople' | 'hasHrRole' | 'isOwnRecord'>;
type Login = Pick<AuthUser, 'id' | 'role'> | null;
/** Also by the login that is linked to the record: an older server does not name the own record. */
const isOwnOf = ({ id, user, userId }: Employee, { hasHrRole, isOwnRecord }: Asking, login: Login) =>
  isOwnRecord(id) || (hasHrRole && login !== null && login.role !== 'OWNER' && (user?.id ?? userId) === login.id);

/** `employee`: null for a new record. */
export function recordRights(employee: Employee | null, rights: Asking, login: Login): RecordRights {
  const { holds, changePeople, hasHrRole } = rights;
  const isOwner = login?.role === 'OWNER';
  const isPayHidden = !isOwner && employee?.payHidden === true;
  const canChange = holds('employee:write');
  return {
    isOwn: employee !== null && isOwnOf(employee, rights, login),
    isPayHidden,
    canChange,
    canEdit: canChange && changePeople,
    canSeePay: holds('payroll:read') && !isPayHidden,
    canSeeBank: holds('employee:private') && !isPayHidden && (employee === null || wasShown(employee, PRIVATE_FIELDS)),
    canHidePay: isOwner && (hasHrRole || employee?.payHidden === true),
  };
}

export const recordMarks = ({ status, isActive, payHidden }: Employee): StatusName[] => [
  EMPLOYEE_STATUS[status ?? 'ACTIVE'], ...(isActive ? [] : ['archived' as const]), ...(payHidden ? ['pay-hidden' as const] : []),
];

/** Also by a last day that is over, before the record says so. */
export const hasLeft = ({ status, isActive, exitDate }: Employee, today: string): boolean => status === 'EXITED' || !isActive || (!!exitDate && dayPart(exitDate) < today);

/** A fact by its name. What is empty says None. */
export type Fact = [label: string, value: string | null | undefined];
const day = (value: string | null | undefined) => (value ? formatDate(dayPart(value)) : undefined);

/** `canChange`: others see how to reach a colleague, and no more. `hasNewerParts`: the company has the newer parts of HR. */
export function personalFacts(employee: Employee, { canChange, hasNewerParts }: { canChange: boolean; hasNewerParts: boolean }): Fact[] {
  const relative = RELATIVES.find(({ value }) => value === employee.fatherOrHusband)?.label;
  return [
    ['Email', employee.email], ['Phone', employee.phone],
    ...(canChange ? [
      ['Date of birth', day(employee.dateOfBirth)], ['Gender', employee.gender],
      ...(hasNewerParts ? [[relative ? `${relative}'s name` : "Father's or husband's name", employee.fatherOrHusbandName]] satisfies Fact[] : []),
      ['Address', employee.address],
    ] satisfies Fact[] : []),
    ['Emergency contact', employee.emergencyContact],
  ];
}

export function jobFacts({ department, designation, employmentType, shop, reportsTo, joiningDate, exitDate, user }: Employee): Fact[] {
  return [
    ['Department', department?.name], ['Designation', designation],
    ['Employment type', employmentType && labelOf(EMPLOYMENT_TYPES, employmentType)], ['Work location', shop?.shopName],
    ['Reports to', reportsTo && `${reportsTo.name} (${reportsTo.employeeCode})`],
    ['Joining date', day(joiningDate)], ['Last working day', day(exitDate)],
    ['Linked login', user && [user.name, user.email && `(${user.email})`].filter(Boolean).join(' ')],
  ];
}

/** The server saves today only when somebody leaves with this step, not when they had left before. */
export function archiveText({ exitDate, status }: Employee): string {
  const lastDay = exitDate ? '' : status === 'EXITED'
    ? ' Set the last working day first, so payroll can pay the last month.'
    : ' Today will be saved as the last working day, and pay runs until then. If it was another day, set that one first.';
  return `The record moves to the archived rows and keeps its employee number.${lastDay}`;
}
export const clearLastDayText = ({ exitDate }: Employee) =>
  `The last working day is ${day(exitDate) ?? 'over'}. After it this person gets no pay and is not on the roster. If they go on working here, clear it and restore the record.`;

/** Takes a record out of the archive. Nobody is on notice without a last day. */
export const restoreBody = ({ status }: Employee, clearLastDay: boolean) =>
  ({ isActive: true, ...(clearLastDay ? { exitDate: null, ...(status === 'ON_NOTICE' ? { status: 'ACTIVE' } : {}) } : {}) });
