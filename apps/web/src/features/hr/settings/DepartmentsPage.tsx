import { useState } from 'react';
import { useEmployeeDepartments, useSaveDepartment, type Department } from '@/hooks/use-employees';
import { refusalCode } from '@/hooks/use-hr-settings';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { useHrCan } from '../door/use-hr-can';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Badge, Banner, Button, EmptyState } from '../ui/basics';
import { CancelButton, Modal, RowMenu, type MenuItem } from '../ui/dialogs';
import { Checkbox, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { SettingsTabs } from './SettingsTabs';

export function DepartmentsPage() {
  const departments = useEmployeeDepartments();
  const save = useSaveDepartment();
  const { changePeople } = useHrCan();
  const [archived, setArchived] = useParam('archived');
  const [editing, setEditing] = useState<Department | 'new' | null>(null);

  async function setInArchive({ id, version }: Department, next: boolean) {
    try {
      await save.mutateAsync({ id, version, archived: next });
      showActionSuccess({ message: next ? 'Department archived' : 'Department restored' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not change the department') });
    }
  }
  const menu = (department: Department): MenuItem[] => [
    { label: 'Edit', icon: 'edit', onSelect: () => setEditing(department) },
    department.isActive
      ? { label: 'Archive', icon: 'minus', danger: true, onSelect: () => void setInArchive(department, true) }
      : { label: 'Restore', icon: 'refresh', onSelect: () => void setInArchive(department, false) },
  ];
  const columns: Column<Department>[] = [
    { key: 'name', header: 'Department', sortBy: ({ name }) => name, cell: ({ name, isActive }) => <span className="flex flex-wrap items-center gap-3">{name}{!isActive && <Badge status="archived" />}</span> },
    { key: 'code', header: 'Code', width: 130, cell: ({ code }) => code || 'None' },
    { key: 'people', header: 'Work here today', width: 150, cell: ({ people }) => people ?? 0 },
    ...(changePeople ? [{ key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row: Department) => <RowMenu name={row.name} items={menu(row)} /> }] : []),
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Settings', to: '/hr/settings/company' }, { label: 'Departments' }]}
        title="Departments"
        subtitle="A new name shows everywhere, also in old records. Nothing is deleted: what you no longer use goes to the archive."
        actions={changePeople && <Button icon="plus" onClick={() => setEditing('new')}>Add department</Button>}
      />
      <SettingsTabs />
      <Loaded query={departments}>
        {(all) => {
          const rows = all.filter(({ isActive }) => archived || isActive);
          return (
            <>
              {all.some(({ isActive }) => !isActive) && <Checkbox showLabel label="Show archived departments" checked={Boolean(archived)} onChange={(on) => setArchived(on ? 'yes' : null)} />}
              {rows.length
                ? <DataTable caption="Departments" columns={columns} rows={rows} rowKey={({ id }) => id} />
                : <EmptyState icon="people" title={all.length ? 'No departments in use' : 'No departments yet'} body={changePeople ? 'Add one, then choose it on the staff record.' : 'They are listed here once somebody adds one.'} />}
            </>
          );
        }}
      </Loaded>
      {editing && <DepartmentDialog department={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function DepartmentDialog({ department, onClose }: { department: Department | null; onClose: () => void }) {
  const save = useSaveDepartment();
  const [name, setName] = useState(department?.name ?? '');
  const [code, setCode] = useState(department?.code ?? '');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    const fields: Record<string, string> = name.trim() ? {} : { name: 'Give the department a name.' };
    setProblem({ fields, window: '' });
    if (fields.name) return;
    try {
      await save.mutateAsync({ id: department?.id, version: department?.version, name: name.trim(), code: code.trim() || null });
      showActionSuccess({ message: department ? 'Department saved' : 'Department added' });
      onClose();
    } catch (err: unknown) {
      const refused = saveProblem(err, ['name', 'code']);
      // Adding a name that is taken does not say which field it is about.
      setProblem(refusalCode(err) === 'DUPLICATE_RECORD' ? { fields: { name: refused.window }, window: '' } : refused);
    }
  }
  return (
    <Modal
      title={department ? 'Edit department' : 'Add department'}
      subtitle={department?.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>{department ? 'Save' : 'Add department'}</Button></>}
    >
      <TextField label="Name" placeholder="Enter a name" autoComplete="off" autoFocus maxLength={100} value={name} onChange={setName} error={problem.fields.name} />
      <TextField label="Short code" helper="Only if you use one, such as OPS." autoComplete="off" maxLength={20} value={code} onChange={setCode} error={problem.fields.code} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
