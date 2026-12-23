import { formatDate } from '@/pages/accounting/format-date';
import type { HrHistoryLine } from '@/hooks/use-hr-history';

const ACTIONS: Record<string, string> = {
  EMPLOYEE_ADDED: 'Employee added',
  EMPLOYEE_CHANGED: 'Details changed',
  NUMBER_SHOWN: 'Full number shown',
  LOGIN_INVITED: 'Invited to the phone app',
  LOGIN_NUMBER_CORRECTED: 'Mobile number of the login corrected',
  LOGIN_INVITATION_CANCELLED: 'Invitation cancelled',
  LOGIN_CODE_SHOWN: 'One-time code shown',
  LOGIN_JOINED: 'Joined the phone app',
  LOGIN_CODE_USED: 'Signed in with a one-time code',
  LOGIN_BLOCKED: 'Login blocked',
  LOGIN_UNBLOCKED: 'Login unblocked',
  LOGIN_RESET: 'Login reset',
  PHONE_NEW: 'New phone used',
  PHONE_APPROVED: 'Phone approved',
  PHONE_SIGNED_OUT: 'Phone signed out',
  PAY_SET: 'Pay line set',
  PAY_ENDED: 'Pay line ended',
  PAY_TAKEN_OUT: 'Pay line taken out',
  COMPONENT_CHANGED: 'Salary component changed',
  PAYSLIP_LINE_ADDED: 'Line added to a payslip',
  PAYSLIP_LINE_REMOVED: 'Line removed from a payslip',
  RUN_REVIEW: 'Payroll run sent for review',
  RUN_APPROVED: 'Payroll run approved',
  RUN_RETURNED: 'Payroll run sent back',
  RUN_PAID: 'Payroll run paid',
};

const FIELDS: Record<string, string> = {
  employeeCode: 'Employee number', name: 'Name', email: 'Email', phone: 'Phone', dateOfBirth: 'Date of birth', gender: 'Gender',
  address: 'Address', emergencyContact: 'Emergency contact', departmentId: 'Department', designation: 'Designation', employmentType: 'Employment type',
  joiningDate: 'Joining date', exitDate: 'Last working day', status: 'Status', reportsToId: 'Reports to', shopId: 'Work location', userId: 'Linked login',
  payType: 'Pay basis', basicSalary: 'Basic pay', bankAccountName: 'Bank account holder', bankAccountNumber: 'Account number', bankIfsc: 'IFSC code',
  upiId: 'UPI id', idProofType: 'ID type', idProofNumber: 'ID number', notes: 'Notes', isActive: 'Record',
};

const VALUES: Record<string, Record<string, string>> = {
  isActive: { true: 'Active', false: 'Archived' },
  status: { ACTIVE: 'Active', ON_NOTICE: 'On notice', EXITED: 'Exited' },
  payType: { MONTHLY: 'Per month', HOURLY: 'Per hour' },
  employmentType: { FULL_TIME: 'Full time', PART_TIME: 'Part time', CONTRACT: 'Contract', INTERN: 'Intern' },
};
const DATES = new Set(['dateOfBirth', 'joiningDate', 'exitDate']);

/** "netTotal" to "Net total": a field of payroll that has no name of its own above. */
const spelledOut = (key: string) => {
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const actionText = (action: string) => ACTIONS[action] ?? spelledOut(action);
export const fieldText = (field: string) => FIELDS[field] ?? spelledOut(field);

export function valueText(field: string, value: string | null): string {
  if (value === null || value === '') return 'empty';
  if (DATES.has(field) && /^\d{4}-\d{2}-\d{2}/.test(value)) return formatDate(value);
  return VALUES[field]?.[value] ?? value;
}

/** One change in words. A number that was only shown has no old or new value. */
export function changeText({ field, from, to }: HrHistoryLine['changes'][number]): string {
  if (from === null && to === null) return fieldText(field);
  if (from === null) return `${fieldText(field)}: ${valueText(field, to)}`;
  return `${fieldText(field)}: ${valueText(field, from)} → ${valueText(field, to)}`;
}
