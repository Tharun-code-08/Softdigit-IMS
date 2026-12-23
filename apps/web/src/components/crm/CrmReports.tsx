import { useState } from 'react';
import { caption, section, selectClass, td, th } from '@/components/pricing/pricing-ui';
import { Input } from '@/components/ui/input';
import { type SalesBy, useCommissionReport, useCrmSalesReport } from '@/hooks/use-crm';
import { cn } from '@/lib/cn';
import { price } from '@/lib/pricing-format';

const monthStart = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const BY: { value: SalesBy; label: string; column: string }[] = [
  { value: 'group', label: 'Customer group', column: 'Customer group' },
  { value: 'territory', label: 'Territory', column: 'Territory' },
  { value: 'sales-person', label: 'Sales person', column: 'Sales person' },
];

/**
 * B2.2c: invoiced sales by customer group, territory and sales person, and the commission earned
 * as invoices are paid. Groups and territories are the customers' as they are now.
 */
export function CrmReports() {
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [by, setBy] = useState<SalesBy>('group');
  const sales = useCrmSalesReport(by, from, to);
  const commission = useCommissionReport(from, to);
  const column = BY.find((b) => b.value === by)!.column;
  const badPeriod = Boolean(from && to && from > to);
  return (
    <div className="space-y-6">
      <section className={section} aria-labelledby="crm-reports-heading">
        <h2 id="crm-reports-heading" className="font-semibold">
          Sales by group, territory and sales person
        </h2>
        <div className="grid gap-3 max-sm:grid-cols-2 max-sm:[&>label:nth-child(3)]:col-span-2 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className={caption}>From</span>
            <Input aria-label="Report from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>To</span>
            <Input aria-label="Report to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Sales by</span>
            <select aria-label="Sales by" className={selectClass} value={by} onChange={(e) => setBy(e.target.value as SalesBy)}>
              {BY.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {badPeriod ? <p className="text-sm text-destructive">From is after To.</p> : null}
        <p className="text-xs text-muted-foreground">Invoices and debit notes dated in the period, before tax. Credited is what credit notes took back (with tax).</p>
        {sales.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : sales.data?.rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid="crm-sales-report">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>{column}</th>
                  <th className={cn(th, 'text-right')}>Invoices</th>
                  <th className={cn(th, 'text-right')}>Before tax</th>
                  <th className={cn(th, 'text-right')}>Tax</th>
                  <th className={cn(th, 'text-right')}>Credited</th>
                </tr>
              </thead>
              <tbody>
                {sales.data.rows.map((r) => (
                  <tr key={r.key ?? 'none'} className={cn('border-b border-border/60 last:border-0', !r.key && 'text-muted-foreground')}>
                    <td className={td}>{r.path}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{r.invoices}</td>
                    <td className={cn(td, 'text-right tabular-nums font-medium')}>{price(r.beforeTax)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{price(r.tax)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{r.credited ? price(r.credited) : '—'}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className={td}>Total</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{sales.data.totals.invoices}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{price(sales.data.totals.beforeTax)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{price(sales.data.totals.tax)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{sales.data.totals.credited ? price(sales.data.totals.credited) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No invoices in the period.</p>
        )}
      </section>

      <section className={section} aria-labelledby="crm-commission-heading">
        <h2 id="crm-commission-heading" className="font-semibold">
          Commission
        </h2>
        <p className="text-sm text-muted-foreground">
          Each sales person’s rate of the invoice value before tax, earned as the invoice is paid. Credit notes take back their share.
        </p>
        {commission.data?.people.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm" data-testid="crm-commission-people">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>Sales person</th>
                    <th className={cn(th, 'text-right')}>Rate</th>
                    <th className={cn(th, 'text-right')}>Invoices</th>
                    <th className={cn(th, 'text-right')}>Before tax</th>
                    <th className={cn(th, 'text-right')}>On full payment</th>
                    <th className={cn(th, 'text-right')}>Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {commission.data.people.map((p) => (
                    <tr key={p.salesPersonId} className="border-b border-border/60 last:border-0">
                      <td className={cn(td, 'font-medium')}>{p.salesPersonName}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{p.rate}%</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{p.invoices}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{price(p.beforeTax)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{price(p.commission)}</td>
                      <td className={cn(td, 'text-right tabular-nums font-semibold')}>{price(p.earned)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Invoices ({commission.data.invoices.length})</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[44rem] text-sm" data-testid="crm-commission-invoices">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className={th}>Invoice</th>
                      <th className={th}>Customer</th>
                      <th className={th}>Sales person</th>
                      <th className={cn(th, 'text-right')}>Before tax</th>
                      <th className={cn(th, 'text-right')}>Paid</th>
                      <th className={cn(th, 'text-right')}>Earned</th>
                    </tr>
                  </thead>
                  <tbody>
                    {commission.data.invoices.map((l) => (
                      <tr key={l.invoiceId} className="border-b border-border/60 last:border-0">
                        <td className={td}>
                          {l.invoiceNumber} <span className="text-xs text-muted-foreground">{l.invoiceDate}</span>
                        </td>
                        <td className={td}>{l.customerName}</td>
                        <td className={td}>{l.salesPersonName}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{price(l.beforeTax)}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{Math.round(l.paidShare * 100)}%</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{price(l.earned)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No invoices credited to a sales person in the period.</p>
        )}
      </section>
    </div>
  );
}
