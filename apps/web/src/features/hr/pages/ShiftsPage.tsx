import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { isTime } from '../data/dates';
import type { Shift } from '../data/types';
import { Banner, Button, EmptyState } from '../ui/basics';
import { CancelButton, Modal, RowMenu } from '../ui/dialogs';
import { TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from './shared';

/** Both times are written as HH:MM, so an earlier end means the next day. */
const isOvernight = (starts: string, ends: string) => isTime(starts) && isTime(ends) && ends < starts;

export function ShiftsPage() {
  const shifts = useHr('shifts');
  const [edit, setEdit] = useParam('edit');
  const columns: Column<Shift & { people: number }>[] = [
    { key: 'name', header: 'Shift', sortBy: (row) => row.name, cell: (row) => row.name },
    { key: 'starts', header: 'Starts', width: 120, cell: (row) => row.starts },
    { key: 'ends', header: 'Ends', width: 160, cell: (row) => (isOvernight(row.starts, row.ends) ? `${row.ends}, next day` : row.ends) },
    { key: 'people', header: 'People', width: 100, cell: (row) => row.people },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row) => <RowMenu name={row.name} items={[{ label: 'Edit', icon: 'edit', onSelect: () => setEdit(row.id) }]} /> },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Shifts' }]}
        title="Shifts"
        subtitle="Start and end times, in the company’s time zone."
        actions={<Button icon="plus" onClick={() => setEdit('new')}>Add shift</Button>}
      />
      <RosterTabs />
      <Loaded query={shifts}>
        {(rows) => (
          <>
            {rows.length ? <DataTable caption="Shifts" columns={columns} rows={rows} rowKey={(row) => row.id} /> : <EmptyState icon="clock" title="No shifts yet" body="Add the first shift, then assign it on the roster." />}
            {edit && <ShiftDialog key={edit} shift={rows.find((row) => row.id === edit)} onClose={() => setEdit(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

function ShiftDialog({ shift, onClose }: { shift: Shift | undefined; onClose: () => void }) {
  const save = useHrSave('saveShift', { done: 'Shift saved' });
  const [form, setForm] = useState({ name: shift?.name ?? '', starts: shift?.starts ?? '', ends: shift?.ends ?? '' });
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (value: string) => { save.reset(); setForm((now) => ({ ...now, [key]: value })); },
    error: save.fieldError(key),
  });
  const overnight = isOvernight(form.starts, form.ends);
  return (
    <Modal
      title={shift ? 'Edit shift' : 'Add shift'}
      subtitle="Used by every shop"
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => save.mutate({ id: shift?.id, ...form }, { onSuccess: onClose })}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Saving'} disabled={save.blocked}>{shift ? 'Save' : 'Add shift'}</Button></>}
    >
      <TextField label="Name" placeholder="Enter a name" {...field('name')} />
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Starts" trailing="clock" inputMode="numeric" placeholder="09:00" {...field('starts')} />
        <TextField label="Ends" trailing="clock" inputMode="numeric" placeholder="18:00" helper={overnight ? 'Ends the next day.' : undefined} {...field('ends')} />
      </div>
      {overnight && <Banner tone="info" title="This shift crosses midnight" message="The whole shift counts on the date it starts." />}
    </Modal>
  );
}
