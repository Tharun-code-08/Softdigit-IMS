import type { Employee } from '@/hooks/use-employees';
import type { StatusName } from '../ui/status';

export const EMPLOYEE_STATUS = { ACTIVE: 'active', ON_NOTICE: 'notice', EXITED: 'exited' } as const satisfies Record<NonNullable<Employee['status']>, StatusName>;

export const EMPLOYEE_STATUSES = [{ value: 'ACTIVE', label: 'Active' }, { value: 'ON_NOTICE', label: 'On notice' }, { value: 'EXITED', label: 'Exited' }];

export const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full time' },
  { value: 'PART_TIME', label: 'Part time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
];

export const PAY_TYPES = [
  { value: 'MONTHLY', label: 'Per month' },
  { value: 'HOURLY', label: 'Per hour' },
];
