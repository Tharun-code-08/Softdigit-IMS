import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { orPayrollOff } from '@/lib/hr/switched-off';
import { openingAsked, type OpeningTotals, type PersonTotals } from '@/lib/hr/totals-form';

/** What people were paid before the first month of the new payroll. `month`: '' for the one of the company, or the one that Pay setup is about before the start. */

const FRESH_FOR = 5_000;
type Asked = { month: string; onlyMissing: boolean };
const fetchTotals = async (asked: Asked) => unwrapData<OpeningTotals>((await api.get('/payroll/opening-totals', { params: openingAsked(asked) })).data);

/** Null while the new payroll is switched off. Needs `payroll:read`. */
export const useOpeningTotals = (asked: Asked, enabled = true) => useQuery({ queryKey: hrKeys.payOpening(asked), enabled, staleTime: FRESH_FOR, queryFn: () => orPayrollOff(() => fetchTotals(asked)) });

/** The totals of one person as they are now, for "Reload" in their window. The server has them only together. */
export async function readPersonTotals(employeeId: string, firstMonth: string): Promise<PersonTotals> {
  const person = (await fetchTotals({ month: firstMonth, onlyMissing: false })).people.find(({ employee }) => employee.id === employeeId);
  if (!person) throw new Error('Nobody asks for the totals of this person any more. Close this and look at the list.');
  return person;
}
