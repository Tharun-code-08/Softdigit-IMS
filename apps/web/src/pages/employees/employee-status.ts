import type { BadgeProps } from '@/components/ui/badge';
import type { Employee } from '@/hooks/use-employees';

type Status = NonNullable<Employee['status']>;

export const EMPLOYEE_STATUS_LABEL: Record<Status, string> = { ACTIVE: 'Active', ON_NOTICE: 'On notice', EXITED: 'Exited' };

const VARIANT: Record<Status, BadgeProps['variant']> = { ACTIVE: 'success', ON_NOTICE: 'warning', EXITED: 'secondary' };
export const employeeStatusVariant = (status: Status) => VARIANT[status];
