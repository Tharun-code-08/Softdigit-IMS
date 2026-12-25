import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveTypes } from '@/hooks/use-leave';
import { useLeaveRequests, type LeaveRow, type LeaveStatus } from '@/hooks/use-leave-requests';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Button, EmptyState, LoadProblem } from '../ui/basics';
import { SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { datesText, LEAVE_STATUS, takesText } from './leave-text';
import { LeaveDrawer } from './LeaveDrawer';
import { useLeaveStart } from './LeaveSwitch';
import { LeaveTabs } from './LeaveTabs';
import { RecordLeaveDialog } from './RecordLeaveDialog';

const ALL = 'all';
const STATES: { value: string; label: string }[] = [{ value: ALL, label: 'Every status' }, { value: 'APPROVED', label: 'Approved' }, { value: 'CANCELLED', label: 'Cancelled' }];

/** All leave that is recorded. The filters and the leave that is open stand in the address. */
export function RequestsPage() {
  const { from } = useLeaveStart();
  const [, setParams] = useSearchParams();
  const [status, setStatus] = useParam('status', ALL);
  const [typeId, setTypeId] = useParam('type', ALL);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, setOpen] = useParam('open');
  const [typed, setTyped, search] = useSearchBox();
  const [recording, setRecording] = useState(false);
  const shops = useHrShops();
  const types = useLeaveTypes();
  const state = status === 'APPROVED' || status === 'CANCELLED' ? (status satisfies LeaveStatus) : undefined;
  const leaves = useLeaveRequests({ status: state, typeId: typeId === ALL ? undefined : typeId, shopId: shopIdOf(shop), search });
  const isFiltered = !!state || typeId !== ALL || shop !== ALL_SHOPS || !!search;
  const today = companyToday();
  /** In one step: changes of the address after each other would lose the first ones. */
  function showAll() {
    setTyped('');
    setParams({});
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }, { label: 'Requests' }]}
        title="Leave requests"
        subtitle="The leave of everybody, the one that was recorded last first. Open one to change or cancel it."
        actions={<Button icon="edit" onClick={() => setRecording(true)}>Record leave</Button>}
      />
      <LeaveTabs />
      <div className="flex flex-wrap items-center gap-4">
        <TextField type="search" label="Search people" hideLabel leading="search" placeholder="Search people" value={typed} onChange={setTyped} className="w-full sm:w-[280px]" />
        <SelectField label="Status" hideLabel value={state ?? ALL} onChange={(next) => setStatus(next === ALL ? null : next)} options={STATES} className="w-[180px]" />
        <SelectField label="Leave type" hideLabel value={typeId} onChange={(next) => setTypeId(next === ALL ? null : next)} options={[{ value: ALL, label: 'All leave types' }, ...(types.data ?? []).map(({ id, name }) => ({ value: id, label: name }))]} className="w-[220px]" />
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {types.isLoadingError && <LoadProblem what="list of leave types" error={types.error} onRetry={() => void types.refetch()} />}
      <NotUpToDate query={leaves} />
      <Loaded query={leaves}>
        {(rows) => (rows.length === 0 ? (
          isFiltered
            ? <EmptyState icon="search" title="No leave fits this search." body="Try another name, status, leave type or shop." action={<Button look="secondary" onClick={showAll}>Show all</Button>} />
            : <EmptyState icon="sun" title="No leave has been recorded yet." body="Record the leave of one person, or the same days for many." action={<Button onClick={() => setRecording(true)}>Record leave</Button>} />
        ) : (
          <DataTable caption="Leave requests" columns={columnsOf(setOpen)} rows={rows} rowKey={(row) => row.id} onOpen={(row) => setOpen(row.id)}>
            <MoreLeave query={leaves} />
          </DataTable>
        ))}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
      {recording && <RecordLeaveDialog start={{ people: [], from: today < from ? from : today }} onClose={() => setRecording(false)} />}
    </>
  );
}

/** The button below a list that has more pages. */
export function MoreLeave({ query }: { query: ReturnType<typeof useLeaveRequests> }) {
  if (query.isFetchNextPageError) return <LoadProblem what="rest of the list" error={query.error} onRetry={() => void query.fetchNextPage()} />;
  if (!query.hasNextPage) return null;
  return (
    <div className="flex justify-center border-t border-hr-pressed py-3">
      <Button look="secondary" size="small" busy={query.isFetchingNextPage && 'Loading'} onClick={() => void query.fetchNextPage()}>Show more leave</Button>
    </div>
  );
}

/** The columns that say what a leave is, also for the list of one person. */
export const LEAVE_COLUMNS: Column<LeaveRow>[] = [
  { key: 'type', header: 'Leave type', width: 150, cell: ({ type }) => <span className="break-words">{type.name}</span> },
  { key: 'dates', header: 'Dates', width: 190, cell: datesText },
  { key: 'days', header: 'Takes', width: 130, cell: (row) => (row.status === 'CANCELLED' ? '—' : takesText(row)) },
  {
    key: 'status', header: 'Status', width: 170,
    cell: ({ status, by }) => (
      <span className="flex flex-col items-start gap-1">
        <Badge status={LEAVE_STATUS[status]} />
        <span className="hr-foot break-words text-hr-muted">{status === 'CANCELLED' ? 'Cancelled' : 'Recorded'} by {by ?? 'a former user'}</span>
      </span>
    ),
  },
];
const columnsOf = (onOpen: (id: string) => void): Column<LeaveRow>[] => [
  { key: 'person', header: 'Employee', cell: (row) => <PersonCell name={row.name} sub={`${row.employeeCode}, ${row.shop?.name ?? 'no shop'}`} onOpen={() => onOpen(row.id)} /> },
  ...LEAVE_COLUMNS,
];
