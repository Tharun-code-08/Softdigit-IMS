import type { EmployeeStatus } from '@/lib/hr/employee-types';
import type { StatusName } from '@/lib/hr/status-words';

/** What a staff record can say, from the website's features/hr/employees/employee-status. */
export const EMPLOYEE_STATUS = { ACTIVE: 'active', ON_NOTICE: 'notice', EXITED: 'exited' } as const satisfies Record<EmployeeStatus, StatusName>;

export const EMPLOYEE_STATUSES = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ON_NOTICE', label: 'On notice' },
  { value: 'EXITED', label: 'Exited' },
] as const;

export const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full time' },
  { value: 'PART_TIME', label: 'Part time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
] as const;

export const GENDERS = ['Female', 'Male', 'Other'];

export const RELATIVES = [
  { value: 'FATHER', label: 'Father' },
  { value: 'HUSBAND', label: 'Husband' },
] as const;

/** Besides PAN and Aadhaar, which have fields of their own. */
export const OTHER_IDS = ['Voter ID', 'Driving licence', 'Passport', 'Other'];

export const PAY_TYPES = [
  { value: 'MONTHLY', label: 'Per month' },
  { value: 'HOURLY', label: 'Per hour' },
] as const;
