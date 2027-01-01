import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, FormErrorBanner, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus, Users } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCrmAccess } from '@/features/crm/access';
import { ExportButton } from '@/features/crm/components/ExportButton';
import { SavedViews } from '@/features/crm/components/SavedViews';
import { useSearchList } from '@/features/crm/use-search-list';
import { Chips, StatusPill } from '@/features/crm/components/bits';
import { useMergePeople, usePeople, useSetup } from '@/features/crm/hooks';
import type { PersonRow } from '@/features/crm/types';
import { getApiErrorMessage } from '@/lib/api-error';

// Most people never open these: they are fetched when somebody does.
const Groups = lazy(() => import('@/features/crm/campaigns/Groups'));
const Campaigns = lazy(() => import('@/features/crm/campaigns/Campaigns'));
const AfterSale = lazy(() => import('@/features/crm/care/AfterSale'));
const Duplicates = lazy(() => import('@/features/crm/people/Duplicates'));
const PersonView = lazy(() => import('@/features/crm/people/PersonView'));
const AddDialog = lazy(() => import('@/features/crm/people/forms').then((one) => ({ default: one.AddDialog })));
const loading = <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
const VIEWS = [{ value: 'people', label: 'People' }, { value: 'groups', label: 'Customer groups' }, { value: 'campaigns', label: 'Campaigns' }, { value: 'care', label: 'After the sale' }, { value: 'duplicates', label: 'Here twice' }] as const;
type View = (typeof VIEWS)[number]['value'];
const SAYS: Record<View, string> = { people: 'Everybody you deal with', groups: 'Groups that keep themselves up to date', campaigns: 'One WhatsApp message to customers who agreed to offers', care: 'Reminders, complaints and what customers say', duplicates: 'People who are probably the same' };

/** `/crm/people` is the list and what goes with it, `/crm/people/:id` one person. */
export function PeoplePage() {
  const { id } = useParams();
  return id ? <AppLayout><Suspense fallback={loading}><PersonView id={id} /></Suspense></AppLayout> : <Lists />;
}

function Lists() {
  const { manage, write } = useCrmAccess();
  const [adding, setAdding] = useState(false);
  const features = useSetup().data?.document.features;
  const [params, setParams] = useSearchParams();
  const views = VIEWS.filter(({ value }) => value === 'people' || (value === 'care' ? features?.care === true : value === 'duplicates' ? manage : features?.campaigns === true && manage));
  const view = views.find((one) => one.value === params.get('view'))?.value ?? 'people';
  return (
    <AppLayout>
      <PageHeader title="People" description={SAYS[view]}>{write && view === 'people' ? <Button onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add person</Button> : null}</PageHeader>
      {views.length > 1 ? <Chips quiet className="mb-4" label="Show" options={views} value={view} onChange={(next) => setParams(next === 'people' ? {} : { view: next }, { replace: true })} /> : null}
      {view === 'people' ? <Everybody /> : <Suspense fallback={loading}>{view === 'groups' ? <Groups /> : view === 'duplicates' ? <Duplicates of="people" /> : view === 'care' ? <AfterSale /> : <Campaigns />}</Suspense>}
      {adding ? <Suspense fallback={null}><AddDialog what="person" onClose={() => setAdding(false)} /></Suspense> : null}
    </AppLayout>
  );
}

