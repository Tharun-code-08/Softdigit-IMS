import { HrEmployeeBank } from '@/components/hr/HrEmployeeBank';
import { HrEmployeePage } from '@/components/hr/HrEmployeePage';

/** Where the salary of one person goes, by their `id`. It says itself who sees what: bank details and pay are two rights. */
export default function HrEmployeeBankScreen() {
  return <HrEmployeePage>{(employee) => <HrEmployeeBank employee={employee} />}</HrEmployeePage>;
}
