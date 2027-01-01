import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, KpiCard, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Calendar, Check, Clock, Download, Leads, Plus, Trash2, Upload } from '@/components/ui/icons';
import { useCrmAccess } from '@/features/crm/access';
import { AddLeadSheet, type KnownPerson } from '@/features/crm/components/AddLeadSheet';
import { Chips } from '@/features/crm/components/bits';
import { LeadBoard, LeadTable } from '@/features/crm/components/LeadList';
import { SavedViews } from '@/features/crm/components/SavedViews';
import { exportLeads } from '@/features/crm/export-leads';
import { QUICK, hasFilters, readListState, writeListState } from '@/features/crm/filters';
import { SortAndRange } from '@/features/crm/components/SortAndRange';
import { ManyLeadsBar } from '@/features/crm/many/ManyBar';
import { MOST_AT_ONCE, useSelection } from '@/features/crm/many/selection';
import { useStatusMove } from '@/features/crm/lead/StatusDialog';
import { isGivenAway, readLeadIds, useBoard, useGiveLead, useLeads, useSetup, useShopPeople, useSummary } from '@/features/crm/hooks';
import type { Lead, LeadFilters, QuickView, Temperature } from '@/features/crm/types';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { TEMPERATURES } from '@/features/crm/words';
import { getApiErrorMessage } from '@/lib/api-error';
import { checkExportAllowed } from '@/lib/export-gate';

// Few people ever open it.
const Bin = lazy(() => import('@/features/crm/many/Bin'));

/** The status choice that also brings converted and closed leads. */
const ALSO_CLOSED = '*closed';
/** Shops whose people are read for the Owner choice while no shop is chosen; there is no list for the whole company. */
const MOST_SHOPS = 12;

