import { useState } from 'react';
import { HrSheet } from '@/components/hr/HrSheet';
import { HrShopField } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import type { useDepartments } from '@/hooks/use-hr-employees';
import { ROWS, type EmployeesAsked } from '@/lib/hr/employee-list';
import { EMPLOYEE_STATUSES } from '@/lib/hr/employee-status';

type Shown = Pick<EmployeesAsked, 'status' | 'department' | 'shop' | 'rows'>;

/** Which people the list shows. Nothing is asked before "Show" is pressed. */
export function HrEmployeeFilterSheet({ asked, departments, onShow, onClose }: { asked: Shown; departments: ReturnType<typeof useDepartments>; onShow: (shown: Shown) => void; onClose: () => void }) {
  const [status, setStatus] = useState<string>(asked.status ?? '');
  const [department, setDepartment] = useState(asked.department ?? '');
  const [shop, setShop] = useState(asked.shop ?? '');
  const [rows, setRows] = useState<string>(asked.rows ?? '');

  function show(shown: Shown) {
    onShow(shown);
    onClose();
  }

  return (
    <HrSheet
      title="Filter the employees"
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({})} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button
            label="Show"
            size="sm"
            fullWidth={false}
            onPress={() => show({ status: EMPLOYEE_STATUSES.find(({ value }) => value === status)?.value, department: department || undefined, shop: shop || undefined, rows: rows === 'inactive' || rows === 'all' ? rows : undefined })}
          />
        </>
      }
    >
      <SelectField label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'Any status' }, ...EMPLOYEE_STATUSES]} />
      {/* Also those in the archive: somebody can still be in one. */}
      <SelectField label="Department" value={department} onChange={setDepartment} options={[{ value: '', label: 'All departments' }, ...(departments.data ?? []).map(({ id, name }) => ({ value: id, label: name }))]} />
      {departments.isError && !departments.data ? <StaleNotice message="Could not load the list of departments." onRetry={() => void departments.refetch()} /> : null}
      {/* Not HrShopFilter: the server finds nobody by having no shop. */}
      <HrShopField area="employees" none="All shops" value={shop} onChange={setShop} />
      <SelectField label="Rows" value={rows} onChange={setRows} options={ROWS} />
    </HrSheet>
  );
}
