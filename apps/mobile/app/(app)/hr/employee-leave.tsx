import { HrEmployeeHead, HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { HrEmployeeLeave } from '@/components/hr/HrEmployeeLeave';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';

/** The leave of one person, by their `id`. */
export default function HrEmployeeLeaveScreen() {
  const { changePeople } = useHrRights();
  return (
    <HrEmployeePage needs="employee:write" refused="Leave is for the Owner and HR.">
      {(employee) => (
        <>
          <HrEmployeeHead employee={employee} isLink />
          {changePeople
            ? <HrEmployeeLeave employeeId={employee.id} name={employee.name} />
            : <EmptyState icon="lock-closed-outline" title="Leave is for the Owner and HR" message="Ask the Owner or HR when you need to know something about it." />}
        </>
      )}
    </HrEmployeePage>
  );
}
