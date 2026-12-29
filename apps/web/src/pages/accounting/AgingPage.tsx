import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { DocumentLink } from '@/components/documents/DocumentLink';
import { Fragment, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { type AgingBasis, type AgingSide, useAging } from '@/hooks/accounting/use-party-reports';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from './format-date';
import { BooksNotSetUp, booksNotSetUp } from './StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** Receivable or payable aging: what each party owes (or is owed) now, by how overdue it is. */
export function AgingPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const side: AgingSide = params.get('side') === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
  const setSide = (next: AgingSide) =>
    setParams(
      (cur) => {
        const out = new URLSearchParams(cur);
        if (next === 'PAYABLE') out.set('side', 'PAYABLE');
        else out.delete('side');
        return out;
      },
      { replace: true },
    );
  const [basis, setBasis] = useState<AgingBasis>('DUE_DATE');
  const [bucketText, setBucketText] = useState('');
  const [buckets, setBuckets] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { data: aging, isLoading, isError, error, refetch } = useAging({ side, basis, buckets: buckets || undefined, detail: true });
  const partyType = side === 'RECEIVABLE' ? 'CUSTOMER' : 'SUPPLIER';

  return (
    <div>
      <PageHeader title={side === 'RECEIVABLE' ? 'Receivables aging' : 'Payables aging'} description="Open invoices or bills by how overdue they are, with credit not yet set against them" />

      <div className="m-filters mb-4 flex flex-wrap items-end gap-3">
        <div className="m-wide flex gap-2 max-md:[&>button]:flex-1" role="group" aria-label="Side">
          {(['RECEIVABLE', 'PAYABLE'] as const).map((s) => (
            <Button key={s} size="sm" variant={side === s ? 'default' : 'outline'} aria-pressed={side === s} onClick={() => setSide(s)}>
              {s === 'RECEIVABLE' ? 'Customers' : 'Suppliers'}
            </Button>
          ))}
        </div>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Age by</span>
          <ChoiceSelect
            aria-label="Age by"
            className="w-60"
            value={basis}
            onValueChange={(next) => setBasis(next as AgingBasis)}
            options={[{ value: 'DUE_DATE', label: 'Days overdue' }, { value: 'POSTING_DATE', label: 'Days since the document' }]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Buckets (days)</span>
          <Input
            aria-label="Buckets"
            className="w-40"
            placeholder="30,60,90,120"
            value={bucketText}
            onChange={(e) => setBucketText(e.target.value.replace(/[^0-9,]/g, ''))}
            onBlur={() => setBuckets(bucketText.replace(/,+$/, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setBuckets(bucketText.replace(/,+$/, ''));
            }}
          />
        </label>
        {aging ? <p className="pb-2 text-sm text-muted-foreground">As of {formatDate(aging.asOf)}</p> : null}
      </div>

      {isError ? (
        booksNotSetUp(error) ? (
          <BooksNotSetUp />
        ) : (
          <FormErrorBanner
            message={`${getApiErrorMessage(error, 'Could not load the aging.')} Buckets are rising whole days, e.g. 30,60,90.`}
            onRetry={() => void refetch()}
          />
        )
      ) : isLoading || !aging ? (
        <div className="h-48 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading aging" />
      ) : aging.rows.length === 0 ? (
        <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing is open." />
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card">
          <table data-mobile="scroll" className="w-full min-w-[56rem] text-sm" data-testid="aging-table">
            <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{side === 'RECEIVABLE' ? 'Customer' : 'Supplier'}</th>
                {aging.columns.map((c) => (
                  <th key={c} className="px-3 py-2 text-right font-medium">
                    {c}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Open</th>
                <th className="px-3 py-2 text-right font-medium">Unallocated</th>
                <th className="px-3 py-2 text-right font-medium">Net</th>
              </tr>
            </thead>
            <tbody>
              {aging.rows.map((row) => (
                <Fragment key={row.partyId}>
                  <tr className="border-b border-border/60" {...rowOpenProps(() => navigate(`/accounting/reports/party-ledger?partyType=${partyType}&partyId=${row.partyId}`))}>
                    <td className="px-3 py-1.5">
                      <button
                        type="button"
                        className="mr-1 inline-flex h-6 w-6 items-center justify-center rounded text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                        aria-expanded={open === row.partyId}
                        aria-label={`Documents of ${row.partyName}`}
                        onClick={() => setOpen(open === row.partyId ? null : row.partyId)}
                      >
                        <span aria-hidden>{open === row.partyId ? '▾' : '▸'}</span>
                      </button>
                      <Link to={`/accounting/reports/party-ledger?partyType=${partyType}&partyId=${row.partyId}`} className="hover:underline">
                        {row.partyName}
                      </Link>
                    </td>
                    {row.buckets.map((b, i) => (
                      <td key={i} className={cn(cell, basis === 'DUE_DATE' && i > 0 && Number(b) > 0 && 'text-destructive')}>
                        {formatAmount(b, true)}
                      </td>
                    ))}
                    <td className={cell}>{formatAmount(row.total, true)}</td>
                    <td className={cell}>{Number(row.unallocated) ? `−${formatAmount(row.unallocated)}` : ''}</td>
                    <td className={cn(cell, 'font-medium')}>{formatAmount(row.net)}</td>
                  </tr>
                  {open === row.partyId
                    ? (row.documents ?? []).map((doc) => (
                        <tr key={doc.id} className="border-b border-border/40 bg-muted/20 text-xs">
                          <td className="py-1 pl-10 pr-3">
                            <DocumentLink sourceType={doc.kind} sourceId={doc.id} className="font-mono">{doc.number}</DocumentLink>
                            {doc.kind === 'DEBIT_NOTE' ? <span className="ml-1 text-muted-foreground">(debit note)</span> : null}
                            <span className="ml-2 text-muted-foreground">
                              {formatDate(doc.documentDate)}
                              {doc.dueDate ? ` · due ${formatDate(doc.dueDate)}` : ''}
                              {basis === 'DUE_DATE' ? (doc.days > 0 ? ` · ${doc.days} days overdue` : '') : ` · ${doc.days} days old`}
                            </span>
                          </td>
                          {aging.columns.map((_, i) => (
                            <td key={i} className={cell}>
                              {doc.bucket === i ? formatAmount(doc.open) : ''}
                            </td>
                          ))}
                          <td className={cell}>{formatAmount(doc.open)}</td>
                          <td />
                          <td />
                        </tr>
                      ))
                    : null}
                </Fragment>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 font-semibold" data-testid="aging-totals">
              <tr>
                <td className="px-3 py-2">Total</td>
                {aging.totals.buckets.map((b, i) => (
                  <td key={i} className={cell}>
                    {formatAmount(b, true)}
                  </td>
                ))}
                <td className={cell}>{formatAmount(aging.totals.total)}</td>
                <td className={cell}>{Number(aging.totals.unallocated) ? `−${formatAmount(aging.totals.unallocated)}` : ''}</td>
                <td className={cell}>{formatAmount(aging.totals.net)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export default AgingPage;
