import { useState } from 'react';
import { useCreateSalaryComponent, useSalaryComponents, useUpdateSalaryComponent, type SalaryComponent } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { Badge, Button, Card, EmptyState } from '../ui/basics';
import { Checkbox, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { ArchiveComponentDialog } from './ArchiveComponentDialog';
import { employeeCountOf } from './payroll-format';
import { PayrollTabs } from './PayrollTabs';
import { RenameComponentDialog } from './RenameComponentDialog';

const TYPES = [{ value: 'EARNING', label: 'Earning' }, { value: 'DEDUCTION', label: 'Deduction' }];

export function ComponentsPage() {
  const components = useSalaryComponents();
  const update = useUpdateSalaryComponent();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  /** Set when the server says people still have the component being archived. */
  const [inUse, setInUse] = useState<{ component: SalaryComponent; employeeCount: number | null } | null>(null);
  const [renaming, setRenaming] = useState<SalaryComponent | null>(null);

  async function toggle(component: SalaryComponent) {
    try {
      await update.mutateAsync({ id: component.id, payload: { isActive: !component.isActive } });
      showActionSuccess({ message: component.isActive ? 'Component archived' : 'Component restored' });
    } catch (err: unknown) {
      if (component.isActive && getApiErrorCode(err) === 'COMPONENT_IN_USE') {
        setInUse({ component, employeeCount: employeeCountOf(err) });
        return;
      }
      showActionError({ message: getApiErrorMessage(err, 'Could not change the component') });
    }
  }

  const columns: Column<SalaryComponent>[] = [
    { key: 'code', header: 'Code', width: 130, cell: (row) => row.code },
    { key: 'name', header: 'Name', cell: (row) => row.name },
    { key: 'type', header: 'Type', width: 130, cell: (row) => <span className="text-hr-muted">{row.type === 'EARNING' ? 'Earning' : 'Deduction'}</span> },
    { key: 'statutory', header: 'Statutory', width: 110, cell: (row) => (row.isStatutory ? 'Yes' : 'No') },
    { key: 'status', header: 'Status', width: 130, cell: (row) => <Badge status={row.isActive ? 'active' : 'archived'} /> },
    ...(canManage ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 190, right: true,
      cell: (row: SalaryComponent) => {
        const label = row.isActive ? 'Archive' : 'Restore';
        return (
          <span className="inline-flex">
            <Button look="tertiary" size="small" disabled={update.isPending} aria-label={`Rename ${row.name}`} onClick={() => setRenaming(row)}>Rename</Button>
            <Button look="tertiary" size="small" disabled={update.isPending} aria-label={`${label} ${row.name}`} onClick={() => void toggle(row)}>{label}</Button>
          </span>
        );
      },
    }] : []),
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Components' }]}
        title="Components"
        subtitle="The earnings and deductions a pay structure can use."
      />
      <PayrollTabs />
      <Loaded query={components}>
        {(rows) => (rows.length
          ? <DataTable caption="Pay components" columns={columns} rows={rows} rowKey={(row) => row.id} />
          : <EmptyState icon="file" title="No components yet" body={canManage ? 'Add basic pay, allowances and deductions below.' : 'They are listed here once somebody adds one.'} />)}
      </Loaded>
      {canManage && <AddComponentCard />}
      {inUse && <ArchiveComponentDialog {...inUse} onClose={() => setInUse(null)} />}
      {renaming && <RenameComponentDialog component={renaming} onClose={() => setRenaming(null)} />}
    </>
  );
}

const BLANK = { code: '', name: '', type: 'EARNING' as SalaryComponent['type'], isStatutory: false };

function AddComponentCard() {
  const create = useCreateSalaryComponent();
  const [draft, setDraft] = useState(BLANK);
  const [errors, setErrors] = useState<{ code?: string; name?: string }>({});
  const set = (patch: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...patch }));

  async function add() {
    const [code, name] = [draft.code.trim().toUpperCase(), draft.name.trim()];
    const found = { ...(code ? {} : { code: 'Type a code' }), ...(name ? {} : { name: 'Type a name' }) };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await create.mutateAsync({ ...draft, code, name });
      showActionSuccess({ message: 'Component added' });
      setDraft(BLANK);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not add the component') });
    }
  }

  return (
    <Card className="p-5">
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!create.isPending) void add(); }}>
        <h2 className="hr-headline">Add a component</h2>
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <TextField label="Code" placeholder="BONUS" helper="Up to 20 characters." maxLength={20} value={draft.code} onChange={(code) => set({ code: code.toUpperCase() })} className="w-[180px]" error={errors.code} />
          <TextField label="Name" placeholder="Festival bonus" helper="Up to 100 characters." maxLength={100} value={draft.name} onChange={(name) => set({ name })} className="min-w-[220px] flex-1" error={errors.name} />
          <SelectField label="Type" value={draft.type} onChange={(type) => set({ type: type as SalaryComponent['type'] })} options={TYPES} className="w-[180px]" />
          <Button type="submit" className="sm:mt-[25px]" busy={create.isPending && 'Adding'}>Add component</Button>
        </div>
        <div className="mt-4"><Checkbox showLabel label="Statutory (PF, ESI, TDS…)" checked={draft.isStatutory} onChange={(isStatutory) => set({ isStatutory })} /></div>
      </form>
    </Card>
  );
}
