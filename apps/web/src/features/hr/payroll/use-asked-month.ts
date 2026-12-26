import { useState } from 'react';
import { useParam } from '../ui/use-param';
import { companyToday } from './payroll-format';
import { firstMonths } from './setup/setup-text';

/**
 * The month in the address (`?month=2027-01`) that the pages of the new payroll are about before its start. '' without one,
 * for a month that it cannot start with, and after the start: from then on its first month counts.
 */
export function useAskedMonth(firstMonth: string | null) {
  const [months] = useState(() => firstMonths(companyToday()));
  const [month, setMonth] = useParam('month');
  return { months, asked: !firstMonth && months.some(({ value }) => value === month) ? month : '', setMonth };
}
