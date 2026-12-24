import { DocumentsTab } from '../documents/DocumentsTab';
import { useHr } from '../api/hooks';
import { JobHistoryTab } from '../job/JobHistoryTab';
import { useMe } from '../me';
import { SelectField } from '../ui/fields';
import { Loaded, PageHeader, Segmented } from '../ui/page';
import { useParam } from '../ui/use-param';

const TABS = ['Job history', 'Documents'] as const;

/**
 * The two new tabs of an employee, on made-up people. `/hr/employees/:id` is connected already, so they wait here until
 * the server has them. Then they become tabs of `employees/EmployeePage.tsx`, and this page goes.
 */
export function EmployeeTabsPage() {
  const { today } = useMe();
  const employees = useHr('employees');
  const [employeeId, choose] = useParam('employee', 'EMP-00011');
  const [tab, setTab] = useParam('tab', TABS[0]);
  return (
    <Loaded query={employees}>
      {(list) => {
        const employee = list.find((entry) => entry.id === employeeId) ?? list[0];
        const props = { employeeId: employee.id, name: employee.name, today };
        return (
          <>
            <PageHeader
              crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: employee.name }]}
              title={employee.name}
              subtitle={employee.id}
              actions={<SelectField label="Made-up employee" hideLabel value={employee.id} onChange={choose} options={list.map(({ id, name }) => ({ value: id, label: name }))} className="w-[280px]" />}
            />
            <Segmented label={employee.name} value={tab === TABS[1] ? TABS[1] : TABS[0]} onChange={setTab} options={TABS} />
            {tab === TABS[1] ? <DocumentsTab key={employee.id} {...props} canChange /> : <JobHistoryTab key={employee.id} {...props} />}
          </>
        );
      }}
    </Loaded>
  );
}
