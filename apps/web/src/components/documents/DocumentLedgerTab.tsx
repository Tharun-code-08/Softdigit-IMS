import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';

/** A document's ledger postings (apps plan S11a), from GET /accounting/vouchers (S10). */

export type VoucherLine = { account: { id: string; code: string; name: string }; shop: string | null; party: string | null; debit: string; credit: string };
export type VoucherSummary = { id: string; voucherType: string; sourceEvent: string; reference: string | null; postingDate: string; description: string | null; reversesVoucherId: string | null; reversedByVoucherId: string | null };
export type DocumentVouchers = { live: (VoucherSummary & { lines: VoucherLine[] }) | null; vouchers: VoucherSummary[] };

const body = <T,>(res: { data: unknown }) => apiData<T>(res);
const money = (v: string) => (Number(v) === 0 ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** "Posted", "Reversed", "Reposted" for a voucher's event. */
export function eventLabel(v: Pick<VoucherSummary, 'sourceEvent' | 'reversesVoucherId'>): string {
  if (v.reversesVoucherId) return 'Reversal';
  if (v.sourceEvent === 'POST') return 'Posted';
  if (v.sourceEvent.startsWith('REPOST')) return 'Reposted';
  return v.sourceEvent.charAt(0) + v.sourceEvent.slice(1).toLowerCase().replace(/_/g, ' ');
}

export function DocumentLedgerTab({ sourceType, sourceId }: { sourceType: string; sourceId: string }) {
  const q = useQuery({
    queryKey: ['accounting', 'vouchers', sourceType, sourceId],
    queryFn: async () => body<DocumentVouchers>(await api.get('/accounting/vouchers', { params: { sourceType, sourceId } })),
    retry: false,
  });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not load the ledger postings.')}</p>;
  const data = q.data!;
  const lines = data.live?.lines ?? [];
  const debit = lines.reduce((s, l) => s + Number(l.debit), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit), 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{data.live ? `Posted on ${data.live.postingDate}` : 'Not in the ledger'}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {data.live ? (
            <table className="w-full text-sm" data-testid="ledger-lines">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <tr><th className="px-3 py-2">Account</th><th className="px-3 py-2">Party</th><th className="px-3 py-2">Shop</th><th className="px-3 py-2 text-right">Debit</th><th className="px-3 py-2 text-right">Credit</th></tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={`${l.account.id}-${i}`} className="border-b last:border-0">
                    <td className="px-3 py-2">
                      <Link to={`/accounting/reports/general-ledger?accountId=${l.account.id}`} className="hover:underline">
                        <span className="font-mono text-xs text-muted-foreground">{l.account.code}</span> {l.account.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{l.party ?? '—'}</td>
                    <td className="px-3 py-2">{l.shop ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(l.debit)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t font-medium">
                <tr><td className="px-3 py-2" colSpan={3}>Total</td><td className="px-3 py-2 text-right tabular-nums">{money(String(debit))}</td><td className="px-3 py-2 text-right tabular-nums">{money(String(credit))}</td></tr>
              </tfoot>
            </table>
          ) : (
            <p className="px-6 pb-4 text-sm text-muted-foreground">
              {data.vouchers.length ? 'Its posting was reversed, so nothing of it stands in the ledger.' : 'It has not posted to the ledger (the books were not active, or it posts nothing).'}
            </p>
          )}
        </CardContent>
      </Card>
      {data.vouchers.length > 1 ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm" aria-label="Posting history">
              {data.vouchers.map((v) => (
                <li key={v.id} className="flex flex-wrap gap-x-3">
                  <span className="w-24 text-muted-foreground">{v.postingDate}</span>
                  <span className="font-medium">{eventLabel(v)}</span>
                  <span className="text-muted-foreground">{v.description}</span>
                  {v.reversedByVoucherId ? <span className="text-xs text-muted-foreground">(reversed)</span> : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
