import { HrEmployeeLogin } from '@/components/hr/HrEmployeeLogin';
import { HrEmployeePage } from '@/components/hr/HrEmployeePage';

/** The login of one person for the HR phone app, by their `id`, their phones, and how they check in. */
export default function HrEmployeeLoginScreen() {
  return <HrEmployeePage>{(employee) => <HrEmployeeLogin employee={employee} />}</HrEmployeePage>;
}
