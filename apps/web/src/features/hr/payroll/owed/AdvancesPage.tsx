import { useState } from 'react';
import { useAdvances, type Owed } from '@/hooks/use-advances';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { formatMonth } from '../../data/dates';
import { Banner, Button, ButtonLink, EmptyState, LoadProblem } from '../../ui/basics';
import { FilterChips } from '../../ui/fields';
import { Loaded, PageHeader } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { useParam } from '../../ui/use-param';
import { rupees } from '../payroll-format';
import { PayrollTabs } from '../PayrollTabs';
import { GiveAdvanceDialog } from './GiveAdvanceDialog';
import { isOpen, owedName } from './owed-text';
import { OwedDrawer } from './OwedDrawer';

const NOT_THERE = <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, advances and what else is owed stand here." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;

/** Advances, and what else people owe the company. */
export function AdvancesPage() {
  const setup = usePaySetup();
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !activeSupportSessionId();
  const [giving, setGiving] = useState(false);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Advances' }]}
        title="Advances"
        subtitle="What was given in advance, what was overpaid, and deductions that did not fit into the pay."
        // Before the start nobody can say with which month the cuts begin.
        actions={canManage && !!setup.data?.firstMonth && <Button icon="plus" onClick={() => setGiving(true)}>Give an advance</Button>}
      />
      <PayrollTabs />
      <Loaded query={setup}>{(data) => (data ? <List /> : NOT_THERE)}</Loaded>
      {giving && <GiveAdvanceDialog onClose={() => setGiving(false)} />}
    </>
  );
}

function List() {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const [inAddress, setShow] = useParam('show');
  const [openId, setOpen] = useParam('open');
  const show = inAddress === 'all' ? 'all' : 'open';
  const query = useAdvances(show);
  // What is paid back leaves the open ones while its window is open, and a link can name one that is closed.
  const isMissing = !!openId && show === 'open' && !!query.data && !query.data.some(({ id }) => id === openId);
  const all = useAdvances('all', isMissing);
  const opened = [...(query.data ?? []), ...(all.data ?? [])].find(({ id }) => id === openId);
  // It can leave both lists for a moment while its window is open. It stays then, with what a refusal says.
  const [kept, setKept] = useState<Owed>();
  if (opened && opened !== kept) setKept(opened);
  const shown = opened ?? (kept?.id === openId ? kept : undefined);
  const source = isMissing ? all : query;
  const isLooked = !!query.data && (!isMissing || !!all.data);
  // Both lists are there and lack it, such as after the run that found it was sent back.
  const isGone = !opened && isLooked && !query.isFetching && !all.isFetching && !source.isRefetchError;
  return (
    <section tabIndex={-1} aria-label="Advances" className="flex flex-col gap-5 outline-none">
      <FilterChips label="Which are shown" value={show} onChange={(next) => setShow(next === 'all' ? next : null)} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      {query.isRefetchError && <LoadProblem what="newest version of this list" error={query.error} onRetry={() => void query.refetch()} />}
      {openId && !shown && isLooked && <Banner tone="info" title="This is not there any more." />}
      {!shown && isMissing && all.isError && <LoadProblem what="entry that the address names" error={all.error} onRetry={() => void all.refetch()} />}
      <Loaded query={query}>
        {(owed) => {
          if (!owed) return NOT_THERE;
          if (owed.length) return <OwedTable key={show} owed={owed} show={show} onOpen={setOpen} />;
          // Nobody else is told of everything, so for them the page does not say that nothing is owed.
          return <EmptyState icon="check-circle" title={isOwner ? 'Nobody owes anything.' : 'Nothing to show here.'} body="Advances stand here once they are given, and what a run could not take whole." />;
        }}
      </Loaded>
      {shown && <OwedDrawer key={shown.id} owed={shown} isGone={isGone} oldBecause={source.isRefetchError || (isMissing && all.isError) ? source.error : null} onReload={() => void source.refetch()} onClose={() => setOpen(null)} />}
    </section>
  );
}

function OwedTable({ owed, show, onOpen }: { owed: Owed[]; show: string; onOpen: (id: string) => void }) {
  const columns: Column<Owed>[] = [
    { key: 'name', header: 'Name', cell: ({ id, employee }) => <PersonCell name={employee.name} sub={employee.employeeCode} onOpen={() => onOpen(id)} /> },
    { key: 'what', header: 'What', cell: (one) => <span className="break-words">{owedName(one)}</span> },
    { key: 'amount', header: 'Amount', width: 120, right: true, cell: ({ amount }) => rupees(amount) },
    { key: 'left', header: 'Still open', width: 120, right: true, cell: ({ left }) => <span className="font-semibold">{rupees(left)}</span> },
    { key: 'cut', header: 'A month', width: 110, right: true, cell: (one) => (isOpen(one) ? rupees(one.monthlyCut) : '—') },
    { key: 'next', header: 'Next planned cut', width: 150, cell: (one) => (isOpen(one) && one.nextCut ? formatMonth(one.nextCut) : '—') },
  ];
  const { rows, sorting, ...pager } = usePages(owed, columns, show, 25);
  return (
    <DataTable caption="Advances and what else is owed" columns={columns} rows={rows} sorting={sorting} rowKey={({ id }) => id} onOpen={({ id }) => onOpen(id)}>
      {owed.length > 8 && <Pagination pager={pager} />}
    </DataTable>
  );
}
