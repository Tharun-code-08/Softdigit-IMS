import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination, EmptyState, PageHeader, QueryState, SearchInput } from '@/components/shared';
import { Building2 } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCrmAccess } from '@/features/crm/access';
import { useOrganisations } from '@/features/crm/hooks';
import { count } from '@/features/crm/words';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

/** The companies that people with a lead work for. */
export function OrganisationsPage() {
  const access = useCrmAccess();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim(), 300);
  useEffect(() => setPage(1), [q]);
  const organisations = useOrganisations(q, page);
  const showShop = access.shops.length > 1 || access.company;
  return (
    <AppLayout>
      <PageHeader title="Organisations" description="The companies your leads work for" />
      <SearchInput className="mb-4 max-w-md" value={search} onChange={setSearch} placeholder="Search company" ariaLabel="Search organisations" isSearching={organisations.isFetching && Boolean(q)} />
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
