import { HrEmployeeHead, HrEmployeePage } from '@/components/hr/HrEmployeePage';
import { EMPLOYEE_PLACES } from '@/components/hr/HrEmployeePlaces';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrWebsite } from '@/lib/hr/open-page';

/** The leave of one person, by their `id`. */
export default function HrEmployeeLeaveScreen() {
  const { changePeople } = useHrRights();
  const Leave = EMPLOYEE_PLACES.leave;
  return (
    <HrEmployeePage needs="employee:write" refused="Leave is for the Owner and HR.">
      {(employee) => (
        <>
          <HrEmployeeHead employee={employee} isLink />
          {!changePeople ? <EmptyState icon="lock-closed-outline" title="Leave is for the Owner and HR" message="Ask the Owner or HR when you need to know something about it." /> : null}
          {changePeople && Leave ? <Leave employeeId={employee.id} name={employee.name} /> : null}
          {changePeople && !Leave ? (
            <HrSection title="Leave">
              <HrText>Balances and requests of this person are on the website for now.</HrText>
              <Button label="Open on the website" icon="open-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrWebsite(employeePath(employee.id, 'leave'))} />
            </HrSection>
          ) : null}
        </>
      )}
    </HrEmployeePage>
  );
}
