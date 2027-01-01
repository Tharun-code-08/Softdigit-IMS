import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { Building2 } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SavedViews } from '@/features/crm/components/SavedViews';
import { useSearchList } from '@/features/crm/use-search-list';
import { useCrmAccess } from '@/features/crm/access';
import { useOrganisations } from '@/features/crm/hooks';
import { count } from '@/features/crm/words';

/** The companies that people with a lead work for. */
export function OrganisationsPage() {
  const access = useCrmAccess();
  const { search, setSearch, q, page, setPage, open } = useSearchList();
  const organisations = useOrganisations(q, page);
  const showShop = access.shops.length > 1 || access.company;
  return (
    <AppLayout>
      <PageHeader title="Organisations" description="The companies your leads work for" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-56 max-w-md flex-1" value={search} onChange={setSearch} placeholder="Search company" ariaLabel="Search organisations" isSearching={organisations.isFetching && Boolean(q)} />
        <SavedViews of="organisations" now={{ q }} canSave={Boolean(q)} onOpen={open} />
      </div>
      <QueryState query={organisations} what="organisations" rows={8} cols={5} isEmpty={(data) => data.total === 0}
        empty={<EmptyState icon={Building2} title={q ? 'No company fits this search' : 'No organisations yet'} description={q ? 'Try a part of the name.' : 'A company shows here when a lead names it.'} />}>
        {(data) => (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Company</TableHead><TableHead>GSTIN</TableHead><TableHead>City</TableHead>{showShop ? <TableHead>Shop</TableHead> : null}<TableHead data-mobile-cell="wide">People</TableHead><TableHead>Leads</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.items.map((one) => (
                  <TableRow key={one.id}>
                    <TableCell className="font-medium">{one.name}</TableCell><TableCell>{one.gstin ?? '–'}</TableCell><TableCell>{one.city ?? '–'}</TableCell>{showShop ? <TableCell>{one.shop?.name ?? 'No shop yet'}</TableCell> : null}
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
    </AppLayout>
  );
}

export default OrganisationsPage;
