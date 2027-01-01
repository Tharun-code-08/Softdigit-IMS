import { HrEmployeeHead, HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrEmployeeLeave } from '@/components/hr/HrEmployeeLeave';

/** The leave of one person, by their `id`. */
export default function HrEmployeeLeaveScreen() {
  return (
    <HrEmployeePage needs="employee:write" refused="Leave is for the Owner and HR.">
      {(employee) => (
        <>
          <HrEmployeeHead employee={employee} isLink />
          <HrEmployeeLeave employeeId={employee.id} name={employee.name} />
        </>
      )}
    </HrEmployeePage>
  );
}
