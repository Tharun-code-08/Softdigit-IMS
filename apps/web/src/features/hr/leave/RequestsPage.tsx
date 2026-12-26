import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveTypes } from '@/hooks/use-leave';
import { useLeaveRequests, type LeaveStatus } from '@/hooks/use-leave-requests';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { Button, EmptyState, LoadProblem } from '../ui/basics';
import { FilterChips, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { LeaveDrawer } from './LeaveDrawer';
import { LeaveTable } from './LeaveTable';
import { LeaveTabs } from './LeaveTabs';
import { RecordLeaveDialog } from './RecordLeaveDialog';

const ALL = 'all';
const SHOW: { value: LeaveStatus | typeof ALL; label: string }[] = [
  { value: ALL, label: 'All' }, { value: 'WAITING', label: 'Waiting' }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }, { value: 'CANCELLED', label: 'Cancelled' },
];

/** All leave that people asked for or HR recorded. The filters and the leave that is open stand in the address. */
export function RequestsPage() {
  const [, setParams] = useSearchParams();
  const [inAddress, setStatus] = useParam('status');
  const [type, setType] = useParam('type', ALL);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, setOpen] = useParam('open');
  const [typed, setTyped, search] = useSearchBox();
  const [recording, setRecording] = useState(false);
  const shops = useHrShops();
  const types = useLeaveTypes();
  const status = SHOW.find(({ value }) => value === inAddress)?.value ?? ALL;
  const typeId = type === ALL ? undefined : type;
  const list = useLeaveRequests({ status: status === ALL ? undefined : status, typeId, shopId: shopIdOf(shop), search });
  const isFiltered = status !== ALL || typeId || shop !== ALL_SHOPS || search;
  /** In one step: two changes of the address after each other would lose the first. */
  function showAll() {
    setTyped('');
    setParams((now) => { const next = new URLSearchParams(now); for (const name of ['status', 'type', 'shop', 'search']) next.delete(name); return next; });
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }, { label: 'Requests' }]}
        title="Leave requests"
        subtitle="All leave that people asked for or HR recorded, the newest first. Days off and holidays take no leave."
        actions={<Button icon="plus" onClick={() => setRecording(true)}>Record leave</Button>}
      />
      <LeaveTabs />
      <div className="flex flex-wrap items-center gap-4">
        <TextField type="search" label="Search people" hideLabel leading="search" placeholder="Search people" value={typed} onChange={setTyped} className="w-full sm:w-[280px]" />
        <SelectField label="Leave type" hideLabel placeholder="Choose a type" value={type} onChange={(next) => setType(next === ALL ? null : next)} options={[{ value: ALL, label: 'All types' }, ...(types.data ?? []).map(({ id, name }) => ({ value: id, label: name }))]} className="w-[220px]" />
        <ShopField shops={shops} value={shop} onChange={setShop} />
        <FilterChips label="Status" value={status} onChange={(next) => setStatus(next === ALL ? null : next)} options={SHOW} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {types.isLoadingError && <LoadProblem what="list of leave types" error={types.error} onRetry={() => void types.refetch()} />}
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {(rows) => (rows.length > 0 ? <LeaveTable list={list} rows={rows} onOpen={setOpen} /> : isFiltered ? (
          <EmptyState icon="search" title="No leave fits this search." body="Choose something else, or show all leave." action={<Button look="secondary" onClick={showAll}>Show all</Button>} />
        ) : (
          <EmptyState icon="sun" title="There is no leave yet." body="What people ask for in the phone app stands here. You can also record leave for one person or many." />
        ))}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
      {recording && <RecordLeaveDialog onClose={() => setRecording(false)} />}
    </>
  );
}
