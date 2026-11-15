import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGstOverview } from '@/hooks/accounting/use-gst';
import {
  downloadGstReportCsv,
  type GstDocumentRow,
  type GstDocumentType,
  type GstItemRow,
  type GstRegisterKind,
  type GstRegisterTotals,
  useGstRegister,
  useHsnSummary,
} from '@/hooks/accounting/use-gst-reports';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatPlaceOfSupply } from '@/lib/gst-states';
import { formatDate } from './AccountingHomePage';
import { selectClass } from './StatementTable';

type Tab = GstRegisterKind | 'hsn';
const TABS: { key: Tab; label: string }[] = [
  { key: 'sales', label: 'Sales register' },
  { key: 'purchases', label: 'Purchase register' },
  { key: 'hsn', label: 'HSN summary' },
];
const TYPE_LABEL: Record<GstDocumentType, string> = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note', BILL: 'Bill', RETURN: 'Return' };
const num = 'px-3 py-1.5 text-right tabular-nums';
const head = 'px-3 py-2 font-medium';
const caption = 'text-xs font-medium text-muted-foreground';

/**
 * GST registers: the sales register (invoices, debit notes and credit notes) and the purchase register (supplier bills
 * and returns), by document or by line, and the HSN summary; this month to date unless dates are chosen, for one GSTIN
 * or shop if asked, each downloadable as CSV.
 */
