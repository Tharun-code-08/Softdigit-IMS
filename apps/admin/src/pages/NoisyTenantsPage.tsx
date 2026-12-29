import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Pager } from '@/components/ui/DataTable';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { useDebouncedValue } from '@/components/ui/SearchInput';
import { api, unwrap } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { rowOpenProps } from '@/lib/row-open';

type Row = { companyId: string; companyName?: string | null; companyCode?: string | null; requests: string };
type Result = { window: string; items: Row[]; nextCursor: string | null };

/** The busiest organisations in the last hour. It shows every one that made a request until a higher minimum is typed. */
export function NoisyTenantsPage() {
  const navigate = useNavigate();
  const [minimum, setMinimum] = useState('1');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const after = cursors[cursors.length - 1];
  // Each read is recorded on the audit trail, so wait for the number to be typed and do not re-read on its own.
  const threshold = useDebouncedValue(minimum, 400);
  const query = useQuery({
    queryKey: ['noisy-tenants', threshold, after],
    enabled: /^\d+$/.test(threshold) && Number(threshold) > 0,
    queryFn: async () => unwrap<Result>((await api.get('/platform/tenant-usage', { params: { threshold, after } })).data),
    retry: false,
    refetchOnWindowFocus: false,
  });

  return (
    <section className="space-y-4">
      <PageHeader title="Operational usage" description="API requests per organisation in the last completed hour. Only names and request counts are shown." />
      <label className="flex items-center gap-2 text-sm">
        Minimum requests
        <input
          className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1.5"
          type="number"
          min="1"
          value={minimum}
          onChange={(event) => {
            setMinimum(event.target.value);
            setCursors([undefined]);
          }}
        />
      </label>
      {query.isFetching && <p className="text-sm text-slate-500">Loading…</p>}
      {query.isError && <InlineError error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && (
        <>
          <p className="text-sm text-slate-500">Hour starting {formatDateTime(query.data.window)}</p>
          {query.data.items.length > 0 ? (
            <div className="table-card">
              <table className="data-table">
                <caption className="sr-only">Requests per organisation</caption>
                <thead>
                  <tr>
                    <th scope="col">Organisation</th>
                    <th scope="col" className="text-right">Requests</th>
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((row) => (
                    <tr key={row.companyId} {...rowOpenProps(() => navigate(`/tenants/${row.companyId}/usage`))}>
                      <td>
                        <Link className="font-medium text-slate-900 underline-offset-2 hover:underline" to={`/tenants/${row.companyId}/usage`}>
                          {row.companyName ?? row.companyId}
                        </Link>
                        {row.companyCode && <span className="ml-2 font-mono text-xs text-slate-500">{row.companyCode}</span>}
                      </td>
                      <td className="text-right tabular-nums">{Number(row.requests).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-600">No organisation made that many requests in this hour.</p>
          )}
          <Pager
            hasPrevious={cursors.length > 1}
            hasNext={Boolean(query.data.nextCursor)}
            onPrevious={() => setCursors((rows) => rows.slice(0, -1))}
            onNext={() => setCursors((rows) => [...rows, query.data.nextCursor!])}
          />
        </>
      )}
    </section>
  );
}
