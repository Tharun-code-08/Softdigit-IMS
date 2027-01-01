import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Leads } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useCrmAccess } from '@/features/crm/access';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { DealBoardView, DealTable } from '@/features/crm/deals/DealList';
import { useStageMove } from '@/features/crm/deals/StageMove';
import { ExportButton } from '@/features/crm/components/ExportButton';
import { SavedViews } from '@/features/crm/components/SavedViews';
import { ManyDealsBar } from '@/features/crm/many/ManyBar';
import { MOST_AT_ONCE, useSelection } from '@/features/crm/many/selection';
import { readDealIds, useDealBoard, useDeals, useSetup, useShopPeople } from '@/features/crm/hooks';
import type { DealFilters } from '@/features/crm/types';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

/** Shops whose people are read for the Owner choice while no shop is chosen. */
const MOST_SHOPS = 12;

export function DealsPage() {
  const access = useCrmAccess();
  const [params, setParams] = useSearchParams();
  const list = params.get('view') === 'list';
  const page = Number(params.get('page')) || 1;
  const asked: DealFilters = { q: params.get('q') ?? undefined, ownerId: params.get('owner') ?? undefined, shopId: params.get('shop') ?? undefined, pipeline: params.get('pipeline') ?? undefined, stage: params.get('stage') ?? undefined, closed: params.get('closed') === '1' };

  /** Sets what is in the address; '' takes it out. Anything but a page change goes back to page 1. */
  const set = (changes: Record<string, string>, replace = false) =>
    setParams((now) => {
      const next = new URLSearchParams(now);
      next.delete('page');
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      return next;
    }, { replace });

  const inAddress = asked.q ?? '';
  const [search, setSearch] = useState(inAddress);
  const typed = useDebouncedValue(search, 300);
  useEffect(() => setSearch(inAddress), [inAddress]);
  useEffect(() => {
    if (typed === search && typed.trim() !== inAddress) set({ q: typed.trim() }, true);
    // Only when the typing stops: the address change itself must not start another one.
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps

  const setup = useSetup();
  const on = setup.data?.document.features.deals === true;
  const pipelines = setup.data?.document.pipelines.filter((one) => one.active) ?? [];
  // The board always shows one pipeline; the list shows all of them until one is chosen.
  const filters: DealFilters = { ...asked, pipeline: asked.pipeline ?? (list ? undefined : pipelines[0]?.key) };
  const board = useDealBoard(filters, on && !list);
  const rows = useDeals(filters, page, on && list);
  const move = useStageMove(setup.data);
  const selection = useSelection(JSON.stringify(filters));
  const view = Object.fromEntries([...params].filter(([name, value]) => name !== 'page' && value));
  /** The list of one stage, over what the board is filtered to. */
  const listOf = (stage: string) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    next.set('view', 'list');
    next.set('stage', stage);
    if (filters.pipeline) next.set('pipeline', filters.pipeline);
    return `/crm/deals?${next}`;
  };
  const stageName = pipelines.filter((one) => !filters.pipeline || one.key === filters.pipeline).flatMap((one) => one.stages).find((one) => one.key === filters.stage)?.name ?? filters.stage;
  const managesPeople = access.manage || access.company;
  const people = useShopPeople(filters.shopId ? [filters.shopId] : access.shops.slice(0, MOST_SHOPS).map((one) => one.id), on && managesPeople);
  const manyShops = access.shops.length > 1 || access.company;
  const nothing = <EmptyState icon={Leads} title="No deal here" description="A deal is made on the page of a lead, when there is something to sell." action={<Button asChild variant="outline"><Link to="/crm/leads">Go to the leads</Link></Button>} />;

  return (
    <AppLayout>
      <PageHeader title="Deals" description="Sales in progress, stage by stage">{on ? <ExportButton of="deals" params={{ ...filters, closed: filters.closed ? 'true' : undefined }} /> : null}</PageHeader>
      {setup.data && !on ? <SwitchedOff what="Deals" /> : (
        <>
          <Card className="mb-4 p-4">
            <div className="m-filters flex flex-wrap items-center gap-3">
              <SearchInput className="m-wide min-w-56 flex-1" value={search} onChange={setSearch} placeholder="Search deal, person or company" ariaLabel="Search deals" isSearching={search.trim() !== inAddress} />
              {pipelines.length > 1 ? (
                <ChoiceSelect aria-label="Pipeline" className="w-44" value={filters.pipeline ?? ''} emptyLabel={list ? 'All pipelines' : undefined} onValueChange={(value) => set({ pipeline: value, stage: '' })} options={pipelines.map((one) => ({ value: one.key, label: one.name }))} />
              ) : null}
              {managesPeople ? (
                <ChoiceSelect aria-label="Owner" className="w-40" value={filters.ownerId ?? ''} emptyLabel="All owners" onValueChange={(value) => set({ owner: value })} options={people.people.map((one) => ({ value: one.id, label: one.name }))} />
              ) : null}
              {manyShops ? (
                <ChoiceSelect aria-label="Shop" className="w-40" value={filters.shopId ?? ''} emptyLabel="All shops" onValueChange={(value) => set({ shop: value, owner: '' })} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} />
              ) : null}
              {list && filters.stage ? <Button type="button" variant="outline" size="sm" onClick={() => set({ stage: '' })}>Only {stageName}. Show all stages</Button> : null}
              {list ? (
                <span className="flex items-center gap-2"><Switch id="crm-deals-closed" checked={filters.closed === true} onCheckedChange={(value) => set({ closed: value ? '1' : '' })} /><Label htmlFor="crm-deals-closed">Also won and lost</Label></span>
              ) : null}
              <div className="erp-view-switch m-wide" role="group" aria-label="Show as">
                <button type="button" aria-pressed={!list} onClick={() => set({ view: '', stage: '' })}>Board</button>
                <button type="button" aria-pressed={list} onClick={() => set({ view: 'list' })}>List</button>
              </div>
              <SavedViews of="deals" now={view} canSave={Object.keys(view).length > 0} onOpen={(saved) => setParams(saved)} />
            </div>
          </Card>
          {access.write && list ? <ManyDealsBar selection={selection} total={rows.data?.total ?? 0} readAll={() => readDealIds(filters, MOST_AT_ONCE)} manages={managesPeople} mayDelete={access.manage} people={managesPeople ? people.people : [{ id: access.userId, name: 'Me' }]} /> : null}
          {list ? (
            <QueryState query={rows} what="deals" rows={8} cols={6} isEmpty={(answer) => answer.total === 0} empty={nothing}>
              {(answer) => (
                <>
                  <DealTable deals={answer.items} selection={access.write ? selection : undefined} setup={setup.data} showShop={manyShops} />
                  <DataTablePagination page={answer.page} total={answer.total} limit={answer.limit} totalPages={Math.ceil(answer.total / answer.limit)} onPageChange={(to) => set({ page: String(to) })} />
                </>
              )}
            </QueryState>
          ) : (
            <QueryState query={board} what="board" isEmpty={(all) => all.stages.every((one) => one.count === 0)} empty={nothing}>
              {(all) => <DealBoardView columns={all.stages} setup={setup.data} mayWrite={access.write} moving={move.moving} onMove={move.moveTo} listOf={listOf} />}
            </QueryState>
          )}
        </>
      )}
      {move.dialog}
    </AppLayout>
  );
}

export default DealsPage;