/** Everybody this person may see: through a lead, a deal, or because they added them. */
function Everybody() {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const setup = useSetup();
  const { search, setSearch, q, page, setPage, open } = useSearchList();
  const people = usePeople(q, page);
  // Kept as rows, so the second person can be found with another search.
  const [chosen, setChosen] = useState<PersonRow[]>([]);
  const [merging, setMerging] = useState(false);
  const mayMerge = access.manage;
  const showShop = access.shops.length > 1 || access.company;
  const toggle = (person: PersonRow) => setChosen((now) => (now.some((one) => one.id === person.id) ? now.filter((one) => one.id !== person.id) : [...now, person]));
  const [first, second] = chosen;
  const sameShop = first?.shop?.id === second?.shop?.id;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-56 max-w-md flex-1" value={search} onChange={setSearch} placeholder="Search name, phone, email or company" ariaLabel="Search people" isSearching={people.isFetching && Boolean(q)} />
        <SavedViews of="people" now={{ q }} canSave={Boolean(q)} onOpen={open} />
        <ExportButton of="people" params={q ? { q } : {}} />
      </div>
      {chosen.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/60 px-3 py-2 text-sm" role="status">
          <span className="min-w-0">{chosen.map((one) => one.name).join(' and ')} chosen. {chosen.length === 1 ? 'Choose the second one of the same person.' : chosen.length > 2 ? 'Choose two at a time.' : sameShop ? '' : 'They belong to two shops, so they stay apart.'}</span>
          <span className="ml-auto flex gap-2"><Button type="button" size="sm" variant="ghost" onClick={() => setChosen([])}>Clear</Button><Button type="button" size="sm" disabled={chosen.length !== 2 || !sameShop} onClick={() => setMerging(true)}>Merge the two</Button></span>
        </div>
      ) : null}
      <QueryState query={people} what="people" rows={8} cols={5} isEmpty={(data) => data.total === 0}
        empty={<EmptyState icon={Users} title={q ? 'Nobody fits this search' : 'No people yet'} description={q ? 'Try a part of the name or the number.' : 'A person shows here with their first lead, or when you add them.'} />}>
        {(data) => (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {mayMerge ? <TableHead><span className="sr-only">Choose to merge</span></TableHead> : null}
                  <TableHead>Name</TableHead><TableHead>Phone</TableHead><TableHead>Email</TableHead><TableHead>Company</TableHead><TableHead>City</TableHead>{showShop ? <TableHead>Shop</TableHead> : null}<TableHead data-mobile-cell="wide">Leads</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((person) => (
                  <TableRow key={person.id} onOpen={() => navigate(`/crm/people/${person.id}`)}>
                    {mayMerge ? <TableCell><input type="checkbox" className="h-4 w-4" aria-label={`Choose ${person.name}`} checked={chosen.some((one) => one.id === person.id)} onChange={() => toggle(person)} /></TableCell> : null}
                    <TableCell className="font-medium"><Link to={`/crm/people/${person.id}`} className="hover:underline">{person.name}</Link>{person.customerId ? <span className="block text-xs font-normal text-muted-foreground">Customer</span> : null}</TableCell>
                    <TableCell className="whitespace-nowrap">{person.phone ?? '–'}</TableCell><TableCell className="wrap-anywhere">{person.email ?? '–'}</TableCell><TableCell>{person.organisation ?? '–'}</TableCell><TableCell>{person.city ?? '–'}</TableCell>
                    {showShop ? <TableCell>{person.shop?.name ?? 'No shop yet'}</TableCell> : null}
                    <TableCell>
                      <ul className="space-y-1">{person.leads.map((lead) => <li key={lead.id} className="flex flex-wrap items-center gap-2"><Link to={`/crm/leads/${lead.id}`} className="max-w-full truncate text-primary hover:underline">{lead.need || 'Lead without a need'}</Link><StatusPill setup={setup.data} statusKey={lead.statusKey} /></li>)}</ul>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <DataTablePagination page={data.page} total={data.total} limit={data.limit} totalPages={Math.ceil(data.total / data.limit)} onPageChange={setPage} />
          </>
        )}
      </QueryState>
      <Dialog open={merging && chosen.length === 2} onOpenChange={setMerging}>
        <DialogContent>{merging && chosen.length === 2 ? <MergeForm two={[first, second]} onClose={() => setMerging(false)} onMerged={() => { setMerging(false); setChosen([]); }} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function MergeForm({ two, onClose, onMerged }: { two: [PersonRow, PersonRow]; onClose: () => void; onMerged: () => void }) {
  const merge = useMergePeople();
  const [keepId, setKeepId] = useState(two[0].id);
  const keep = two.find((one) => one.id === keepId)!;
  const other = two.find((one) => one.id !== keepId)!;
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); merge.mutate({ keepId, otherId: other.id }, { onSuccess: () => { toast.success(`${other.name} and ${keep.name} are one person now`); onMerged(); } }); }}>
      <DialogHeader>
        <DialogTitle>Merge two people</DialogTitle>
        <DialogDescription>Do this only when both are the same person. It cannot be undone.</DialogDescription>
      </DialogHeader>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Whose details stay?</legend>
        {two.map((one) => (
          <label key={one.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm">
            <input type="radio" name="crm-merge-keep" className="mt-1" checked={keepId === one.id} onChange={() => setKeepId(one.id)} />
            <span className="min-w-0"><span className="font-medium">{one.name}</span><span className="block text-xs text-muted-foreground wrap-anywhere">{[one.phone, one.email, one.organisation, one.city].filter(Boolean).join(', ')}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted-foreground">All leads go to {keep.name}. Details that are missing there are taken from the other.</p>
      {merge.isError ? <FormErrorBanner message={getApiErrorMessage(merge.error, 'Could not merge the two')} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={merge.isPending}>Merge</Button>
      </DialogFooter>
    </form>
  );
}

export default PeoplePage;
