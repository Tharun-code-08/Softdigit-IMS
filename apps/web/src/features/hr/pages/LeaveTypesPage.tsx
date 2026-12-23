import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import type { LeaveType, OverLimit } from '../data/types';
import { Button } from '../ui/basics';
import { CancelButton, Drawer, RowMenu } from '../ui/dialogs';
import { ChoiceCards, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { LeaveTabs } from './shared';

const OVER: Record<OverLimit, string> = { unpaid: 'Record the extra days as leave without pay', refuse: 'Refuse the request', none: 'Not needed' };

export function LeaveTypesPage() {
  const types = useHr('leaveTypes');
  const [edit, setEdit] = useParam('edit');
  const columns: Column<LeaveType>[] = [
    { key: 'name', header: 'Leave type', sortBy: (row) => row.name, cell: (row) => row.name },
    { key: 'days', header: 'Days a year', width: 120, cell: (row) => row.days ?? 'No limit' },
    { key: 'over', header: 'When the balance runs out', width: 330, cell: (row) => <span className="text-hr-muted">{OVER[row.whenOver]}</span> },
    { key: 'people', header: 'People', width: 90, cell: (row) => row.people },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row) => <RowMenu name={row.name} items={[{ label: 'Edit', icon: 'edit', onSelect: () => setEdit(row.id) }]} /> },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave and permission', to: '/hr/leave' }, { label: 'Leave types' }]}
        title="Leave types"
        subtitle="How many days a year each type gives, and what the server does when the balance runs out."
        actions={<Button icon="plus" onClick={() => setEdit('new')}>Add leave type</Button>}
      />
      <LeaveTabs />
      <Loaded query={types}>
        {(rows) => (
          <>
            <DataTable caption="Leave types" columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={(row) => setEdit(row.id)} />
            {edit && <LeaveTypeDrawer key={edit} type={rows.find((row) => row.id === edit)} onClose={() => setEdit(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

function LeaveTypeDrawer({ type, onClose }: { type: LeaveType | undefined; onClose: () => void }) {
  const save = useHrSave('saveLeaveType', { done: 'Leave type saved' });
  const [form, setForm] = useState({ name: type?.name ?? '', days: type?.days ? String(type.days) : '', whenOver: type?.whenOver ?? ('unpaid' as OverLimit) });
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  const unlimited = type?.whenOver === 'none';
  return (
    <Drawer
      title={type?.name ?? 'Add leave type'}
      subtitle="Leave type"
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => save.mutate({ id: type?.id, ...form }, { onSuccess: onClose })}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Saving'} disabled={save.blocked}>{type ? 'Save' : 'Add leave type'}</Button></>}
    >
      <TextField label="Name" placeholder="Enter a name" value={form.name} onChange={(name) => set({ name })} error={save.fieldError('name')} />
      {unlimited
        ? <TextField label="Days a year" readOnly value="No limit" helper="Leave without pay has no balance to run out." />
        : (
          <>
            <TextField label="Days a year" inputMode="decimal" placeholder="12" value={form.days} onChange={(days) => set({ days })} helper="Given on 1 January. Half days are allowed: 0.5." error={save.fieldError('days')} />
            <ChoiceCards
              legend="When someone asks for more days than they have"
              value={form.whenOver}
              onChange={(whenOver) => set({ whenOver })}
              choices={[
                { value: 'unpaid', title: OVER.unpaid, body: 'The request goes ahead. The app shows the extra days before it is sent.' },
                { value: 'refuse', title: OVER.refuse, body: 'The app says the balance is too low.' },
              ]}
            />
          </>
        )}
    </Drawer>
  );
}
