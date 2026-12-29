import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { DocumentLink } from '@/components/documents/DocumentLink';
import { documentPath } from '@/lib/apps/document-links';
import { PageHeader } from '@/components/shared/page-header';
import { Input } from '@/components/ui/input';
import { useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { NO_DIMENSION_FILTER } from '@/hooks/accounting/use-dimensions';
import { formatAmount, useGeneralLedger } from '@/hooks/accounting/use-journal-entries';
import { rowOpenProps } from '@/lib/row-open';
import { DimensionFilterFields, DimensionFilterNote } from './DimensionFilterFields';
import { formatDate } from './format-date';
import { StatementState } from './StatementTable';

/** A signed balance (debit positive) as "1,000.00 Dr" / "250.00 Cr". */
export function drCr(balance: string): string {
  const n = Number(balance);
  if (n === 0) return '0.00';
  return `${formatAmount(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`;
}

/** One account's postings in date order, with opening, running and closing balances. */
export function GeneralLedgerPage() {
  const navigate = useNavigate();
  /** Where the line's reference link goes; a line without one has nothing to open. */
  const openDocument = (line: { reference?: string | null; sourceType?: string | null; sourceId?: string | null }) => {
    const to = line.reference ? documentPath(line.sourceType, line.sourceId) : null;
    return to ? () => navigate(to) : undefined;
  };
  const [params, setParams] = useSearchParams();
  const accountId = params.get('accountId') ?? '';
  // A statement links here with its own dates.
  const [from, setFrom] = useState(() => params.get('from') ?? '');
  const [to, setTo] = useState(() => params.get('to') ?? '');
  const { data: accounts } = useGlAccounts();
  const [dimension, setDimension] = useState(NO_DIMENSION_FILTER);
  const { data: ledger, isLoading, isError, error, refetch } = useGeneralLedger(accountId, from, to, dimension);
  const postable = useMemo(
    () => (accounts ?? []).filter((a) => !a.isGroup).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [accounts],
  );

  return (
    <div>
      <PageHeader title="General ledger" description="Every posting to one account, with a running balance" />

      <div className="m-filters mb-4 flex flex-wrap items-end gap-3">
        <label className="m-wide w-full space-y-1 text-sm sm:w-[22rem]">
          <span className="text-xs font-medium text-muted-foreground">Account</span>
          <ChoiceSelect
            aria-label="Account"
            search="accounts"
            emptyLabel="Choose an account…"
            value={accountId}
            onValueChange={(next) => setParams(next ? { accountId: next } : {}, { replace: true })}
            options={postable.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">From</span>
          <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">To</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        <DimensionFilterFields value={dimension} onChange={setDimension} />
      </div>

      {!accountId ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Choose an account to see its ledger.</p>
      ) : isError || isLoading || !ledger ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !ledger} what="general ledger" />
      ) : (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {ledger.account.code} · {ledger.account.name}, {formatDate(ledger.from)} – {formatDate(ledger.to)}
          </p>
          <DimensionFilterNote applied={ledger.dimension} />
          <div className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="sticky top-0 z-10 border-b border-border bg-card text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th data-mobile-cell="title" className="px-3 py-2 font-medium">Reference</th>
                  <th data-mobile-cell="wide" className="px-3 py-2 font-medium">Description</th>
                  <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Debit</th>
                  <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Credit</th>
                  <th className="px-3 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border/60 bg-muted/20">
                  <td className="px-3 py-1.5" colSpan={5}>
                    Opening balance
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums" data-testid="ledger-opening">
                    {drCr(ledger.openingBalance)}
                  </td>
                </tr>
                {ledger.lines.map((line) => (
                  <tr key={line.entryId} className="border-b border-border/60" {...rowOpenProps(openDocument(line))}>
                    <td className="whitespace-nowrap px-3 py-1.5">{formatDate(line.postingDate)}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{line.reference ? <DocumentLink sourceType={line.sourceType} sourceId={line.sourceId}>{line.reference}</DocumentLink> : ''}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">
                      {line.remarks || line.description || ''}
                      {line.dimensions?.length ? (
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          {line.dimensions.map((d) => (
                            <span key={d.dimensionId} className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground" title={d.name}>
                              {d.code}
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(line.debit, true)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(line.credit, true)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{drCr(line.balance)}</td>
                  </tr>
                ))}
                {ledger.lines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">
                      No postings in this range.
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot className="border-t border-border bg-muted/30 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={3}>
                    Total
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAmount(ledger.totals.debit)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAmount(ledger.totals.credit)}</td>
                  <td />
                </tr>
                <tr className="border-t border-border/60">
                  <td className="px-3 py-2" colSpan={5}>
                    Closing balance
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="ledger-closing">
                    {drCr(ledger.closingBalance)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {ledger.truncated ? <p className="mt-2 text-xs text-muted-foreground">Showing the first 5,000 postings. Narrow the dates to see the rest.</p> : null}
        </>
      )}
    </div>
  );
}

export default GeneralLedgerPage;
