import { HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrEmployeeSalary } from '@/components/hr/HrEmployeeSalary';

/** What one person is paid, by their `id`, with PF, ESI and professional tax. `month`: the one for which the pay is missing, or that is asked about before the start. */
export default function HrEmployeeSalaryScreen() {
  return (
    <HrEmployeePage needs="payroll:read" refused="Pay is for the people who see salaries. The Owner says who sees them.">
      {(employee) => <HrEmployeeSalary employee={employee} />}
    </HrEmployeePage>
  );
}