export function GstRegistersPage() {
  const [tab, setTab] = useState<Tab>('sales');
  const [view, setView] = useState<'documents' | 'items'>('documents');
  const [side, setSide] = useState<'outward' | 'inward'>('outward');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [registrationId, setRegistrationId] = useState('');
  const [shopId, setShopId] = useState('');
  const { data: setup } = useGstOverview();
  const filters = { from, to, registrationId, shopId };

  const download = () => {
    const extra = tab === 'hsn' ? { side } : { view };
    downloadGstReportCsv(tab, { ...filters, ...extra }).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the report')));
  };

  return (
    <div>
      <PageHeader title="GST registers" description="Sales and purchases with their GST, document by document or line by line, and the HSN summary">
        <Button variant="outline" asChild>
          <Link to="/accounting/gst">GST setup</Link>
        </Button>
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Report">
        {TABS.map((t) => (
          <Button key={t.key} size="sm" role="tab" aria-selected={tab === t.key} variant={tab === t.key ? 'default' : 'outline'} onClick={() => setTab(t.key)}>
            {t.label}
          </Button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>From</span>
          <Input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>To</span>
          <Input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>GSTIN</span>
          <select aria-label="GSTIN" className={selectClass} value={registrationId} onChange={(e) => setRegistrationId(e.target.value)}>
            <option value="">All GSTINs</option>
            {(setup?.registrations ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.gstin}
                {r.tradeName || r.legalName ? ` · ${r.tradeName || r.legalName}` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <select aria-label="Shop" className={selectClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
            <option value="">All shops</option>
            {(setup?.shops ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        {tab === 'hsn' ? (
          <div className="flex gap-1" role="group" aria-label="Supplies">
            {(['outward', 'inward'] as const).map((s) => (
              <Button key={s} size="sm" variant={side === s ? 'default' : 'outline'} aria-pressed={side === s} onClick={() => setSide(s)}>
                {s === 'outward' ? 'Sales' : 'Purchases'}
              </Button>
            ))}
          </div>
        ) : (
          <div className="flex gap-1" role="group" aria-label="Rows">
            {(['documents', 'items'] as const).map((v) => (
              <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} aria-pressed={view === v} onClick={() => setView(v)}>
                {v === 'documents' ? 'By document' : 'By line'}
              </Button>
            ))}
          </div>
        )}
        <Button variant="outline" onClick={download}>
          Download CSV
        </Button>
      </div>

      {tab === 'hsn' ? <HsnTable filters={{ ...filters, side }} /> : <RegisterTable kind={tab} filters={{ ...filters, view }} />}
    </div>
  );
}

function Period({ period, chosen }: { period: { from: string; to: string }; chosen: boolean }) {
  return (
    <p className="mb-2 text-sm text-muted-foreground" data-testid="gst-period">
      {formatDate(period.from)} – {formatDate(period.to)}
      {chosen ? '' : ' (this month to date)'}
    </p>
  );
}

function Loading({ isError, what }: { isError: boolean; what: string }) {
  if (isError)
    return (
      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        Could not load the {what}. Check the dates.
      </p>
    );
  return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={`Loading ${what}`} />;
}

const Empty = () => <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing in this range.</p>;

function TaxCells({ row }: { row: { taxable: string; cgst: string; sgst: string; igst: string; cess: string } }) {
  return (
    <>
      <td className={num}>{formatAmount(row.taxable)}</td>
      <td className={num}>{formatAmount(row.cgst, true)}</td>
      <td className={num}>{formatAmount(row.sgst, true)}</td>
      <td className={num}>{formatAmount(row.igst, true)}</td>
      <td className={num}>{formatAmount(row.cess, true)}</td>
    </>
  );
}

const TaxHeads = () => (
  <>
    <th className={`${head} text-right`}>Taxable</th>
    <th className={`${head} text-right`}>CGST</th>
    <th className={`${head} text-right`}>SGST</th>
    <th className={`${head} text-right`}>IGST</th>
    <th className={`${head} text-right`}>Cess</th>
  </>
);

function Party({ name, gstin }: { name: string; gstin: string | null }) {
  return (
    <>
      {name}
      <span className="block text-xs text-muted-foreground">{gstin ?? 'Unregistered'}</span>
    </>
  );
}

function RegisterTable({ kind, filters }: { kind: GstRegisterKind; filters: { from: string; to: string; registrationId: string; shopId: string; view: 'documents' | 'items' } }) {
  const { data, isLoading, isError } = useGstRegister(kind, filters);
  const purchases = kind === 'purchases';
  if (isLoading || isError || !data) return <Loading isError={isError} what={purchases ? 'purchase register' : 'sales register'} />;
  if (data.rows.length === 0) return <Empty />;
  return (
    <div>
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        {data.view === 'documents' ? (
          <DocumentRows rows={data.rows} totals={data.totals} purchases={purchases} />
        ) : (
          <ItemRows rows={data.rows} totals={data.totals} purchases={purchases} />
        )}
      </div>
    </div>
  );
}

function DocumentRows({ rows, totals, purchases }: { rows: GstDocumentRow[]; totals: GstRegisterTotals; purchases: boolean }) {
  return (
    <table className="w-full min-w-[64rem] text-sm" data-testid="gst-register">
      <thead className="border-b border-border text-xs text-muted-foreground">
        <tr>
          <th className={`${head} text-left`}>Date</th>
          <th className={`${head} text-left`}>Document</th>
          <th className={`${head} text-left`}>{purchases ? 'Supplier' : 'Customer'}</th>
          <th className={`${head} text-left`}>Place of supply</th>
          <TaxHeads />
          <th className={`${head} text-right`}>Total</th>
          {purchases ? <th className={`${head} text-right`}>ITC eligible</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.documentType}:${row.documentId}`} className="border-b border-border/60 last:border-0">
            <td className="px-3 py-1.5">{formatDate(row.date)}</td>
            <td className="px-3 py-1.5">
              {row.number}
              <span className="block text-xs text-muted-foreground">
                {TYPE_LABEL[row.documentType]}
                {row.reference ? ` · ${purchases ? '' : 'on '}${row.reference}` : ''}
                {row.reverseCharge ? ' · reverse charge' : ''}
              </span>
            </td>
            <td className="px-3 py-1.5">
              <Party name={row.partyName} gstin={row.partyGstin} />
            </td>
            <td className="px-3 py-1.5">
              {formatPlaceOfSupply(row.placeOfSupply) ?? '—'}
              <span className="block text-xs text-muted-foreground">{row.interState ? 'Inter-state' : 'Within the state'}</span>
            </td>
            <TaxCells row={row} />
            <td className={`${num} font-medium`}>{formatAmount(row.total)}</td>
            {purchases ? <td className={num}>{formatAmount(row.itcEligible ?? '0', true)}</td> : null}
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t border-border bg-muted/30 font-semibold">
        <tr>
          <td className="px-3 py-2" colSpan={4}>
            Total ({totals.documents} documents)
          </td>
          <TaxCells row={totals} />
          <td className={num}>{formatAmount(totals.total)}</td>
          {purchases ? <td className={num}>{formatAmount(totals.itcEligible ?? '0')}</td> : null}
        </tr>
      </tfoot>
    </table>
  );
}

function ItemRows({ rows, totals, purchases }: { rows: GstItemRow[]; totals: GstRegisterTotals; purchases: boolean }) {
  return (
    <table className="w-full min-w-[64rem] text-sm" data-testid="gst-register-items">
      <thead className="border-b border-border text-xs text-muted-foreground">
        <tr>
          <th className={`${head} text-left`}>Date</th>
          <th className={`${head} text-left`}>Document</th>
          <th className={`${head} text-left`}>{purchases ? 'Supplier' : 'Customer'}</th>
          <th className={`${head} text-left`}>HSN · item</th>
          <th className={`${head} text-right`}>Quantity</th>
          <th className={`${head} text-right`}>Rate</th>
          <TaxHeads />
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={`${row.documentId}:${i}`} className="border-b border-border/60 last:border-0">
            <td className="px-3 py-1.5">{formatDate(row.date)}</td>
            <td className="px-3 py-1.5">
              {row.number}
              <span className="block text-xs text-muted-foreground">{TYPE_LABEL[row.documentType]}</span>
            </td>
            <td className="px-3 py-1.5">
              <Party name={row.partyName} gstin={row.partyGstin} />
            </td>
            <td className="px-3 py-1.5">
              {row.hsn ?? 'No HSN'}
              <span className="block text-xs text-muted-foreground">
                {row.description}
                {purchases && row.itcEligible === false ? ' · no input tax credit' : ''}
              </span>
            </td>
            <td className={num}>
              {Number(row.quantity)} {row.uom}
            </td>
            <td className={num}>{Number(row.rate)}%</td>
            <TaxCells row={row} />
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t border-border bg-muted/30 font-semibold">
        <tr>
          <td className="px-3 py-2" colSpan={6}>
            Total ({totals.documents} documents)
          </td>
          <TaxCells row={totals} />
        </tr>
      </tfoot>
    </table>
  );
}

function HsnTable({ filters }: { filters: { from: string; to: string; registrationId: string; shopId: string; side: 'outward' | 'inward' } }) {
  const { data, isLoading, isError } = useHsnSummary(filters);
  if (isLoading || isError || !data) return <Loading isError={isError} what="HSN summary" />;
  if (data.rows.length === 0) return <Empty />;
  const outward = data.side === 'outward';
  return (
    <div>
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[60rem] text-sm" data-testid="hsn-summary">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              {outward ? <th className={`${head} text-left`}>Supply</th> : null}
              <th className={`${head} text-left`}>HSN</th>
              <th className={`${head} text-left`}>Description</th>
              <th className={`${head} text-right`}>Rate</th>
              <th className={`${head} text-right`}>Quantity</th>
              <TaxHeads />
              <th className={`${head} text-right`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={`${row.b2b ? 'B2B' : 'B2C'}:${row.hsn}:${row.rate}:${row.uom}`} className="border-b border-border/60 last:border-0">
                {outward ? <td className="px-3 py-1.5">{row.b2b ? 'B2B' : 'B2C'}</td> : null}
                <td className="px-3 py-1.5">{row.hsn}</td>
                <td className="px-3 py-1.5">{row.description || '—'}</td>
                <td className={num}>{Number(row.rate)}%</td>
                <td className={num}>
                  {Number(row.quantity)} {row.uom}
                </td>
                <TaxCells row={row} />
                <td className={`${num} font-medium`}>{formatAmount(row.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border bg-muted/30 font-semibold">
            <tr>
              <td className="px-3 py-2" colSpan={outward ? 5 : 4}>
                Total
              </td>
              <TaxCells row={data.totals} />
              <td className={num}>{formatAmount(data.totals.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export default GstRegistersPage;
