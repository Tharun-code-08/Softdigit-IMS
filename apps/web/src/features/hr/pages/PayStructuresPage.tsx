import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { formatDate, formatRupees } from '../data/dates';
import type { PayComponent, PayLine } from '../data/types';
import { Button, Card, EmptyState } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { PayrollTabs } from './shared';

const KIND = { earning: 'Earning', deduction: 'Deduction' } as const;

export function PayStructuresPage() {
  const employees = useHr('employees');
  const components = useHr('components');
  const [chosen, setChosen] = useParam('employee');
  const people = (employees.data ?? []).filter((employee) => employee.status !== 'archived');
  const employee = people.find((item) => item.id === chosen) ?? people[0];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Pay structures' }]}
        title="Pay structures"
        subtitle="What each person is paid and what is taken off, line by line."
      />
      <PayrollTabs />
      <Loaded query={employees}>
        {() => (employee ? (
          <>
            <SelectField label="Employee" value={employee.id} onChange={setChosen} options={people.map((item) => ({ value: item.id, label: `${item.name}, ${item.id}` }))} className="w-[360px]" />
            <Loaded query={components}>{(list) => <Structure key={employee.id} employeeId={employee.id} name={employee.name} components={list} />}</Loaded>
          </>
        ) : <EmptyState icon="people" title="No employees yet" body="Add an employee first, then set what they are paid." />)}
      </Loaded>
    </>
  );
}

function Structure({ employeeId, name, components }: { employeeId: string; name: string; components: PayComponent[] }) {
  const lines = useHr('payStructure', employeeId);
  const [removing, setRemoving] = useState<PayLine | null>(null);
  const of = (code: string) => components.find((component) => component.code === code);
  const columns: Column<PayLine>[] = [
    { key: 'component', header: 'Component', cell: (row) => of(row.code)?.name ?? row.code },
    { key: 'type', header: 'Type', width: 130, cell: (row) => <span className="text-hr-muted">{KIND[of(row.code)?.kind ?? 'deduction']}</span> },
    { key: 'amount', header: 'Amount', width: 140, right: true, cell: (row) => formatRupees(row.amount) },
    { key: 'from', header: 'From', width: 140, cell: (row) => <span className="text-hr-muted">{formatDate(row.from)}</span> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 100, right: true, cell: (row) => <Button look="tertiary" size="small" aria-label={`Remove ${of(row.code)?.name ?? row.code}`} onClick={() => setRemoving(row)}>Remove</Button> },
  ];
  return (
    <>
      <Loaded query={lines}>
        {(rows) => (rows.length
          ? <DataTable caption={`Pay lines of ${name}`} columns={columns} rows={rows} rowKey={(row) => row.code} />
          : <EmptyState icon="file" title="No pay lines yet" body={`${name} is skipped when payslips are built. Set the first line below.`} />)}
      </Loaded>
      <SetLineCard employeeId={employeeId} components={components} />
      {removing && <RemoveLineDialog employeeId={employeeId} name={name} line={removing} component={of(removing.code)?.name ?? removing.code} onClose={() => setRemoving(null)} />}
    </>
  );
}

function SetLineCard({ employeeId, components }: { employeeId: string; components: PayComponent[] }) {
  const save = useHrSave('setPayLine', { done: 'Pay line set' });
  const blank = { code: '', amount: '', from: '' };
  const [form, setForm] = useState(blank);
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Card className="p-5">
      <form noValidate onSubmit={(event) => { event.preventDefault(); save.mutate({ employeeId, ...form }, { onSuccess: () => setForm(blank) }); }}>
        <h2 className="hr-headline">Set a pay line</h2>
        <div className="mt-4 flex items-start gap-3">
          <SelectField label="Component" placeholder="Choose a component" value={form.code} onChange={(code) => set({ code })} options={components.filter((item) => !item.archived).map((item) => ({ value: item.code, label: item.name }))} className="flex-1" error={save.fieldError('code')} />
          <TextField label="Amount" inputMode="decimal" placeholder="0" value={form.amount} onChange={(amount) => set({ amount })} className="w-[180px]" error={save.fieldError('amount')} />
          <DateField label="From (optional)" placeholder="Today" value={form.from} onChange={(from) => set({ from })} className="w-[220px]" />
          <Button type="submit" className="mt-[25px]" busy={save.busy && 'Saving'} disabled={save.blocked}>Set pay line</Button>
        </div>
        <p className="hr-foot mt-4 text-hr-muted">A new line for a component replaces the earlier one from its start date.</p>
      </form>
    </Card>
  );
}

function RemoveLineDialog({ employeeId, name, line, component, onClose }: { employeeId: string; name: string; line: PayLine; component: string; onClose: () => void }) {
  const remove = useHrSave('removePayLine', { done: 'Pay line removed' });
  return (
    <Modal
      title={`Remove ${component}?`}
      subtitle={`${name}, ${formatRupees(line.amount)}`}
      busy={remove.busy}
      onClose={onClose}
      footer={<><CancelButton busy={remove.busy} onClick={onClose} /><Button look="danger" busy={remove.busy && 'Removing'} onClick={() => remove.mutate({ employeeId, code: line.code }, { onSuccess: onClose })}>Remove</Button></>}
    >
      <p className="hr-body">It is left out the next time payslips are built. Payslips that are already built do not change.</p>
    </Modal>
  );
}
