import { Link, useParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { Amount } from '@/components/shared/amount';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { useStocktake } from '@/hooks/use-stocktakes';
import { countName, difference, isCountable, reasonLabel, STATUS_LABEL, totals, TYPE_LABEL, type CountDetail } from '@/lib/stocktake';

/** The whole count on paper: every line, its difference and why it was accepted. */
export function StocktakeReportPage() {
  const { id = '' } = useParams();
  const query = useStocktake(id);
  return (
    <AppLayout>
      <div className="space-y-4">
        <QueryState query={query} what="this report">{(count) => <Report count={count} />}</QueryState>
      </div>
    </AppLayout>
  );
}

function Report({ count }: { count: CountDetail }) {
  const sum = totals(count.items);
  const name = (personId: string | null | undefined) => count.people.find((p) => p.id === personId)?.name ?? '—';
  const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleString() : '—');
  return (
    <>
      <PageHeader title={`Count report ${count.sessionNumber}`} description={countName(count)}>
        <Button variant="outline" asChild className="print:hidden">
          <Link to={`/stocktakes/${count.id}`}>Back to the count</Link>
        </Button>
        <Button className="print:hidden" onClick={() => window.print()} disabled={isCountable(count.status)}>Print</Button>
      </PageHeader>
      {isCountable(count.status) ? (
        <p className="text-sm text-muted-foreground">The report is ready once the count is sent for approval.</p>
      ) : (
        <div className="space-y-3 text-sm" data-testid="count-report">
          <p>
            {count.shop?.shopName} · {TYPE_LABEL[count.countType] ?? count.countType} · {STATUS_LABEL[count.status] ?? count.status}
          </p>
          <p>
            Counted by {(count.assignedCounterIds?.length ? count.assignedCounterIds : [count.startedById]).map(name).join(', ')} · Submitted {when(count.submittedAt)}
            {count.approvedById ? ` · Approved by ${name(count.approvedById)} ${when(count.approvedAt)}` : ''}
            {count.postedAt ? ` · Posted ${when(count.postedAt)}` : ''}
          </p>
          <p>
            {sum.matched} matched · {sum.short} short (<Amount value={sum.shortValue} />) · {sum.over} over (<Amount value={sum.overValue} />)
          </p>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[36rem] print:min-w-0">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 font-medium">Product</th>
                  <th className="py-1 pl-2 text-right font-medium">System</th>
                  <th className="py-1 pl-2 text-right font-medium">Counted</th>
                  <th className="py-1 pl-2 text-right font-medium" data-mobile-cell="amount">Difference</th>
                  <th className="py-1 pl-2 text-right font-medium">Value</th>
                  <th className="py-1 pl-3 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody>
                {count.items.map((line) => {
                  const diff = difference(line);
                  return (
                    <tr key={line.id} className="break-inside-avoid border-t align-top">
                      <td className="py-1.5">
                        {line.product?.description} <span className="font-mono text-xs">{line.product?.productCode}</span>
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{line.expectedQty === null ? '—' : Number(line.expectedQty)}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{line.countedAt ? Number(line.countedQty) : '—'}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{diff === null ? '—' : diff > 0 ? `+${diff}` : diff}</td>
                      <td className="py-1.5 pl-2 text-right">{diff ? <Amount value={diff * Number(line.unitCost ?? 0)} signed /> : ''}</td>
                      <td className="py-1.5 pl-3 text-xs">{[reasonLabel(line.approvalReason), line.approvalNote].filter(Boolean).join(' · ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

export default StocktakeReportPage;
