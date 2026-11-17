import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { DocumentLink } from '@/components/documents/DocumentLink';
import { day, money } from '@/components/documents/detail-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useModuleUsable } from '@/hooks/use-module-config';
import { usePartyFinance, useSetCreditLimit, type PartyFinance, type PartyKind } from '@/hooks/use-party-finance';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * A customer's or supplier's money at a glance (apps plan S13): open and overdue amounts, the credit
 * limit (a credit controller can change it), terms, tax identity, open documents and links to the
 * party ledger and statement.
 */

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function CreditLimit({ finance }: { finance: PartyFinance }) {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'accounting:approve');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(finance.creditLimit ?? '');
  const save = useSetCreditLimit(finance.partyId);

  const submit = async () => {
    const trimmed = String(value).trim();
    const next = trimmed === '' ? null : Number(trimmed);
    if (next !== null && (!Number.isFinite(next) || next < 0)) {
      toast.error('Enter a credit limit of zero or more, or leave it empty for no limit');
      return;
    }
    try {
      await save.mutateAsync(next);
      toast.success(next === null ? 'Credit limit removed' : 'Credit limit saved');
      setEditing(false);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not save the credit limit'));
    }
  };

  if (editing) {
    return (
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Input aria-label="Credit limit" inputMode="decimal" className="h-8 w-32" value={value} placeholder="No limit" onChange={(e) => setValue(e.target.value)} autoFocus />
        <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setValue(finance.creditLimit ?? ''); }}>Cancel</Button>
      </form>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <span data-testid="credit-limit">{finance.creditLimit ? money(finance.creditLimit) : 'No limit'}</span>
      {canEdit ? <Button type="button" size="sm" variant="link" className="h-auto p-0" onClick={() => setEditing(true)}>Change</Button> : null}
    </span>
  );
}

export function PartyFinancePanel({ kind, partyId }: { kind: PartyKind; partyId: string }) {
  const q = usePartyFinance(kind, partyId);
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const f = q.data;
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading finance…</p>;
  if (q.isError || !f) return null;

  const partyType = kind === 'customer' ? 'CUSTOMER' : 'SUPPLIER';
  const showLedger = usable('accounting') && hasPermission(user, 'accounting:read');
  const showStatement = usable('reports');
  const over = f.creditLimit && f.creditAvailable && Number(f.creditAvailable) < 0;

  return (
    <section aria-label="Finance" className="space-y-3 rounded-lg border p-4 text-sm">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Finance</h3>
      <dl className="space-y-1.5">
        {f.open ? (
          <>
            <Row label={kind === 'customer' ? 'Owes you' : 'You owe'}><span data-testid="party-open" className="font-semibold tabular-nums">{money(f.open.open)}</span></Row>
            <Row label="Overdue">
              <span data-testid="party-overdue" className={Number(f.open.overdue) > 0 ? 'font-medium text-destructive tabular-nums' : 'tabular-nums'}>
                {money(f.open.overdue)}{f.open.overdueCount ? ` (${f.open.overdueCount})` : ''}
              </span>
            </Row>
          </>
        ) : null}
        {kind === 'customer' ? (
          <>
            <Row label="Credit limit"><CreditLimit key={f.creditLimit ?? 'none'} finance={f} /></Row>
            {f.creditAvailable !== null ? (
              <Row label={over ? 'Over the limit by' : 'Credit left'}>
                <span data-testid="credit-available" className={over ? 'font-medium text-destructive tabular-nums' : 'tabular-nums'}>{money(Math.abs(Number(f.creditAvailable)))}</span>
              </Row>
            ) : null}
          </>
        ) : null}
        <Row label="Payment terms">{f.paymentTerms || '—'}</Row>
        <Row label="GSTIN"><span className="font-mono text-xs">{f.gstin || '—'}</span></Row>
        <Row label="PAN"><span className="font-mono text-xs">{f.pan || '—'}</span></Row>
        {kind === 'supplier' ? <Row label="TDS section">{f.tdsSection ? `${f.tdsSection.code} · ${f.tdsSection.name}` : '—'}</Row> : null}
      </dl>

      {f.documents.length ? (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{kind === 'customer' ? 'Open invoices' : 'Open bills'}</h4>
          <ul className="space-y-1" aria-label={kind === 'customer' ? 'Open invoices' : 'Open bills'}>
            {f.documents.map((d) => (
              <li key={d.id} className="flex items-baseline justify-between gap-3">
                <span>
                  <DocumentLink sourceType={d.kind} sourceId={d.id} className="font-mono text-xs">{d.number}</DocumentLink>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {d.daysOverdue > 0 ? `${d.daysOverdue} days overdue` : d.dueDate ? `due ${day(d.dueDate)}` : day(d.documentDate)}
                  </span>
                </span>
                <span className="tabular-nums">{money(d.open)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {showLedger || showStatement ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3">
          {showLedger ? <Link className="text-primary hover:underline" to={`/accounting/reports/party-ledger?partyType=${partyType}&partyId=${f.partyId}`}>Party ledger</Link> : null}
          {showStatement ? <Link className="text-primary hover:underline" to={`/statements?${kind}=${f.partyId}`}>Statement</Link> : null}
        </div>
      ) : null}
    </section>
  );
}
