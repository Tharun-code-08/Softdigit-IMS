import { HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrJobHistory } from '@/components/hr/HrJobHistory';

/** The job of one person, by their `id`, with the first and the last day. */
export default function HrEmployeeJobScreen() {
  return (
    <HrEmployeePage needs="employee:write" refused="The job history is for the people who may change staff records.">
      {(employee) => <HrJobHistory employee={employee} />}
    </HrEmployeePage>
  );
}
