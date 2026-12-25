import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { formatDayShort, formatLength, minutesOf } from '../data/dates';
import type { PermissionPolicy, PermissionRequest } from '../data/types';
import { Badge, Button, Card, EmptyState } from '../ui/basics';
import { ChoiceCards, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { LeaveTabs } from './shared';

const COLUMNS: Column<PermissionRequest>[] = [
  { key: 'name', header: 'Employee', sortBy: (row) => row.name, cell: (row) => <PersonCell name={row.name} /> },
  { key: 'date', header: 'Date', width: 120, cell: (row) => formatDayShort(row.date) },
  { key: 'time', header: 'Time', width: 140, cell: (row) => <span className="whitespace-nowrap">{row.from} to {row.to}</span> },
  { key: 'length', header: 'Length', width: 100, cell: (row) => formatLength(minutesOf(row.to) - minutesOf(row.from)) },
  { key: 'status', header: 'Status', width: 120, cell: (row) => <Badge status={row.status} /> },
];

export function PermissionPage() {
  const policy = useHr('permissionPolicy');
  const requests = useHr('requests');
  const rows = (requests.data ?? []).filter((request): request is PermissionRequest => request.kind === 'permission');
  const pager = usePages(rows, COLUMNS);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave and permission', to: '/hr/leave/requests' }, { label: 'Permission' }]}
        title="Permission"
        subtitle="Short time off inside a working day."
      />
      <LeaveTabs />
      <div className="flex items-start gap-5">
        <Loaded query={policy}>{(data) => <PolicyCard policy={data} />}</Loaded>
        <div className="min-w-0 flex-1">
          <Loaded query={requests}>
            {() => (rows.length
              ? <DataTable caption="Permission requests" columns={COLUMNS} rows={pager.rows} sorting={pager.sorting} rowKey={(row) => row.id}><Pagination pager={pager} /></DataTable>
              : <EmptyState icon="clock" title="No permission requests yet" body="They appear here when people ask in the phone app." />)}
          </Loaded>
        </div>
      </div>
    </>
  );
}

function PolicyCard({ policy }: { policy: PermissionPolicy }) {
  const save = useHrSave('savePermissionPolicy', { done: 'Monthly limit saved' });
  const [form, setForm] = useState(policy);
  const set = (patch: Partial<PermissionPolicy>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Card className="w-[420px] shrink-0 p-5">
      <form noValidate className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); save.mutate(form); }}>
        <h2 className="hr-headline">Monthly limit</h2>
        <TextField label="Hours a month for each person" inputMode="decimal" value={form.hoursPerMonth} onChange={(hoursPerMonth) => set({ hoursPerMonth })} error={save.fieldError('hours')} />
        <ChoiceCards
          quietLegend
          legend="When someone goes over the limit"
          value={form.whenOver}
          onChange={(whenOver) => set({ whenOver })}
          choices={[
            { value: 'leave', title: 'Take the extra time from a leave type', body: 'Casual leave' },
            { value: 'refuse', title: 'Refuse the request', body: 'The app says the limit is reached.' },
          ]}
        />
        <Button type="submit" className="self-end" busy={save.busy && 'Saving'} disabled={save.blocked}>Save</Button>
      </form>
    </Card>
  );
}
