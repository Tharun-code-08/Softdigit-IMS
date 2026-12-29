import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { DocumentLink } from '@/components/documents/DocumentLink';
import { documentPath } from '@/lib/apps/document-links';
import { PageHeader } from '@/components/shared/page-header';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { SOURCE_LABEL, usePartyLedger } from '@/hooks/accounting/use-party-reports';
import { useCustomers } from '@/hooks/use-customers';
import { useSuppliers } from '@/hooks/use-suppliers';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from './format-date';
import { drCr } from './GeneralLedgerPage';
import { StatementFilterBar, StatementState } from './StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** One customer's or supplier's ledger: every invoice, bill, payment, note and journal on their account, with a running balance. */
export function PartyLedgerPage() {
  const navigate = useNavigate();
  /** Where the line's reference link goes; a line without one has nothing to open. */
  const openDocument = (line: { reference?: string | null; sourceType?: string | null; sourceId?: string | null }) => {
    const to = line.reference ? documentPath(line.sourceType, line.sourceId) : null;
    return to ? () => navigate(to) : undefined;
  };
  const [params, setParams] = useSearchParams();
  const partyType = params.get('partyType') === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';
  const partyId = params.get('partyId') ?? '';
  const [from, setFrom] = useState(() => params.get('from') ?? '');
  const [to, setTo] = useState(() => params.get('to') ?? '');
  const customers = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers } = useSuppliers(undefined, undefined, { fetchAll: true });
  const { data: ledger, isLoading, isError, error, refetch } = usePartyLedger({ partyType, partyId, from, to });
  const parties = partyType === 'CUSTOMER' ? (customers.data ?? []).map((c) => ({ id: c.id, name: c.customerName })) : (suppliers ?? []).map((s) => ({ id: s.id, name: s.supplierName }));

  return (
    <div>
      <PageHeader title={ledger ? ledger.partyName : 'Party ledger'} description="Every posting to the customer's or supplier's account, with a running balance" />
      <div className="m-filters mb-3 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Kind</span>
          <ChoiceSelect
            aria-label="Kind"
            className="w-36"
            value={partyType}
            onValueChange={(next) => setParams({ partyType: next }, { replace: true })}
            options={[{ value: 'CUSTOMER', label: 'Customer' }, { value: 'SUPPLIER', label: 'Supplier' }]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">{partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}</span>
          <ChoiceSelect
            aria-label={partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}
            className="w-64"
            search={partyType === 'CUSTOMER' ? 'customers' : 'suppliers'}
            emptyLabel="Choose…"
            value={partyId}
            onValueChange={(next) => setParams(next ? { partyType, partyId: next } : { partyType }, { replace: true })}
            options={parties.map((p) => ({ value: p.id, label: p.name }))}
          />
        </label>
      </div>
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} range={ledger} />

      {!partyId ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Choose a customer or supplier.</p>
      ) : isError || isLoading || !ledger ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !ledger} what="ledger" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[44rem] text-sm" data-testid="party-ledger">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Date</th>
                <th data-mobile-cell="title" className="px-3 py-2 text-left font-medium">Document</th>
                <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Debit</th>
                <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Credit</th>
                <th className="px-3 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/60 text-muted-foreground">
                <td className="px-3 py-1.5" colSpan={4}>
                  Opening balance
                </td>
                <td className={cell}>{drCr(ledger.openingBalance)}</td>
              </tr>
              {ledger.lines.map((line) => (
                <tr key={line.entryId} className="border-b border-border/60 last:border-0" {...rowOpenProps(openDocument(line))}>
                  <td className="px-3 py-1.5">{formatDate(line.postingDate)}</td>
                  <td className="px-3 py-1.5">
                    <span className="text-xs text-muted-foreground">{SOURCE_LABEL[line.sourceType] ?? line.sourceType}</span> {line.reference ? <DocumentLink sourceType={line.sourceType} sourceId={line.sourceId} className="font-mono text-xs">{line.reference}</DocumentLink> : null}
                  </td>
                  <td className={cell}>{formatAmount(line.debit, true)}</td>
                  <td className={cell}>{formatAmount(line.credit, true)}</td>
                  <td className={cell}>{drCr(line.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 font-semibold" data-testid="party-ledger-totals">
              <tr>
                <td className="px-3 py-2" colSpan={2}>
                  Closing balance
                </td>
                <td className={cell}>{formatAmount(ledger.totals.debit)}</td>
                <td className={cell}>{formatAmount(ledger.totals.credit)}</td>
                <td className={cell}>{drCr(ledger.closingBalance)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export default PartyLedgerPage;
