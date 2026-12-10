import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../accounting/format-date';
import { apiData } from '@/lib/api-data';

/**
 * Compliance home cards (apps plan S7): e-way bills in force or expiring, this
 * month's GSTR-1 and GSTR-3B (with GST & TDS switched on; the books are not needed),
 * and e-invoices waiting for an IRN.
 */

export type EwayBillItem = { id: string; ewayBillNumber: string; toName: string; vehicleNumber: string | null; validUpto: string | null };
export type ComplianceSummary = {
  ewayBills: { active: number; expiringIn24h: number; lapsed: number; expiring: EwayBillItem[]; lapsedList: EwayBillItem[] } | null;
  einvoices: { pending: number; failed: number } | null;
  /** Customers and suppliers with no GSTIN: they are billed as B2C. Optional for an API that does not send it yet. */
  parties?: { missingGstin: number } | null;
};
type Amounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Gstr1 = { period: { from: string; to: string }; summary: { section: string; documents: number; taxable: string; igst: string; cgst: string; sgst: string; cess: string }[] };
type Gstr3b = { period: { from: string; to: string }; outward: { taxable: Amounts; zeroRated?: Amounts }; itc: { net: Amounts } };

const body = <T,>(res: { data: unknown }) => apiData<T>(res);
const headerLink = 'inline-flex min-h-6 items-center text-sm text-primary underline-offset-4 hover:underline';
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const money = (n: number) => inr.format(n);
const taxOf = (a: { igst: string; cgst: string; sgst: string; cess: string }) => Number(a.igst) + Number(a.cgst) + Number(a.sgst) + Number(a.cess);

/** GSTR-1 totals across its sections: documents, taxable value and tax. */
export function gstr1Totals(r: Gstr1): { documents: number; taxable: number; tax: number } {
  return r.summary.reduce((t, s) => ({ documents: t.documents + s.documents, taxable: t.taxable + Number(s.taxable), tax: t.tax + taxOf(s) }), { documents: 0, taxable: 0, tax: 0 });
}

function when(iso: string | null) {
  if (!iso) return 'no expiry';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function Stat({ label, value, testId, warn }: { label: string; value: string | number; testId: string; warn?: boolean }) {
  return (
    // Values sit on one line across a row even when a label wraps.
    <div className="flex flex-col justify-between gap-1 rounded-lg border border-border p-3" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${warn ? 'text-amber-700 dark:text-amber-300' : ''}`}>{value}</p>
    </div>
  );
}

export function ComplianceSummaryCards() {
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const canReport = usable('compliance') && hasPermission(user, 'compliance:report');
  const summary = useQuery({ queryKey: ['compliance', 'summary'], queryFn: async () => body<ComplianceSummary>(await api.get('/compliance/summary')), retry: false });
  const gstr1 = useQuery({ queryKey: ['gst', 'gstr1', 'this-month'], queryFn: async () => body<Gstr1>(await api.get('/accounting/gst-reports/gstr1')), enabled: canReport, retry: false });
  const gstr3b = useQuery({ queryKey: ['gst', 'gstr3b', 'this-month'], queryFn: async () => body<Gstr3b>(await api.get('/accounting/gst-reports/gstr3b')), enabled: canReport, retry: false });

  const ewb = summary.data?.ewayBills;
  const einv = summary.data?.einvoices;
  const parties = summary.data?.parties;
  const one = gstr1.data ? gstr1Totals(gstr1.data) : null;
  // 3.1(a) and 3.1(b): exports and SEZ supplies with IGST are output tax too.
  const outwardTax = gstr3b.data ? taxOf(gstr3b.data.outward.taxable) + (gstr3b.data.outward.zeroRated ? taxOf(gstr3b.data.outward.zeroRated) : 0) : null;
  const itcNet = gstr3b.data ? taxOf(gstr3b.data.itc.net) : null;

  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-2">
      {ewb ? (
        <Card data-testid="eway-summary">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">E-way bills</CardTitle>
            <Link to="/eway-bills" className={headerLink}>All e-way bills</Link>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Stat testId="eway-active" label="In force" value={ewb.active} />
              <Stat testId="eway-expiring" label="Expire within a day" value={ewb.expiringIn24h} warn={ewb.expiringIn24h > 0} />
              <Stat testId="eway-lapsed" label="Validity over" value={ewb.lapsed} warn={ewb.lapsed > 0} />
            </div>
            {ewb.expiring.length || ewb.lapsedList.length ? (
              <ul className="divide-y text-sm" aria-label="E-way bills to act on">
                {[...ewb.expiring.map((b) => ({ ...b, note: `expires ${when(b.validUpto)}` })), ...ewb.lapsedList.map((b) => ({ ...b, note: `validity ended ${when(b.validUpto)}` }))].map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-x-3 py-2">
                    <span className="font-mono text-xs">{b.ewayBillNumber}</span>
                    <span className="min-w-0 flex-1 truncate">{b.toName}{b.vehicleNumber ? ` · ${b.vehicleNumber}` : ''}</span>
                    <span className="text-xs text-muted-foreground">{b.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing expiring. Extend validity before goods are still on the road.</p>
            )}
          </CardContent>
        </Card>
      ) : null}
      {canReport ? (
        <Card data-testid="gst-this-month">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">GST this month</CardTitle>
            <Link to="/compliance/gst/registers" className={headerLink}>Registers and returns</Link>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {gstr1.isError || gstr3b.isError ? <p role="alert" className="text-destructive">Could not load this month's returns.</p> : null}
            {!one || outwardTax === null || itcNet === null ? (
              gstr1.isError || gstr3b.isError ? null : <p className="text-muted-foreground">Loading…</p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  So far this month ({formatDate(gstr1.data!.period.from)} to {formatDate(gstr1.data!.period.to)})
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Stat testId="gstr1-documents" label="GSTR-1 documents" value={one.documents} />
                  <Stat testId="gstr1-tax" label="GSTR-1 tax" value={money(one.tax)} />
                  <Stat testId="gstr3b-outward" label="3B tax on sales" value={money(outwardTax)} />
                  <Stat testId="gstr3b-itc" label="3B input credit" value={money(itcNet)} />
                </div>
                <p className="text-xs text-muted-foreground" data-testid="gst-net">
                  {outwardTax >= itcNet
                    ? `Tax on sales less input credit: ${money(outwardTax - itcNet)}`
                    : `Input credit exceeds tax on sales by ${money(itcNet - outwardTax)}`}{' '}
                  (before reverse charge and set-off rules).
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
      {parties ? (
        <Card data-testid="party-tax-summary">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">Parties without a GSTIN</CardTitle>
            <Link to="/compliance/gst/party-tax" className={headerLink}>Party tax identity</Link>
          </CardHeader>
          <CardContent className="space-y-2">
            <Stat testId="parties-no-gstin" label="Customers and suppliers with no GSTIN" value={parties.missingGstin} warn={parties.missingGstin > 0} />
            <p className="text-xs text-muted-foreground">A customer with no GSTIN is billed as a consumer (B2C), and an invoice keeps that for good once it is made.</p>
          </CardContent>
        </Card>
      ) : null}
      {einv ? (
        <Card data-testid="einvoice-summary">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">E-invoices</CardTitle>
            <Link to="/compliance/gst/einvoicing" className={headerLink}>E-invoicing</Link>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2">
            <Stat testId="einvoice-pending" label="Waiting for an IRN" value={einv.pending} warn={einv.pending > 0} />
            <Stat testId="einvoice-failed" label="Refused, to ask again" value={einv.failed} warn={einv.failed > 0} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