/** `/crm/leads`; `/crm/leads/new` is the same page with the Add lead form open. */
export function LeadsPage({ adding = false }: { adding?: boolean }) {
  const access = useCrmAccess();
  const navigate = useNavigate();
  // From the page of a person: kept out of the address, which ends up in histories and logs.
  const known = (useLocation().state as { person?: KnownPerson } | null)?.person;
  const [params, setParams] = useSearchParams();
  const { board, filters, page } = readListState(params);
  const bin = params.get('view') === 'bin' && access.manage;
  const [clicked, setClicked] = useState(false);
  // The address counts as well as the button: search and Back move between the two without leaving the page.
  const addOpen = adding || clicked;
  const [exporting, setExporting] = useState(false);

  const change = (next: LeadFilters, replace = false) => setParams(writeListState({ board, filters: next, page: 1 }), { replace });
  const show = (asBoard: boolean) => setParams(writeListState({ board: asBoard, filters, page: 1 }));
  const only = (part: LeadFilters) => change({ ...filters, ...part });

  // The search box answers at once; the address and the request follow when the typing stops.
  const inAddress = filters.q ?? '';
  const [search, setSearch] = useState(inAddress);
  const typed = useDebouncedValue(search, 300);
  useEffect(() => setSearch(inAddress), [inAddress]);
  useEffect(() => {
    if (typed === search && typed.trim() !== inAddress) change({ ...filters, q: typed.trim() || undefined }, true);
    // Only when the typing stops: the address change itself must not start another one.
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps

  const setup = useSetup();
  const on = setup.data?.document.features;
  const summary = useSummary();
  const list = useLeads(filters, page, !board && !bin);
  const selection = useSelection(JSON.stringify(filters));
  const move = useStatusMove(setup.data);
  const columns = useBoard(filters, board);
  const managesPeople = access.manage || access.company;
  const people = useShopPeople(filters.shopId && filters.shopId !== 'none' ? [filters.shopId] : access.shops.slice(0, MOST_SHOPS).map((one) => one.id), managesPeople);
  const give = useGiveLead();
  const seesAll = managesPeople || Boolean(setup.data?.document.shopSeesAll);

  const take = (lead: Lead) =>
    give.mutate({ id: lead.id, ownerId: access.userId }, {
      onSuccess: (answer) => (isGivenAway(answer) ? toast.message('A colleague has this lead now') : toast.success(`${lead.name} is your lead now`)),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not take the lead')),
    });

  const download = async () => {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      await exportLeads(filters);
      toast.success('Leads exported');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const closeAdd = () => {
    setClicked(false);
    if (adding) navigate('/crm/leads', { replace: true });
  };

  if (bin) {
    return (
      <AppLayout>
        <PageHeader title="Bin" description="Deleted leads and deals. Each is removed for good after 30 days" breadcrumbs={[{ label: 'CRM', href: '/crm/my-day' }, { label: 'Leads', href: '/crm/leads' }, { label: 'Bin' }]} />
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading…</p>}><Bin showShop={access.shops.length > 1 || access.company} withDeals={on?.deals === true} /></Suspense>
      </AppLayout>
    );
  }

  const names = access.shops.map((one) => one.name).join(', ');
  const description = access.company ? 'All leads of the company' : `${seesAll ? 'All leads' : 'Your leads, and unassigned leads'}${names ? ` of ${names}` : ''}`;
  const figure = (value: number | undefined) => value ?? '–';
  const nothing = hasFilters(filters)
    ? <EmptyState icon={Leads} title="No lead fits these filters" description="Try other filters, or look at all leads." action={<Button variant="outline" onClick={() => change({})}>Show all leads</Button>} />
    : <EmptyState icon={Leads} title="No open leads yet" description="Add everybody who asks about something, so nobody is forgotten." action={access.write ? <Button onClick={() => setClicked(true)}><Plus aria-hidden="true" /> Add lead</Button> : undefined} />;

  return (
    <AppLayout>
      <PageHeader title="Leads" description={description}>
        {access.manage ? <Button variant="ghost" asChild><Link to="/crm/leads?view=bin"><Trash2 aria-hidden="true" /> Bin</Link></Button> : null}
        {access.export && on?.export ? <Button variant="outline" loading={exporting} onClick={() => void download()}><Download aria-hidden="true" /> Export CSV</Button> : null}
        {access.import && on?.import ? <Button variant="outline" asChild><Link to="/crm/import"><Upload aria-hidden="true" /> Import</Link></Button> : null}
        {access.write ? <Button onClick={() => setClicked(true)}><Plus aria-hidden="true" /> Add lead</Button> : null}
      </PageHeader>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="New this week" value={figure(summary.data?.newThisWeek)} accent="" icon={<Plus />} />
        <KpiCard label="Follow-ups today" value={figure(summary.data?.today)} accent="" icon={<Calendar />} />
        <KpiCard label="Overdue" value={<span className={summary.data?.overdue ? 'text-destructive' : undefined}>{figure(summary.data?.overdue)}</span>} accent="" icon={<Clock />} />
        <KpiCard label="Qualified" value={figure(summary.data?.qualified)} accent="" icon={<Check />} />
      </div>

      <Card className="mb-4 space-y-3 p-4">
        <div className="m-filters flex flex-wrap items-center gap-3">
          <SearchInput className="m-wide min-w-56 flex-1" value={search} onChange={setSearch} placeholder="Search name, phone, company or need" ariaLabel="Search leads" isSearching={search.trim() !== inAddress || (list.isFetching && Boolean(inAddress))} />
          <ChoiceSelect aria-label="Status" className="w-44" value={filters.closed ? ALSO_CLOSED : (filters.status ?? '')} emptyLabel="All statuses"
            onValueChange={(value) => only({ status: value && value !== ALSO_CLOSED ? value : undefined, closed: value === ALSO_CLOSED || undefined })}
            options={[...(setup.data?.document.statuses ?? []).map((one) => ({ value: one.key, label: one.name })), { value: ALSO_CLOSED, label: 'Also closed and converted' }]} />
          <ChoiceSelect aria-label="Source" className="w-40" value={filters.source ?? ''} emptyLabel="All sources" onValueChange={(value) => only({ source: value || undefined })}
            options={(setup.data?.document.sources ?? []).map((one) => ({ value: one.key, label: one.name }))} />
          {on?.aiScore ? (
            <ChoiceSelect aria-label="AI score" className="w-36" value={filters.temperature ?? ''} emptyLabel="Any score" onValueChange={(value) => only({ temperature: (value || undefined) as Temperature | undefined })} options={TEMPERATURES} />
          ) : null}
          {managesPeople ? (
            <ChoiceSelect aria-label="Owner" className="w-40" value={filters.ownerId ?? ''} emptyLabel="All owners" onValueChange={(value) => only({ ownerId: value || undefined })}
              options={people.people.map((one) => ({ value: one.id, label: one.name }))} />
          ) : null}
          {access.shops.length > 1 || access.company ? (
            <ChoiceSelect aria-label="Shop" className="w-40" value={filters.shopId ?? ''} emptyLabel="All shops" onValueChange={(value) => only({ shopId: value || undefined, ownerId: undefined })}
              options={[...access.shops.map((one) => ({ value: one.id, label: one.name })), ...(access.company ? [{ value: 'none', label: 'No shop yet' }] : [])]} />
          ) : null}
          <div className="erp-view-switch m-wide" role="group" aria-label="Show as">
            <button type="button" aria-pressed={!board} onClick={() => show(false)}>List</button>
            <button type="button" aria-pressed={board} onClick={() => show(true)}>Board</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Chips<QuickView | '' | 'verify'> quiet label="Which leads" options={on?.aiScore ? [...QUICK, { value: 'verify', label: 'Check by call' }] : QUICK} value={filters.verify ? 'verify' : (filters.quick ?? '')}
            onChange={(value) => only({ quick: value && value !== 'verify' ? value : undefined, verify: value === 'verify' || undefined })} />
          <SortAndRange setup={setup.data} filters={filters} sortable={!board} onChange={only} />
          <SavedViews now={writeListState({ board, filters, page: 1 })} canSave={board || hasFilters(filters)} onOpen={(saved) => setParams(saved)} />
        </div>
      </Card>

      {access.write && !board ? <ManyLeadsBar setup={setup.data} selection={selection} total={list.data?.total ?? 0} readAll={() => readLeadIds(filters, MOST_AT_ONCE)} manages={managesPeople} mayDelete={access.manage} people={managesPeople ? people.people : [{ id: access.userId, name: 'Me' }]} /> : null}
      {board ? (
        <QueryState query={columns} what="board" isEmpty={(all) => all.every((one) => one.total === 0)} empty={nothing}>{(all) => <LeadBoard columns={all} setup={setup.data} mayWrite={access.write} moving={move.moving} onMove={move.moveTo} />}</QueryState>
      ) : (
        <QueryState query={list} what="leads" rows={8} cols={6} isEmpty={(answer) => answer.total === 0} empty={nothing}>
          {(answer) => (
            <>
              <LeadTable leads={answer.items} selection={access.write ? selection : undefined} setup={setup.data} showShop={access.shops.length > 1 || access.company} onTake={access.write ? take : undefined} taking={give.isPending ? give.variables.id : null} />
              <DataTablePagination page={answer.page} total={answer.total} limit={answer.limit} totalPages={Math.ceil(answer.total / answer.limit)} onPageChange={(to) => setParams(writeListState({ board, filters, page: to }))} />
            </>
          )}
        </QueryState>
      )}
      <AddLeadSheet open={addOpen} start={adding ? known : undefined} onClose={closeAdd} />
      {move.dialog}
    </AppLayout>
  );
}

export default LeadsPage;
