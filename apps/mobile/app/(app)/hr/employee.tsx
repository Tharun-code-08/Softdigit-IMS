import { HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrEmployeeRecord } from '@/components/hr/HrEmployeeRecord';

/** One staff record, by its `id`: its facts, and the way to everything else about the person. */
export default function HrEmployeeScreen() {
  return <HrEmployeePage>{(employee) => <HrEmployeeRecord employee={employee} />}</HrEmployeePage>;
}
