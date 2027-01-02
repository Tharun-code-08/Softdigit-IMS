import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { caption, section, selectClass, td, th } from '@/components/pricing/pricing-ui';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type DaySummary, type GstSection, usePosDaySummary } from '@/hooks/use-pos-day-summary';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatPlaceOfSupply } from '@/lib/gst-states';
import { useAuthStore } from '@/store/authStore';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 2 });
const money = (value: string | number | null | undefined) => inr.format(Number(value ?? 0));
const clock = (value: string) => new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

const SECTION_LABELS: Record<GstSection, string> = {
  B2B: 'Registered buyers (B2B)',
  B2CL: 'Large inter-state sales to unregistered buyers (B2CL)',
  B2CS: 'Other sales to unregistered buyers (B2C small)',
  EXP: 'Exports',
  CDNR: 'Credit and debit notes, registered buyers',
  CDNUR: 'Credit and debit notes, unregistered buyers',
  NIL: 'Nil-rated, exempt and non-GST',
};
const CLOSING_LABELS: Record<string, string> = { DRAFT: 'Open, not yet counted', PENDING_APPROVAL: 'Counted, awaiting approval', APPROVED: 'Approved', REJECTED: 'Sent back for a recount', COMPLETED: 'Closed' };

function Row({ label, value, strong, testId }: { label: string; value: string; strong?: boolean; testId?: string }) {
  return (
    <div className={strong ? 'flex justify-between gap-3 border-t pt-2 font-medium' : 'flex justify-between gap-3'} data-testid={testId}>
      <span className={strong ? undefined : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/**
 * B4c: a shop's day in one place, for the end-of-day count and the GST books: sales and credit notes, the GST
 * as GSTR-1 reports it for the day (B2C small supplies by place of supply and rate), the money taken by method,
 * the till shifts and the store closing. Printable.
 */
export function PosDaySummaryPage() {
  const user = useAuthStore((s) => s.user);
  const shops = useShops().data ?? [];
  const [shopId, setShopId] = useState(user?.shopId ?? '');
  const [date, setDate] = useState('');
  const query = usePosDaySummary(shopId || undefined, date || undefined);
  const day = query.data;

  return (
    <AppLayout active="Point of sale">
      <div className="space-y-6 print:space-y-3">
        <PageHeader title="Day summary" description="A shop’s day: its sales, the GST on them, and the money taken">
          <Button variant="outline" asChild className="print:hidden"><Link to="/pos">Back to the till</Link></Button>
          <Button variant="outline" className="print:hidden" onClick={() => window.print()} disabled={!day}>Print</Button>
        </PageHeader>
        <div className="m-filters flex flex-wrap items-end gap-3 print:hidden">
          {shops.length > 1 ? (
            <label className="w-56">
              <span className={caption}>Shop</span>
              <select aria-label="Shop" className={selectClass} value={shopId} onChange={(event) => setShopId(event.target.value)}>
                {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopName}</option>)}
              </select>
            </label>
          ) : null}
          <label className="w-44">
            <span className={caption}>Day</span>
            <Input aria-label="Day" type="date" value={date || day?.date || ''} onChange={(event) => setDate(event.target.value)} />
          </label>
        </div>
        {query.isLoading ? <p className="text-sm text-muted-foreground">Loading the day…</p> : null}
        {query.isError ? <p className="text-sm text-destructive" role="alert">{getApiErrorMessage(query.error, 'Could not load the day summary')}</p> : null}
        {day ? <DayReport day={day} /> : null}
      </div>
    </AppLayout>
  );
}

export function DayReport({ day }: { day: DaySummary }) {
  const methods = Object.entries(day.takings.byMethod);
  const sections = day.gst.sections.filter((s) => s.documents > 0);
  const variance = day.closing ? Number(day.closing.variance) : 0;
  return (
    <div className="space-y-4" data-testid="day-report">
      <p className="text-sm">
        <span className="font-medium">{day.shop.shopName}</span>
        {day.gstin ? ` · GSTIN ${day.gstin}` : ''} · {new Date(`${day.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        <section className={section} aria-label="Sales">
          <h2 className="text-sm font-semibold">Sales</h2>
          <div className="space-y-1 text-sm">
            <Row label={`Invoices (${day.sales.invoices})`} value={money(day.sales.total)} />
            <Row label="GST in them" value={money(day.sales.tax)} />
            <Row label={`Credit notes (${day.sales.creditNotes})`} value={`− ${money(day.sales.credited)}`} />
            <Row label="Net sales" value={money(day.sales.net)} strong testId="day-net" />
          </div>
        </section>
        <section className={section} aria-label="Money taken">
          <h2 className="text-sm font-semibold">Money taken</h2>
          <div className="space-y-1 text-sm">
            {methods.length ? methods.map(([method, amount]) => <Row key={method} label={paymentMethodLabel(method)} value={money(amount)} />) : <p className="text-muted-foreground">Nothing taken this day.</p>}
            <Row label="Of which cash" value={money(day.takings.cash)} testId="day-cash" />
            <Row label="Total taken" value={money(day.takings.total)} strong />
          </div>
        </section>
        <section className={section} aria-label="Tills and closing">
          <h2 className="text-sm font-semibold">Tills and closing</h2>
          <div className="space-y-2 text-sm">
            {day.shifts.length ? (
              <ul className="space-y-1">
                {day.shifts.map((shift) => (
                  <li key={shift.id} className="flex flex-wrap justify-between gap-2">
                    <span>{shift.posProfile?.name ?? 'Shop till'} · {clock(shift.openedAt)}{shift.closedAt ? `–${clock(shift.closedAt)}` : ''}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {shift.status === 'OPEN' ? `Open · cash expected ${money(shift.expectedCash)}` : `Counted ${money(shift.actualCash)}${Number(shift.variance) ? ` · ${Number(shift.variance) > 0 ? 'over' : 'short'} ${money(Math.abs(Number(shift.variance)))}` : ''}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">No till shifts this day.</p>}
            <div className="border-t pt-2" data-testid="day-closing">
              {day.closing ? (
                <>
                  <p>Store closing: {CLOSING_LABELS[day.closing.status] ?? day.closing.status}</p>
                  {day.closing.actualCash !== null && day.closing.cashExpenses !== undefined ? (
                    <div className="space-y-1 py-1">
                      <Row label="Opening cash" value={money(day.closing.openingCash)} />
                      <Row label="Cash received" value={money(day.closing.cashSales)} />
                      <Row label="Handed back in cash" value={`− ${money(day.closing.cashRefunds)}`} />
                      <Row label="Cash expenses and suppliers paid in cash" value={`− ${money(day.closing.cashExpenses)}`} />
                      <Row label="Expected cash" value={money(day.closing.expectedCash)} strong />
                    </div>
                  ) : null}
                  {day.closing.actualCash !== null ? <p className="tabular-nums text-muted-foreground">Counted {money(day.closing.actualCash)} · expected {money(day.closing.expectedCash)}{variance ? ` · ${variance > 0 ? 'over' : 'short'} ${money(Math.abs(variance))}` : ''}</p> : null}
                </>
              ) : (
                <p className="text-muted-foreground">The store day isn’t open yet. <Link className="underline print:no-underline" to="/store-closing">Store closing</Link></p>
              )}
            </div>
          </div>
        </section>
      </div>
      <section className={section} aria-label="GST">
        <h2 className="text-sm font-semibold">GST for the day</h2>
        <p className="text-xs text-muted-foreground">As GSTR-1 reports this shop’s documents of the day.</p>
        {sections.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="border-b"><th className={th}>Section</th><th className={th}>Documents</th><th className={`${th} text-right`}>Taxable</th><th className={`${th} text-right`}>CGST</th><th className={`${th} text-right`}>SGST</th><th className={`${th} text-right`}>IGST</th><th className={`${th} text-right`}>Cess</th></tr></thead>
              <tbody>
                {sections.map((s) => (
                  <tr key={s.section} className="border-b border-border/60 last:border-0" data-testid={`gst-section-${s.section}`}>
                    <td className={td}>{SECTION_LABELS[s.section] ?? s.section}</td><td className={td}>{s.documents}</td>
                    <td className={`${td} text-right tabular-nums`}>{money(s.taxable)}</td><td className={`${td} text-right tabular-nums`}>{money(s.cgst)}</td><td className={`${td} text-right tabular-nums`}>{money(s.sgst)}</td><td className={`${td} text-right tabular-nums`}>{money(s.igst)}</td><td className={`${td} text-right tabular-nums`}>{money(s.cess)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted-foreground">No GST documents this day.</p>}
        {day.gst.b2cs.length ? (
          <div className="space-y-2 pt-2">
            <h3 className="text-sm font-medium">B2C small, by place of supply and rate</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm" data-testid="b2cs-table">
                <thead className="text-xs text-muted-foreground"><tr className="border-b"><th className={th}>Place of supply</th><th className={th}>Supply</th><th className={`${th} text-right`}>Rate</th><th className={`${th} text-right`}>Taxable</th><th className={`${th} text-right`}>CGST</th><th className={`${th} text-right`}>SGST</th><th className={`${th} text-right`}>IGST</th><th className={`${th} text-right`}>Cess</th></tr></thead>
                <tbody>
                  {day.gst.b2cs.map((row) => (
                    <tr key={`${row.supplyType}:${row.placeOfSupply}:${row.rate}`} className="border-b border-border/60 last:border-0">
                      <td className={td}>{formatPlaceOfSupply(row.placeOfSupply) ?? 'Not set'}</td>
                      <td className={td}>{row.supplyType === 'INTER' ? 'Inter-state' : 'Within the state'}</td>
                      <td className={`${td} text-right tabular-nums`}>{Number(row.rate)}%</td>
                      <td className={`${td} text-right tabular-nums`}>{money(row.taxable)}</td><td className={`${td} text-right tabular-nums`}>{money(row.cgst)}</td><td className={`${td} text-right tabular-nums`}>{money(row.sgst)}</td><td className={`${td} text-right tabular-nums`}>{money(row.igst)}</td><td className={`${td} text-right tabular-nums`}>{money(row.cess)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {day.gst.warnings.length ? <ul className="list-disc space-y-1 pl-5 text-xs text-amber-700 dark:text-amber-400">{day.gst.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
      </section>
    </div>
  );
}
