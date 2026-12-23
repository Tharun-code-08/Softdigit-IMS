import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGstOverview } from '@/hooks/compliance/use-gst';
import {
  downloadGstReportCsv,
  downloadReturnJson,
  type Gstr1Entry,
  type Gstr1Export,
  type Gstr3b,
  type Gstr3bAmounts,
  type Gstr3bTax,
  type Gstr3bReversalReason,
  type GstDocumentRow,
  type GstDocumentType,
  type GstItemRow,
  type GstRegisterKind,
  type GstRegisterTotals,
  useGstr1,
  useGstr3b,
  useGstr3bLedger,
  useGstRegister,
  useHsnSummary,
  useMarkGstr3bFiled,
  useUndoGstr3bFiling,
} from '@/hooks/compliance/use-gst-reports';
import { monthLabel } from '@/hooks/compliance/use-gstr2b';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatPlaceOfSupply } from '@/lib/gst-states';
import { localDateString } from '@/lib/local-date';
import { formatDate } from '../accounting/format-date';
import { StatementState } from '../accounting/StatementTable';

type Tab = GstRegisterKind | 'hsn' | 'gstr1' | 'gstr3b';
const TABS: { key: Tab; label: string }[] = [
  { key: 'sales', label: 'Sales register' },
  { key: 'purchases', label: 'Purchase register' },
  { key: 'hsn', label: 'HSN summary' },
  { key: 'gstr1', label: 'GSTR-1' },
  { key: 'gstr3b', label: 'GSTR-3B' },
];
const TYPE_LABEL: Record<GstDocumentType, string> = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note', BILL: 'Bill', RETURN: 'Return', BILL_OF_ENTRY: 'Bill of entry' };
const num = 'px-3 py-1.5 text-right tabular-nums';
const head = 'px-3 py-2 font-medium';
const caption = 'text-xs font-medium text-muted-foreground';

/**
 * GST registers: the sales register (invoices, debit notes and credit notes) and the purchase register (supplier bills
 * and returns), by document or by line, the HSN summary, GSTR-1 and GSTR-3B; this month to date unless dates are chosen,
 * for one GSTIN or shop if asked; the registers download as CSV and the returns as the GST portal's JSON.
 */
