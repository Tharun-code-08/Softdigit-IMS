import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Building2, Plus } from '@/components/ui/icons';
import { Chips } from '@/features/crm/components/bits';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SavedViews } from '@/features/crm/components/SavedViews';
import { useSearchList } from '@/features/crm/use-search-list';
import { useCrmAccess } from '@/features/crm/access';
import { useOrganisations } from '@/features/crm/hooks';
import { count } from '@/features/crm/words';

const Duplicates = lazy(() => import('@/features/crm/people/Duplicates'));
const OrganisationView = lazy(() => import('@/features/crm/people/OrganisationView'));
const AddDialog = lazy(() => import('@/features/crm/people/forms').then((one) => ({ default: one.AddDialog })));
const loading = <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
const VIEWS = [{ value: 'all', label: 'Organisations' }, { value: 'duplicates', label: 'Here twice' }] as const;

/** `/crm/organisations` is the list, `/crm/organisations/:id` one company. */
export function OrganisationsPage() {
  const { id } = useParams();
  return <AppLayout>{id ? <Suspense fallback={loading}><OrganisationView id={id} /></Suspense> : <Lists />}</AppLayout>;
}

function Lists() {
  const { manage, write } = useCrmAccess();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const twice = manage && params.get('view') === 'duplicates';
  return (
    <>
      <PageHeader title="Organisations" description={twice ? 'Companies that are probably the same' : 'The companies you deal with'}>{write && !twice ? <Button onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add company</Button> : null}</PageHeader>
      {manage ? <Chips quiet className="mb-4" label="Show" options={VIEWS} value={twice ? 'duplicates' : 'all'} onChange={(next) => setParams(next === 'all' ? {} : { view: next }, { replace: true })} /> : null}
      {twice ? <Suspense fallback={loading}><Duplicates of="organisations" /></Suspense> : <Companies />}
      {adding ? <Suspense fallback={null}><AddDialog what="company" onClose={() => setAdding(false)} /></Suspense> : null}
    </>
  );
}

/** The companies of the people this person may see, and the ones they added. */
function Companies() {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const { search, setSearch, q, page, setPage, open } = useSearchList();
  const organisations = useOrganisations(q, page);
  const showShop = access.shops.length > 1 || access.company;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-56 max-w-md flex-1" value={search} onChange={setSearch} placeholder="Search company" ariaLabel="Search organisations" isSearching={organisations.isFetching && Boolean(q)} />
        <SavedViews of="organisations" now={{ q }} canSave={Boolean(q)} onOpen={open} />
      </div>
      <QueryState query={organisations} what="organisations" rows={8} cols={5} isEmpty={(data) => data.total === 0}
        empty={<EmptyState icon={Building2} title={q ? 'No company fits this search' : 'No organisations yet'} description={q ? 'Try a part of the name.' : 'A company shows here when a lead names it, or when you add it.'} />}>
        {(data) => (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Company</TableHead><TableHead>GSTIN</TableHead><TableHead>City</TableHead>{showShop ? <TableHead>Shop</TableHead> : null}<TableHead data-mobile-cell="wide">People</TableHead><TableHead>Leads</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.items.map((one) => (
                  <TableRow key={one.id} onOpen={() => navigate(`/crm/organisations/${one.id}`)}>
                    <TableCell className="font-medium"><Link to={`/crm/organisations/${one.id}`} className="hover:underline">{one.name}</Link></TableCell><TableCell>{one.gstin ?? '–'}</TableCell><TableCell>{one.city ?? '–'}</TableCell>{showShop ? <TableCell>{one.shop?.name ?? 'No shop yet'}</TableCell> : null}
                    <TableCell>{one.people.map((person) => person.name).join(', ')}</TableCell>
                    {/* Closed ones too: the number counts all leads of the company. */}
                    <TableCell><Link className="text-primary hover:underline" to={`/crm/leads?${new URLSearchParams({ q: one.name, closed: 'true' })}`} aria-label={`${count(one.leads, 'lead')} of ${one.name}`}>{count(one.leads, 'lead')}</Link></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <DataTablePagination page={data.page} total={data.total} limit={data.limit} totalPages={Math.ceil(data.total / data.limit)} onPageChange={setPage} />
          </>
        )}
      </QueryState>
    </>
  );
}

export default OrganisationsPage;
