import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import type { LineKind, PayComponent } from '../data/types';
import { Badge, Button, Card } from '../ui/basics';
import { Checkbox, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { PayrollTabs } from './shared';

const KIND_OPTIONS = [{ value: 'earning', label: 'Earning' }, { value: 'deduction', label: 'Deduction' }];

export function PayComponentsPage() {
  const components = useHr('components');
  const archive = useHrSave('setComponentArchived');
  const working = archive.busy ? archive.variables?.code : undefined;
  const columns: Column<PayComponent>[] = [
    { key: 'code', header: 'Code', width: 90, cell: (row) => row.code },
    { key: 'name', header: 'Name', cell: (row) => row.name },
    { key: 'type', header: 'Type', width: 130, cell: (row) => <span className="text-hr-muted">{row.kind === 'earning' ? 'Earning' : 'Deduction'}</span> },
    { key: 'statutory', header: 'Statutory', width: 110, cell: (row) => (row.statutory ? 'Yes' : 'No') },
    { key: 'status', header: 'Status', width: 130, cell: (row) => <Badge status={row.archived ? 'archived' : 'active'} /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 100, right: true,
      cell: (row) => {
        const label = row.archived ? 'Restore' : 'Archive';
        return <Button look="tertiary" size="small" disabled={working === row.code} aria-label={`${label} ${row.name}`} onClick={() => archive.mutate({ code: row.code, archived: !row.archived })}>{label}</Button>;
      },
    },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Components' }]}
        title="Components"
        subtitle="The earnings and deductions a pay structure can use."
      />
      <PayrollTabs />
      <Loaded query={components}>{(rows) => <DataTable caption="Pay components" columns={columns} rows={rows} rowKey={(row) => row.code} />}</Loaded>
      <AddComponentCard />
    </>
  );
}

function AddComponentCard() {
  const save = useHrSave('addComponent', { done: 'Component added' });
  const blank = { code: '', name: '', kind: 'earning' as LineKind, statutory: false };
  const [form, setForm] = useState(blank);
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Card className="p-5">
      <form noValidate onSubmit={(event) => { event.preventDefault(); save.mutate(form, { onSuccess: () => setForm(blank) }); }}>
        <h2 className="hr-headline">Add a component</h2>
        <div className="mt-4 flex items-start gap-3">
          <TextField label="Code" placeholder="BONUS" helper="Up to 20 characters." maxLength={20} value={form.code} onChange={(code) => set({ code: code.toUpperCase() })} className="w-[180px]" error={save.fieldError('code')} />
          <TextField label="Name" placeholder="Festival bonus" helper="Up to 100 characters." maxLength={100} value={form.name} onChange={(name) => set({ name })} className="flex-1" error={save.fieldError('name')} />
          <SelectField label="Type" value={form.kind} onChange={(kind) => set({ kind: kind as LineKind })} options={KIND_OPTIONS} className="w-[180px]" />
          <Button type="submit" className="mt-[25px]" busy={save.busy && 'Adding'} disabled={save.blocked}>Add component</Button>
        </div>
        <div className="mt-4"><Checkbox showLabel label="Statutory (PF, ESI, TDS…)" checked={form.statutory} onChange={(statutory) => set({ statutory })} /></div>
      </form>
    </Card>
  );
}