export function GstRegistersPage() {
  // A link may open a report for a period (?tab=gstr3b&from=…&to=…), as the GSTR-2B reconciliation does.
  const [params] = useSearchParams();
  const linked = (key: string) => params.get(key) ?? '';
  const [tab, setTab] = useState<Tab>(() => (TABS.some((t) => t.key === params.get('tab')) ? (params.get('tab') as Tab) : 'sales'));
  const [view, setView] = useState<'documents' | 'items'>('documents');
  const [side, setSide] = useState<'outward' | 'inward'>('outward');
  const [from, setFrom] = useState(() => linked('from'));
  const [to, setTo] = useState(() => linked('to'));
  const [registrationId, setRegistrationId] = useState(() => linked('registrationId'));
  const [shopId, setShopId] = useState('');
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}/.test(linked('from')) ? linked('from').slice(0, 7) : localDateString().slice(0, 7)));
  const { data: setup } = useGstOverview();
  const filters = { from, to, registrationId, shopId };

  const download = () => {
    if (tab === 'gstr1' || tab === 'gstr3b') {
      downloadReturnJson(tab, { month, registrationId, shopId }).catch((e) => toast.error(getApiErrorMessage(e, `Could not download ${tab === 'gstr1' ? 'GSTR-1' : 'GSTR-3B'}`)));
      return;
    }
    const extra = tab === 'hsn' ? { side } : { view };
    downloadGstReportCsv(tab, { ...filters, ...extra }).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the report')));
  };

  return (
    <div>
      <PageHeader title="GST registers" description="Sales and purchases with their GST, document by document or line by line, and the HSN summary">
        <Button variant="outline" asChild>
          <Link to="/compliance/gst">GST setup</Link>
        </Button>
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Report">
        {TABS.map((t) => (
          <Button key={t.key} size="sm" role="tab" aria-selected={tab === t.key} variant={tab === t.key ? 'default' : 'outline'} onClick={() => setTab(t.key)}>
            {t.label}
          </Button>
        ))}
      </div>

      <div className="m-filters mb-4 flex flex-wrap items-end gap-3">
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
          <ChoiceSelect
            aria-label="GSTIN"
            emptyLabel="All GSTINs"
            value={registrationId}
            onValueChange={(next) => setRegistrationId(next)}
            options={(setup?.registrations ?? []).map((r) => ({ value: r.id, label: `${r.gstin}${r.tradeName || r.legalName ? ` · ${r.tradeName || r.legalName}` : ''}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <ChoiceSelect
            aria-label="Shop"
            emptyLabel="All shops"
            value={shopId}
            onValueChange={(next) => setShopId(next)}
            options={(setup?.shops ?? []).map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </label>
        {tab === 'gstr1' || tab === 'gstr3b' ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Return month</span>
            <Input type="month" aria-label="Return month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
        ) : tab === 'hsn' ? (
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
        <Button variant="outline" onClick={download} disabled={(tab === 'gstr1' || tab === 'gstr3b') && !month}>
          {tab === 'gstr1' ? 'Download GSTR-1 JSON' : tab === 'gstr3b' ? 'Download GSTR-3B JSON' : 'Download CSV'}
        </Button>
      </div>

      {tab === 'gstr1' ? (
        <Gstr1View filters={filters} />
      ) : tab === 'gstr3b' ? (
        <Gstr3bView
          filters={filters}
          month={month}
          onShowMonth={() => {
            if (!/^\d{4}-\d{2}$/.test(month)) return;
            setFrom(`${month}-01`);
            setTo(lastDayOf(month));
          }}
        />
      ) : tab === 'hsn' ? (
        <HsnTable filters={{ ...filters, side }} />
      ) : (
        <RegisterTable kind={tab} filters={{ ...filters, view }} />
      )}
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

function Loading({ isError, what, error, onRetry }: { isError: boolean; what: string; error?: unknown; onRetry?: () => void }) {
  return <StatementState isError={isError} isLoading={!isError} what={what} error={error} onRetry={onRetry} />;
}

const Empty = () => <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing in this range." />;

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
  const { data, isLoading, isError, error, refetch } = useGstRegister(kind, filters);
  const purchases = kind === 'purchases';
  if (isLoading || isError || !data) return <Loading isError={isError} error={error} onRetry={() => void refetch()} what={purchases ? 'purchase register' : 'sales register'} />;
  if (data.rows.length === 0) return <Empty />;
  return (
    <div>
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <div className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card">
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
      <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
        <tr>
          <th className={`${head} text-left`}>Date</th>
          <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
          <th className={`${head} text-left`}>{purchases ? 'Supplier' : 'Customer'}</th>
          <th className={`${head} text-left`}>Place of supply</th>
          <TaxHeads />
          <th data-mobile-cell="amount" className={`${head} text-right`}>Total</th>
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
      <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
        <tr>
          <th className={`${head} text-left`}>Date</th>
          <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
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
  const { data, isLoading, isError, error, refetch } = useHsnSummary(filters);
  if (isLoading || isError || !data) return <Loading isError={isError} error={error} onRetry={() => void refetch()} what="HSN summary" />;
  if (data.rows.length === 0) return <Empty />;
  const outward = data.side === 'outward';
  return (
    <div>
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[60rem] text-sm" data-testid="hsn-summary">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              {outward ? <th data-mobile-cell="value" className={`${head} text-left`}>Supply</th> : null}
              <th data-mobile-cell="title" className={`${head} text-left`}>HSN</th>
              <th data-mobile-cell="wide" className={`${head} text-left`}>Description</th>
              <th className={`${head} text-right`}>Rate</th>
              <th className={`${head} text-right`}>Quantity</th>
              <TaxHeads />
              <th data-mobile-cell="amount" className={`${head} text-right`}>Total</th>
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

const SECTION_LABEL: Record<string, string> = {
  B2B: 'B2B invoices (4A)',
  B2CL: 'B2C large, inter-state above ₹1 lakh (5)',
  B2CS: 'B2C small (7)',
  EXP: 'Exports (6A)',
  CDNR: 'Notes to registered buyers (9B)',
  CDNUR: 'Notes to unregistered buyers (9B)',
  NIL: 'Nil-rated supplies (8)',
};
const NIL_LABEL: Record<string, string> = { INTRB2B: 'Inter-state, to registered', INTRAB2B: 'Within the state, to registered', INTRB2C: 'Inter-state, to unregistered', INTRAB2C: 'Within the state, to unregistered' };
const DOC_LABEL: Record<string, string> = { INVOICE: 'Invoices', DEBIT_NOTE: 'Debit notes', CREDIT_NOTE: 'Credit notes' };
/** GSTR-1's invoice and note types other than regular (slice 9.3). */
const GSTR1_TYPE_LABEL: Record<string, string> = { SEWP: 'SEZ, with IGST (6B)', SEWOP: 'SEZ, without IGST (6B)', DE: 'Deemed export (6C)', EXPWP: 'on an export with IGST', EXPWOP: 'on an export without IGST' };

/** Table 6A: exports, with or without IGST, and their port and shipping bill (slice 9.3). */
function Gstr1Exports({ entries }: { entries: Gstr1Export[] }) {
  if (!entries.length) return null;
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{SECTION_LABEL.EXP}</h3>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[48rem] text-sm" data-testid="gstr1-exp">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
              <th className={`${head} text-left`}>Buyer</th>
              <th className={`${head} text-left`}>Port and shipping bill</th>
              <th data-mobile-cell="wide" className={`${head} text-left`}>Rates</th>
              <th data-mobile-cell="amount" className={`${head} text-right`}>Value</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.number} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-1.5">
                  {e.number}
                  <span className="block text-xs text-muted-foreground">
                    {formatDate(e.date)} · {e.exportType === 'WPAY' ? 'with IGST' : 'without IGST (LUT)'}
                  </span>
                </td>
                <td className="px-3 py-1.5">{e.partyName}</td>
                <td className="px-3 py-1.5">
                  {e.portCode && e.shippingBillNumber ? (
                    `${e.portCode} · ${e.shippingBillNumber}${e.shippingBillDate ? ` (${formatDate(e.shippingBillDate)})` : ''}`
                  ) : (
                    <span className="text-amber-700 dark:text-amber-300">Not given yet</span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-xs">{e.items.map((i) => `${Number(i.rate)}% on ${formatAmount(i.taxable)}`).join(', ')}</td>
                <td className={num}>{formatAmount(e.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Gstr1Entries({ title, entries, testId }: { title: string; entries: Gstr1Entry[]; testId: string }) {
  if (!entries.length) return null;
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[44rem] text-sm" data-testid={testId}>
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
              <th className={`${head} text-left`}>Buyer</th>
              <th className={`${head} text-left`}>Place of supply</th>
              <th data-mobile-cell="wide" className={`${head} text-left`}>Rates</th>
              <th data-mobile-cell="amount" className={`${head} text-right`}>Value</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.number} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-1.5">
                  {e.number}
                  <span className="block text-xs text-muted-foreground">
                    {formatDate(e.date)}
                    {e.noteType ? ` · ${e.noteType === 'C' ? 'credit' : 'debit'} note${e.against ? ` on ${e.against}` : ''}` : ''}
                    {e.invoiceType && e.invoiceType !== 'R' ? ` · ${GSTR1_TYPE_LABEL[e.invoiceType]}` : ''}
                    {e.exportType ? ` · ${GSTR1_TYPE_LABEL[e.exportType]}` : ''}
                  </span>
                </td>
                <td className="px-3 py-1.5">
                  <Party name={e.partyName} gstin={e.partyGstin} />
                </td>
                <td className="px-3 py-1.5">{formatPlaceOfSupply(e.placeOfSupply) ?? '—'}</td>
                <td className="px-3 py-1.5 text-xs">{e.items.map((i) => `${Number(i.rate)}% on ${formatAmount(i.taxable)}`).join(', ')}</td>
                <td className={num}>{formatAmount(e.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Gstr1View({ filters }: { filters: { from: string; to: string; registrationId: string; shopId: string } }) {
  const { data, isLoading, isError, error, refetch } = useGstr1(filters);
  if (isLoading || isError || !data) return <Loading isError={isError} error={error} onRetry={() => void refetch()} what="GSTR-1" />;
  return (
    <div className="space-y-5">
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <p className="text-sm">
        {data.gstin ? `For GSTIN ${data.gstin}` : data.gstins.length > 1 ? `These shops file under ${data.gstins.length} GSTINs; choose one to download its return.` : 'These shops have no GSTIN.'}
      </p>
      {data.warnings.length ? (
        <ul role="alert" className="list-disc space-y-1 rounded-lg border border-amber-300/50 bg-amber-50/50 p-3 pl-8 text-sm dark:bg-amber-950/20" data-testid="gstr1-warnings">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {data.summary.length === 0 ? (
        <Empty />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[48rem] text-sm" data-testid="gstr1-summary">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className={`${head} text-left`}>Table</th>
                <th className={`${head} text-right`}>Documents</th>
                <TaxHeads />
              </tr>
            </thead>
            <tbody>
              {data.summary.map((s) => (
                <tr key={s.section} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-1.5">{SECTION_LABEL[s.section]}</td>
                  <td className={num}>{s.documents}</td>
                  <TaxCells row={s} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Gstr1Entries title={SECTION_LABEL.B2B} entries={data.b2b} testId="gstr1-b2b" />
      <Gstr1Entries title={SECTION_LABEL.B2CL} entries={data.b2cl} testId="gstr1-b2cl" />
      {data.b2cs.length ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold">{SECTION_LABEL.B2CS}</h3>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[44rem] text-sm" data-testid="gstr1-b2cs">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th className={`${head} text-left`}>Place of supply</th>
                  <th className={`${head} text-right`}>Rate</th>
                  <TaxHeads />
                </tr>
              </thead>
              <tbody>
                {data.b2cs.map((r) => (
                  <tr key={`${r.supplyType}:${r.placeOfSupply}:${r.rate}`} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-1.5">
                      {formatPlaceOfSupply(r.placeOfSupply) ?? '—'}
                      <span className="block text-xs text-muted-foreground">{r.supplyType === 'INTER' ? 'Inter-state' : 'Within the state'}</span>
                    </td>
                    <td className={num}>{Number(r.rate)}%</td>
                    <TaxCells row={r} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <Gstr1Exports entries={data.exp ?? []} />
      <Gstr1Entries title={SECTION_LABEL.CDNR} entries={data.cdnr} testId="gstr1-cdnr" />
      <Gstr1Entries title={SECTION_LABEL.CDNUR} entries={data.cdnur} testId="gstr1-cdnur" />
      {data.nil.length ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold">{SECTION_LABEL.NIL}</h3>
          <ul className="space-y-1 text-sm" data-testid="gstr1-nil">
            {data.nil.map((n) => (
              <li key={n.supplyType}>
                {NIL_LABEL[n.supplyType]}: <span className="font-medium tabular-nums">{formatAmount(n.nilRated)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data.documents.length ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold">Documents issued (13)</h3>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[40rem] text-sm" data-testid="gstr1-documents">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th className={`${head} text-left`}>Documents</th>
                  <th className={`${head} text-left`}>From</th>
                  <th className={`${head} text-left`}>To</th>
                  <th data-mobile-cell="amount" className={`${head} text-right`}>Total</th>
                  <th className={`${head} text-right`}>Cancelled</th>
                  <th className={`${head} text-right`}>Issued</th>
                </tr>
              </thead>
              <tbody>
                {data.documents.map((d) => (
                  <tr key={`${d.kind}:${d.from}`} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-1.5">{DOC_LABEL[d.kind]}</td>
                    <td className="px-3 py-1.5">{d.from}</td>
                    <td className="px-3 py-1.5">{d.to}</td>
                    <td className={num}>{d.total}</td>
                    <td className={num}>{d.cancelled}</td>
                    <td className={num}>{d.issued}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Gstr3bRows({ rows, withTaxable, testId }: { rows: [string, Gstr3bAmounts][]; withTaxable: boolean; testId: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[44rem] text-sm" data-testid={testId}>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th className={`${head} text-left`}>Nature of supplies</th>
            {withTaxable ? <th className={`${head} text-right`}>Taxable</th> : null}
            <th className={`${head} text-right`}>IGST</th>
            <th className={`${head} text-right`}>CGST</th>
            <th className={`${head} text-right`}>SGST</th>
            <th className={`${head} text-right`}>Cess</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a]) => (
            <tr key={label} className="border-b border-border/60 last:border-0">
              <td className="px-3 py-1.5">{label}</td>
              {withTaxable ? <td className={num}>{formatAmount(a.taxable, true)}</td> : null}
              <td className={num}>{formatAmount(a.igst, true)}</td>
              <td className={num}>{formatAmount(a.cgst, true)}</td>
              <td className={num}>{formatAmount(a.sgst, true)}</td>
              <td className={num}>{formatAmount(a.cess, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const taxRow = (t: Gstr3bTax): Gstr3bAmounts => ({ taxable: '0', ...t });

/** Where table 4's credit comes from: the month's GSTR-2B (slice 9.2) with a link to its reconciliation, or the books. */
function ItcSource({ data }: { data: Gstr3b }) {
  if (data.itcSource === 'GSTR2B' && data.gstr2b) {
    return (
      <p className="mb-2 rounded-md border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" data-testid="gstr3b-itc-source">
        Credit as the GSTR-2B for {monthLabel(data.gstr2b.period)} shows it, reconciled with your bills.{' '}
        <Link to={`/compliance/gst/gstr-2b?id=${data.gstr2b.id}`} className="font-medium underline underline-offset-4">
          Open the reconciliation
        </Link>
      </p>
    );
  }
  return (
    <p className="mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" data-testid="gstr3b-itc-source">
      Credit from the books.{' '}
      <Link to="/compliance/gst/gstr-2b" className="font-medium underline underline-offset-4">
        GSTR-2B reconciliation
      </Link>
    </p>
  );
}

/** What 4(B)(2) is made of, when it comes from the GSTR-2B. */
function ReversedBreakdown({ breakdown }: { breakdown: NonNullable<Gstr3b['itcReversedBreakdown']> }) {
  const rows: [string, Gstr3bAmounts][] = (
    [
      ['Credit notes from suppliers', breakdown.creditNotes],
      ['Documents not in your books (or matches not confirmed)', breakdown.notInBooks],
      ['Tax above the bill on mismatches not accepted', breakdown.aboveBooks],
      ['Amendments that lower a document', breakdown.amendmentsDown],
    ] as [string, Gstr3bTax][]
  )
    .filter(([, t]) => Number(t.igst) + Number(t.cgst) + Number(t.sgst) + Number(t.cess) !== 0)
    .map(([label, t]) => [label, taxRow(t)]);
  if (!rows.length) return null;
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-xs font-medium text-muted-foreground">(B)(2) is made of</h4>
      <Gstr3bRows testId="gstr3b-itc-reversed" withTaxable={false} rows={rows} />
    </div>
  );
}

/** The month (YYYY-MM) when the period is exactly one calendar month, else null. */
export function wholeMonth(period: { from: string; to: string }): string | null {
  if (!period.from.endsWith('-01')) return null;
  const [y, m] = period.from.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) === period.to ? period.from.slice(0, 7) : null;
}

const taxTotal = (t: Gstr3bTax) => (Number(t.igst) + Number(t.cgst) + Number(t.sgst) + Number(t.cess)).toFixed(2);
const REASON: Record<Gstr3bReversalReason, string> = { NOT_IN_BOOKS: 'Bill not in your books then', ABOVE_BOOKS: 'Tax above the bill then' };

/** 4(D)(1) document by document: credit an earlier filed month reversed and this month takes back. */
function ReclaimedDocuments({ rows }: { rows: Gstr3b['itcReclaimed'] }) {
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-xs font-medium text-muted-foreground">(D)(1) is made of: credit reversed in an earlier month and taken back now (also in (A)(5))</h4>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[34rem] text-sm" data-testid="gstr3b-itc-reclaimed">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th className={`${head} text-left`}>Reversed in</th>
              <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
              <th className={`${head} text-left`}>Why it was reversed</th>
              <th className={`${head} text-right`}>Taken back now (total tax)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.month}-${r.document}`} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-1.5">{monthLabel(r.month)}</td>
                <td className="px-3 py-1.5">{r.document}</td>
                <td className="px-3 py-1.5">{r.reason ? REASON[r.reason] : '—'}</td>
                <td className={num}>{formatAmount(taxTotal(r.reclaimed))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Marking the month's GSTR-3B as filed (slice 9.7), undoing the latest, and the GSTIN's reclaim ledger: what each filed
 * month reversed under 4(B)(2) that may be taken back, what it took back under 4(D)(1), and what is still owed.
 */
function FilingPanel({ data, gstin, month, registrationId }: { data: Gstr3b; gstin: string; month: string; registrationId: string }) {
  const user = useAuthStore((s) => s.user);
  const canAct = hasPermission(user, 'compliance:write');
  const ledger = useGstr3bLedger(gstin);
  const mark = useMarkGstr3bFiled();
  const undo = useUndoGstr3bFiling();
  const [filedOn, setFiledOn] = useState(() => localDateString());
  const [arn, setArn] = useState('');
  const [undoing, setUndoing] = useState(false);
  const [reason, setReason] = useState('');
  const months = ledger.data?.find((l) => l.gstin === gstin)?.months ?? [];
  const latest = months[months.length - 1];
  const filing = data.filing;

  const submit = () =>
    mark.mutate(
      { month, registrationId: registrationId || undefined, filedOn, arn: arn.trim() || undefined },
      {
        onSuccess: (r) => {
          toast.success(`GSTR-3B for ${monthLabel(month)} marked as filed`);
          setArn('');
          if (Number(taxTotal(r.reversed)) > 0) toast.message(`${formatAmount(taxTotal(r.reversed))} of credit reversed under 4(B)(2) is kept, to take back in a later month once its bills are matched`);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not mark it as filed')),
      },
    );
  const confirmUndo = () =>
    filing &&
    undo.mutate(
      { id: filing.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${monthLabel(month)} is no longer marked as filed`);
          setUndoing(false);
          setReason('');
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not undo it')),
      },
    );

  return (
    <section data-testid="gstr3b-filing">
      <h3 className="mb-1 text-sm font-semibold">Filing</h3>
      {filing ? (
        <div className="space-y-2 text-sm">
          <p>
            Marked as filed on {formatDate(filing.filedOn)}
            {filing.arn ? `, ARN ${filing.arn}` : ''}. Credit for {monthLabel(month)} that a later month may take back, and what it took back, are kept as they were then.
          </p>
          {canAct && latest?.id === filing.id ? (
            undoing ? (
              <div className="m-fields flex flex-wrap items-end gap-2">
                <label className="space-y-1">
                  <span className={caption}>Why undo it?</span>
                  <Input aria-label="Why undo it" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Marked before the portal accepted it" className="w-72" />
                </label>
                <Button size="sm" variant="destructive" disabled={reason.trim().length < 5 || undo.isPending} onClick={confirmUndo}>
                  Undo filing
                </Button>
                <Button size="sm" variant="outline" onClick={() => setUndoing(false)}>
                  Keep it
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setUndoing(true)}>
                Undo filing
              </Button>
            )
          ) : null}
        </div>
      ) : canAct ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            Once you have filed this GSTR-3B on the GST portal, mark it here. The credit reversed under 4(B)(2) for bills not yet in your books is kept, and taken back in 4(D)(1) in the month
            its bill is matched. Mark months in order.
          </p>
          {data.itcReclaimable && Number(taxTotal(data.itcReclaimable)) > 0 ? (
            <p data-testid="gstr3b-reclaimable">
              {formatAmount(taxTotal(data.itcReclaimable))} on {data.itcReclaimable.documents} document{data.itcReclaimable.documents === 1 ? '' : 's'} may be taken back later.
            </p>
          ) : null}
          <div className="m-fields flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className={caption}>Filed on</span>
              <Input type="date" aria-label="Filed on" value={filedOn} onChange={(e) => setFiledOn(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className={caption}>ARN (optional)</span>
              <Input aria-label="ARN" value={arn} onChange={(e) => setArn(e.target.value)} placeholder="AA290926012345X" className="w-56" />
            </label>
            <Button size="sm" disabled={!filedOn || mark.isPending} onClick={submit}>
              Mark as filed
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Not marked as filed.</p>
      )}
      {months.length ? (
        <div className="mt-3">
          <h4 className="mb-1 text-xs font-medium text-muted-foreground">Credit reversed and taken back, months marked as filed for {gstin}</h4>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[36rem] text-sm" data-testid="gstr3b-reclaim-ledger">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th className={`${head} text-left`}>Month</th>
                  <th className={`${head} text-left`}>Filed on</th>
                  <th className={`${head} text-right`}>Reversed, to take back (total tax)</th>
                  <th className={`${head} text-right`}>Taken back</th>
                  <th className={`${head} text-right`}>Still to take back</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.id} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-1.5">{monthLabel(m.month)}</td>
                    <td className="px-3 py-1.5">
                      {formatDate(m.filedOn)}
                      {m.itcSource === 'BOOKS' ? <span className="text-muted-foreground"> · credit from the books</span> : null}
                    </td>
                    <td className={num}>{formatAmount(taxTotal(m.reversed))}</td>
                    <td className={num}>{formatAmount(taxTotal(m.reclaimed))}</td>
                    <td className={num}>{formatAmount(taxTotal(m.balance))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            The GST portal keeps the same in its Electronic Credit Reversal and Re-claimed Statement, with any balance you reported before using this app. It checks 4(D)(1) against that statement.
          </p>
        </div>
      ) : null}
    </section>
  );
}

const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

function Gstr3bView({ filters, month, onShowMonth }: { filters: { from: string; to: string; registrationId: string; shopId: string }; month: string; onShowMonth: () => void }) {
  const { data, isLoading, isError, error, refetch } = useGstr3b(filters);
  if (isLoading || isError || !data) return <Loading isError={isError} error={error} onRetry={() => void refetch()} what="GSTR-3B" />;
  return (
    <div className="space-y-5">
      <Period period={data.period} chosen={Boolean(filters.from || filters.to)} />
      <p className="text-sm">
        {data.gstin ? `For GSTIN ${data.gstin}` : data.gstins.length > 1 ? `These shops file under ${data.gstins.length} GSTINs; choose one to download its return.` : 'These shops have no GSTIN.'}
      </p>
      <section>
        <h3 className="mb-1 text-sm font-semibold">3.1 Outward supplies, and inward supplies under reverse charge</h3>
        <Gstr3bRows
          testId="gstr3b-supplies"
          withTaxable
          rows={[
            ['(a) Outward taxable supplies', data.outward.taxable],
            ['(b) Zero-rated supplies', data.outward.zeroRated],
            ['(c) Nil-rated and exempt supplies', data.outward.nilExempt],
            ['(d) Inward supplies under reverse charge', data.outward.reverseCharge],
            ['(e) Non-GST supplies', data.outward.nonGst],
          ]}
        />
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">3.2 Inter-state supplies to unregistered persons</h3>
        {data.interStateUnregistered.length ? (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[30rem] text-sm" data-testid="gstr3b-inter-state">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th className={`${head} text-left`}>Place of supply</th>
                  <th className={`${head} text-right`}>Taxable</th>
                  <th className={`${head} text-right`}>IGST</th>
                </tr>
              </thead>
              <tbody>
                {data.interStateUnregistered.map((r) => (
                  <tr key={r.placeOfSupply} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-1.5">{formatPlaceOfSupply(r.placeOfSupply) ?? '—'}</td>
                    <td className={num}>{formatAmount(r.taxable)}</td>
                    <td className={num}>{formatAmount(r.igst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">None.</p>
        )}
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">4 Input tax credit</h3>
        <ItcSource data={data} />
        <Gstr3bRows
          testId="gstr3b-itc"
          withTaxable={false}
          rows={[
            ['(A)(1) Import of goods', data.itc.importGoods],
            ['(A)(2) Import of services', data.itc.importServices],
            ['(A)(3) Inward supplies under reverse charge', data.itc.reverseCharge],
            ['(A)(4) From ISD', data.itc.isd],
            ['(A)(5) All other credit', data.itc.others],
            ['(B)(1) Reversed: section 17(5) and rules 38, 42, 43', data.itc.reversedRules],
            ['(B)(2) Reversed: others', data.itc.reversedOthers],
            ['(C) Net credit available', data.itc.net],
            ['(D)(1) Reclaimed: reversed under (B)(2) earlier', data.itc.reclaimed],
            ['(D)(2) Not available: section 16(4) and place of supply', data.itc.ineligible],
          ]}
        />
        {data.itcReversedBreakdown ? <ReversedBreakdown breakdown={data.itcReversedBreakdown} /> : null}
        {data.itcReclaimed.length ? <ReclaimedDocuments rows={data.itcReclaimed} /> : null}
        {data.itcNotes.length ? (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground" data-testid="gstr3b-itc-notes">
            {data.itcNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
      </section>
      {data.gstin && wholeMonth(data.period) && !filters.shopId ? (
        <FilingPanel data={data} gstin={data.gstin} month={wholeMonth(data.period)!} registrationId={filters.registrationId} />
      ) : data.gstin && !filters.shopId ? (
        <section data-testid="gstr3b-filing-hint">
          <h3 className="mb-1 text-sm font-semibold">Filing</h3>
          <p className="text-sm text-muted-foreground">
            A GSTR-3B is filed for one whole month. Show a whole month to mark it as filed and to see the credit it takes back.{' '}
            {/^\d{4}-\d{2}$/.test(month) ? (
              <Button size="sm" variant="outline" onClick={onShowMonth}>
                Show {monthLabel(month)}
              </Button>
            ) : null}
          </p>
        </section>
      ) : null}
      <section>
        <h3 className="mb-1 text-sm font-semibold">5 Exempt, nil-rated and non-GST inward supplies</h3>
        <p className="text-sm" data-testid="gstr3b-exempt">
          Inter-state <span className="font-medium tabular-nums">{formatAmount(data.inwardExempt.interState)}</span> · within the state{' '}
          <span className="font-medium tabular-nums">{formatAmount(data.inwardExempt.intraState)}</span>
        </p>
      </section>
      {Number(data.reverseChargeCash.igst) + Number(data.reverseChargeCash.cgst) + Number(data.reverseChargeCash.sgst) + Number(data.reverseChargeCash.cess) > 0 ? (
        <p className="text-sm text-muted-foreground">
          Tax on reverse charge supplies is paid in cash, not from credit: IGST {formatAmount(data.reverseChargeCash.igst)}, CGST {formatAmount(data.reverseChargeCash.cgst)}, SGST{' '}
          {formatAmount(data.reverseChargeCash.sgst)}, cess {formatAmount(data.reverseChargeCash.cess)}.
        </p>
      ) : null}
    </div>
  );
}

export default GstRegistersPage;
