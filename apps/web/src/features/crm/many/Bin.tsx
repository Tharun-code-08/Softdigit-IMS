import { useState } from 'react';
import { toast } from 'sonner';
import { DataTablePagination, EmptyState, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { Chips } from '../components/bits';
import { useBin, useRestore } from '../hooks';
import { count } from '../words';
import type { BinOf } from '../types';
import { dayText } from '../when';
import { useSelection } from './selection';
import { Tick, TickAll } from './Ticks';

const OF: { value: BinOf; label: string }[] = [{ value: 'leads', label: 'Leads' }, { value: 'deals', label: 'Deals' }];

/** Deleted leads and deals of the shops this person manages. Opened from the lead list, so it is fetched only then. */
export default function Bin({ showShop, withDeals }: { showShop: boolean; withDeals: boolean }) {
  const [of, setOf] = useState<BinOf>('leads');
  const [page, setPage] = useState(1);
  const bin = useBin(of, page);
  const restore = useRestore();
  const selection = useSelection(of);
  const back = (ids: string[], what: string) =>
    restore.mutate({ of, ids }, {
      onSuccess: ({ done, skipped }) => {
        if (done > 0) toast.success(`${done === ids.length ? what : count(done, of === 'leads' ? 'lead' : 'deal')} ${done === 1 ? 'is' : 'are'} back`);
        // All for the same reason, such as a deal whose lead is in the Bin too.
        if (skipped.length > 0) toast.error(`${count(skipped.length, 'record')} not restored: ${skipped[0]!.reason}`);
        selection.clear();
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not restore')),
    });
  const chosen = [...selection.chosen];
  return (
    <>
      {withDeals ? <Chips quiet className="mb-4" label="What" options={OF} value={of} onChange={(next) => { setOf(next); setPage(1); }} /> : null}
      {chosen.length > 0 ? (
        <div role="region" aria-label="Ticked in the Bin" className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-sm">
          <span role="status">{chosen.length} chosen</span>
          <Button type="button" size="sm" variant="outline" loading={restore.isPending} onClick={() => back(chosen, count(chosen.length, of === 'leads' ? 'lead' : 'deal'))}>Restore them</Button>
          <Button type="button" size="sm" variant="ghost" className="sm:ml-auto" disabled={restore.isPending} onClick={selection.clear}>Clear</Button>
        </div>
      ) : null}
      <QueryState query={bin} what="Bin" rows={5} cols={5} isEmpty={(data) => data.total === 0} empty={<EmptyState icon={Trash2} title="The Bin is empty" description="What you delete waits here for 30 days. Then it is removed for good." />}>
        {(data) => (
          <>
            <Table>
              <TableHeader><TableRow><TickAll ids={data.items.map((one) => one.id)} selection={selection} what={of} /><TableHead>Name</TableHead><TableHead data-mobile-cell="wide">{of === 'leads' ? 'Needs' : 'Deal'}</TableHead>{showShop ? <TableHead>Shop</TableHead> : null}<TableHead>Deleted</TableHead><TableHead>Removed for good on</TableHead><TableHead><span className="sr-only">Restore</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {data.items.map((one) => (
                  <TableRow key={one.id}>
                    <Tick id={one.id} name={one.name} selection={selection} />
                    <TableCell className="font-medium">{one.name}</TableCell>
                    <TableCell className="max-w-72"><span className="line-clamp-2">{one.text || '–'}</span></TableCell>
                    {showShop ? <TableCell>{one.shop?.name ?? 'No shop yet'}</TableCell> : null}
                    <TableCell>{dayText(one.deletedAt)}{one.deletedBy ? <span className="block text-xs text-muted-foreground">by {one.deletedBy}</span> : null}</TableCell>
                    <TableCell>{dayText(one.goneOn)}</TableCell>
                    <TableCell><Button type="button" size="sm" variant="outline" aria-label={`Restore ${one.name}`} loading={restore.isPending && restore.variables.ids.length === 1 && restore.variables.ids[0] === one.id} disabled={restore.isPending} onClick={() => back([one.id], one.name)}>Restore</Button></TableCell>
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
