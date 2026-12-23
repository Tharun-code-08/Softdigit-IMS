import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { formatDay } from '../data/dates';
import type { Holiday } from '../data/types';
import { useMe } from '../me';
import { Button, EmptyState } from '../ui/basics';
import { CancelButton, Modal, RowMenu } from '../ui/dialogs';
import { DateField, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from './shared';

const ALL_SHOPS = 'All shops';

export function HolidaysPage() {
  const { today } = useMe();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useParam('year', String(thisYear));
  const [edit, setEdit] = useParam('edit');
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const holidays = useHr('holidays');
  const columns: Column<Holiday>[] = [
    { key: 'date', header: 'Date', width: 190, sortBy: (row) => row.date, cell: (row) => formatDay(row.date) },
    { key: 'name', header: 'Holiday', cell: (row) => row.name },
    { key: 'shops', header: 'Applies to', width: 200, cell: (row) => <span className="text-hr-muted">{row.appliesTo}</span> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row) => <RowMenu name={row.name} items={[{ label: 'Edit', icon: 'edit', onSelect: () => setEdit(row.id) }, { label: 'Remove', icon: 'close', danger: true, onSelect: () => setRemoving(row) }]} />,
    },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Holidays' }]}
        title="Holidays"
        subtitle="A holiday is not counted as leave and needs no check-in."
        actions={<Button icon="plus" onClick={() => setEdit('new')}>Add holiday</Button>}
      />
      <RosterTabs />
      <SelectField label="Year" hideLabel value={year} onChange={setYear} options={[thisYear - 1, thisYear, thisYear + 1].map((n) => ({ value: String(n), label: String(n) }))} className="w-[140px]" />
      <Loaded query={holidays}>
        {(all) => {
          const rows = all.filter((row) => row.date.startsWith(year));
          return (
            <>
              {rows.length ? <DataTable caption={`Holidays in ${year}`} columns={columns} rows={rows} rowKey={(row) => row.id} /> : <EmptyState icon="star" title={`No holidays in ${year} yet`} body="Add them before the year starts, so leave is counted correctly." />}
              {edit && <HolidayDialog key={edit} holiday={all.find((row) => row.id === edit)} year={year} onClose={() => setEdit(null)} onSaved={(date) => { setYear(date.slice(0, 4)); setEdit(null); }} />}
            </>
          );
        }}
      </Loaded>
      {removing && <RemoveDialog holiday={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function HolidayDialog({ holiday, year, onClose, onSaved }: { holiday: Holiday | undefined; year: string; onClose: () => void; onSaved: (date: string) => void }) {
  const shops = useHr('shops');
  const save = useHrSave('saveHoliday', { done: 'Holiday saved' });
  const [form, setForm] = useState({ date: holiday?.date ?? '', name: holiday?.name ?? '', appliesTo: holiday?.appliesTo ?? ALL_SHOPS });
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Modal
      title={holiday ? 'Edit holiday' : 'Add holiday'}
      subtitle={form.date.slice(0, 4) || year}
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => save.mutate({ id: holiday?.id, ...form }, { onSuccess: () => onSaved(form.date) })}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Saving'} disabled={save.blocked}>{holiday ? 'Save' : 'Add holiday'}</Button></>}
    >
      <DateField label="Date" value={form.date} onChange={(date) => set({ date })} error={save.fieldError('date')} />
      <TextField label="Name" placeholder="Enter a name" value={form.name} onChange={(name) => set({ name })} error={save.fieldError('name')} />
      <SelectField label="Applies to" value={form.appliesTo} onChange={(appliesTo) => set({ appliesTo })} options={[ALL_SHOPS, ...(shops.data ?? []).map((shop) => shop.name)].map((name) => ({ value: name, label: name }))} />
    </Modal>
  );
}

function RemoveDialog({ holiday, onClose }: { holiday: Holiday; onClose: () => void }) {
  const remove = useHrSave('removeHoliday', { done: 'Holiday removed' });
  return (
    <Modal
      title={`Remove ${holiday.name}?`}
      subtitle={formatDay(holiday.date)}
      busy={remove.busy}
      onClose={onClose}
      footer={<><CancelButton busy={remove.busy} onClick={onClose} /><Button look="danger" busy={remove.busy && 'Removing'} onClick={() => remove.mutate(holiday.id, { onSuccess: onClose })}>Remove</Button></>}
    >
      <p className="hr-body">It becomes a working day again. People on the roster will need to check in, and leave on this day will be counted.</p>
    </Modal>
  );
}
