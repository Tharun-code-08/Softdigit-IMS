import { DocumentsTab } from '../documents/DocumentsTab';
import { useHr } from '../api/hooks';
import { useMe } from '../me';
import { SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { useParam } from '../ui/use-param';

/**
 * The new tab "Documents" of an employee, on made-up people. `/hr/employees/:id` is connected already, so it waits here
 * until the server has it. Then it becomes a tab of `employees/EmployeePage.tsx`, and this page goes.
 */
export function EmployeeTabsPage() {
  const { today } = useMe();
  const employees = useHr('employees');
  const [employeeId, choose] = useParam('employee', 'EMP-00011');
  return (
    <Loaded query={employees}>
      {(list) => {
        const employee = list.find((entry) => entry.id === employeeId) ?? list[0];
        return (
          <>
            <PageHeader
              crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: employee.name }]}
              title={employee.name}
              subtitle={employee.id}
              actions={<SelectField label="Made-up employee" hideLabel value={employee.id} onChange={choose} options={list.map(({ id, name }) => ({ value: id, label: name }))} className="w-[280px]" />}
            />
            <DocumentsTab key={employee.id} employeeId={employee.id} name={employee.name} today={today} canChange />
          </>
        );
      }}
    </Loaded>
  );
}
