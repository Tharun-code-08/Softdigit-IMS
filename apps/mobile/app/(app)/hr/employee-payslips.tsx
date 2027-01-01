import { HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrEmployeePayslips } from '@/components/hr/HrEmployeePayslips';

/** The payslips that one person was given, by their `id`. */
export default function HrEmployeePayslipsScreen() {
  return (
    <HrEmployeePage needs="payroll:read" refused="Payslips are for the people who see salaries. The Owner says who sees them.">
      {(employee) => <HrEmployeePayslips employee={employee} />}
    </HrEmployeePage>
  );
}
