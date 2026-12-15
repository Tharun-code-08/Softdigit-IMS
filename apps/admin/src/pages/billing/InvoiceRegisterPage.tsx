import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { paise, saveFile } from '@/lib/lifecycle-api';
import { moneyApi, type RegisterItem } from '@/lib/money-api';

/** This month in India, as YYYY-MM. */
function thisMonthIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 7);
}

const signed = (i: RegisterItem, value: number) => (i.documentType === 'CREDIT_NOTE' ? `− ${paise(value)}` : paise(value));

/**
 * Release 13: every SaaS invoice and credit note issued in a month (India time, as GST returns are filed), with the GST
 * split and the month's totals, and the same as a CSV for the accountant. Each export is audited.
 */
export function InvoiceRegisterPage() {
  const [month, setMonth] = useState(thisMonthIst());
  const [exporting, setExporting] = useState(false);
  const toast = useToast();
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const register = useQuery({ queryKey: ['invoice-register', month], queryFn: () => moneyApi.register(month), enabled: valid });
  const d = register.data;

  const exportCsv = async () => {
    setExporting(true);
    try {
      const file = await moneyApi.registerCsv(month);
      saveFile(file.blob, file.filename);
    } catch (err) {
      toast.show(`Could not export the register: ${errorMessage(err)}`, 'error');
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<RegisterItem>[] = [
    { key: 'date', header: 'Date', className: 'whitespace-nowrap text-slate-600', cell: (i) => new Date(i.issuedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) },
    {
      key: 'number',
      header: 'Number',
      cell: (i) => (
        <span>
          <span className="font-mono text-xs">{i.invoiceNumber}</span>
          {i.documentType === 'CREDIT_NOTE' && <span className="block text-xs text-slate-500">Credit note{i.relatedInvoiceNumber ? ` against ${i.relatedInvoiceNumber}` : ''}</span>}
        </span>
      ),
    },
    { key: 'workspace', header: 'Workspace', cell: (i) => <Link className="underline" to={`/tenants/${i.companyId}/billing`}>{i.companyName}</Link> },
    { key: 'gstin', header: 'Buyer GSTIN', className: 'font-mono text-xs', cell: (i) => i.buyerGstin ?? '—' },
    { key: 'pos', header: 'Place of supply', className: 'text-slate-600', cell: (i) => i.placeOfSupply ?? '—' },
    { key: 'net', header: 'Taxable value', className: 'whitespace-nowrap text-right tabular-nums', cell: (i) => signed(i, i.netPaise) },
    { key: 'cgst', header: 'CGST', className: 'whitespace-nowrap text-right tabular-nums', cell: (i) => (i.cgstPaise ? signed(i, i.cgstPaise) : '—') },
    { key: 'sgst', header: 'SGST', className: 'whitespace-nowrap text-right tabular-nums', cell: (i) => (i.sgstPaise ? signed(i, i.sgstPaise) : '—') },
    { key: 'igst', header: 'IGST', className: 'whitespace-nowrap text-right tabular-nums', cell: (i) => (i.igstPaise ? signed(i, i.igstPaise) : '—') },
    { key: 'total', header: 'Total', className: 'whitespace-nowrap text-right tabular-nums font-medium', cell: (i) => signed(i, i.totalPaise) },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Invoice register"
        description="Every subscription invoice and credit note issued in the month, in India time, with the GST split. Export it for the GST return; each export is recorded on the audit trail."
        actions={
          <>
            <label className="text-sm">
              <span className="mr-2 text-slate-600">Month</span>
              <input type="month" className="rounded-md border border-slate-300 px-2 py-1 text-sm" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
            </label>
            <button type="button" className={buttonClass('secondary')} onClick={exportCsv} disabled={!valid || exporting || !d?.items.length}>
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          </>
        }
      />
      {d && (
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            ['Invoices', d.totals.invoices.count, d.totals.invoices.totalPaise, d.totals.invoices.taxPaise],
            ['Credit notes', d.totals.creditNotes.count, d.totals.creditNotes.totalPaise, d.totals.creditNotes.taxPaise],
            ['Net', null, d.totals.net.totalPaise, d.totals.net.taxPaise],
          ].map(([label, count, total, tax]) => (
            <div key={String(label)} className="rounded-md border border-slate-200 bg-white p-3">
              <dt className="text-xs text-slate-500">{label}{count !== null ? ` (${count})` : ''}</dt>
              <dd className="text-lg font-semibold tabular-nums text-slate-900">{paise(Number(total))}</dd>
              <dd className="text-xs text-slate-500">of which GST {paise(Number(tax))}</dd>
            </div>
          ))}
        </dl>
      )}
      {d?.truncated && <p className="text-sm text-amber-800">Only the first 5,000 documents are shown. Export them by smaller ranges if you need more.</p>}
      <DataTable
        caption={`Invoices and credit notes issued in ${month}`}
        columns={columns}
        rows={valid ? d?.items : []}
        rowKey={(i) => i.id}
        loading={valid && register.isPending}
        error={register.error}
        onRetry={() => register.refetch()}
        empty={valid ? 'No invoices or credit notes were issued this month.' : 'Pick a month.'}
      />
    </section>
  );
}
