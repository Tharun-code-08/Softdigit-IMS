import { Link, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { usePickList } from '@/hooks/use-delivery-notes';
import { getApiErrorMessage } from '@/lib/api-error';

/** B3.5d: a pick list for delivery notes (`?ids=a,b`): what to take from each storage location, ready to print. */
export function PickListPage() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const pick = usePickList(ids);
  const data = pick.data;

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Pick list" description="What to take from each storage location for these delivery notes.">
          <Button variant="outline" asChild className="print:hidden">
            <Link to="/delivery-notes">Back to delivery notes</Link>
          </Button>
          <Button className="print:hidden" onClick={() => window.print()} disabled={!data}>
            Print
          </Button>
        </PageHeader>
        {!ids.length ? <p className="text-sm text-muted-foreground">Choose delivery notes to pick.</p> : null}
        {pick.isError ? <p className="text-sm text-destructive">{getApiErrorMessage(pick.error, 'Could not make the pick list')}</p> : null}
        {data ? (
          <Card>
            <CardContent className="space-y-4 pt-6 text-sm" data-testid="pick-list">
              <p>
                <span className="font-medium">{data.shop.shopName}</span> · {data.notes.map((n) => `${n.dnNumber} (${n.customerName})`).join(', ')}
              </p>
              {data.locations.map((group) => (
                <section key={group.location?.id ?? 'none'} className="space-y-1" data-testid="pick-location">
                  <h2 className="font-semibold">{group.location ? `${group.location.code} · ${group.location.name}` : 'No storage location'}</h2>
                  <table className="w-full">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="w-8 py-1 font-medium">
                          <span className="sr-only">Picked</span>
                        </th>
                        <th className="py-1 font-medium">Product</th>
                        <th className="py-1 text-right font-medium">Quantity</th>
                        <th className="py-1 pl-3 font-medium">For</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.lines.map((line) => (
                        <tr key={line.productId} className="border-t">
                          <td className="py-1.5">
                            <span className="inline-block h-4 w-4 rounded border border-input" aria-hidden />
                          </td>
                          <td className="py-1.5">
                            <span className="font-mono text-xs">{line.productCode}</span> {line.description}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {Number(line.quantity)} {line.uom}
                          </td>
                          <td className="py-1.5 pl-3 text-xs text-muted-foreground">{line.notes.join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </AppLayout>
  );
}

export default PickListPage;
