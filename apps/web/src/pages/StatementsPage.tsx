import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { ComposeEmailDialog } from '@/components/shared/ComposeEmailDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useCustomers } from '@/hooks/use-customers';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';
import { ChoiceSelect } from '@/components/shared/choice-select';

type Kind = 'customer' | 'supplier';

type StatementEntry = { type: string; sourceId: string; date: string; reference: string | null; description: string | null; debit: number | string; credit: number | string; balance: number | string };
type Statement = {
  party: { customerName?: string; supplierName?: string; customerCode?: string; supplierCode?: string } | null;
  openingBalance: number | string;
  closingBalance: number | string;
  entries: StatementEntry[];
};


function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Account statement of a customer or supplier from their documents: opening
 * balance, every invoice, receipt, bill, payment and note in the range with the
 * running balance, and the closing balance. The party and range live in the URL
 * (?customer=<id> or ?supplier=<id>, &from=, &to=; ?kind=supplier before one is
 * picked), so a statement can be linked.
 */
export function StatementsPage() {
  const [params, setParams] = useSearchParams();
  const kind: Kind = params.get('supplier') || params.get('kind') === 'supplier' ? 'supplier' : 'customer';
  const partyId = params.get(kind) ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const accountingOn = useModuleUsable()('accounting');
  const [composeOpen, setComposeOpen] = useState(false);

  const customers = useCustomers(undefined, { fetchAll: true });
  const suppliers = useSuppliers(undefined, undefined, { fetchAll: true });
  const parties =
    kind === 'customer'
      ? (customers.data ?? []).map((c) => ({ id: c.id, label: `${c.customerCode} · ${c.customerName}` }))
      : (suppliers.data ?? []).map((s) => ({ id: s.id, label: `${s.supplierCode} · ${s.supplierName}` }));

  const statement = useQuery({
    queryKey: ['statements', kind, partyId, from, to],
    enabled: Boolean(partyId),
    queryFn: async (): Promise<Statement> => {
      const res = await api.get(`/statements/${kind === 'customer' ? 'customers' : 'suppliers'}/${partyId}`, {
        params: { date_from: from || undefined, date_to: to || undefined },
      });
      return apiData(res) as Statement;
    },
  });

  /** Writes one URL parameter; switching the kind clears the party picked. */
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const setKind = (next: Kind) => {
    const other = next === 'customer' ? 'supplier' : 'customer';
    update({ [other]: '', [next]: '', kind: next === 'supplier' ? 'supplier' : '' });
  };

  const data = statement.data;
  const partyName = data?.party?.customerName ?? data?.party?.supplierName ?? 'Statement';

  return (
    <AppLayout active="Reports">
      <div className="space-y-6">
      <PageHeader title="Account statements" description="A customer's or supplier's documents in a period, with opening, running and closing balances">
        {accountingOn && partyId ? (
          <Button variant="outline" onClick={() => setComposeOpen(true)}>
            Email this statement
          </Button>
        ) : null}
        {accountingOn && kind === 'customer' && partyId ? (
          <Button variant="outline" asChild>
            <Link to="/accounting/collections">Email statements</Link>
          </Button>
        ) : null}
      </PageHeader>

      {accountingOn && partyId && composeOpen ? (
        <ComposeEmailDialog
          kind={kind === 'customer' ? 'customer-statement' : 'supplier-statement'}
          id={partyId}
          open={composeOpen}
          onOpenChange={setComposeOpen}
          period={{ from: from || undefined, to: to || undefined }}
        />
      ) : null}

      <Card>
        <CardContent className="grid gap-3 pt-6 max-md:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="statement-kind">Statement of a</Label>
            <ChoiceSelect
              id="statement-kind"
              value={kind}
              onValueChange={(next) => setKind(next as Kind)}
              options={[{ value: 'customer', label: 'Customer' }, { value: 'supplier', label: 'Supplier' }]}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="statement-party">{kind === 'customer' ? 'Customer' : 'Supplier'}</Label>
            <ChoiceSelect
              id="statement-party"
              search={kind === 'customer' ? 'customers' : 'suppliers'}
              value={partyId}
              onValueChange={(next) => update({ [kind]: next })}
              emptyLabel={(kind === 'customer' ? customers.isLoading : suppliers.isLoading) ? 'Loading…' : 'Choose…'}
              options={parties.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="statement-from">From</Label>
            <Input id="statement-from" type="date" value={from} max={to || undefined} onChange={(e) => update({ from: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="statement-to">To</Label>
            <Input id="statement-to" type="date" value={to} min={from || undefined} onChange={(e) => update({ to: e.target.value })} />
          </div>
        </CardContent>
      </Card>

      {!partyId ? (
        <p className="text-sm text-muted-foreground">Choose a {kind} to see their statement.</p>
      ) : statement.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading the statement…</p>
      ) : statement.isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {getApiErrorMessage(statement.error, 'Could not load the statement')}
        </p>
      ) : data ? (
        <Card data-testid="statement">
          <CardHeader>
            <CardTitle>{partyName}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-4 flex flex-wrap gap-6 text-sm max-md:grid max-md:grid-cols-2 max-md:gap-3 max-md:[&_strong]:block max-md:[&_strong]:text-base">
              <span>
                Opening balance: <strong className="tabular-nums">{formatAmount(data.openingBalance ?? 0)}</strong>
              </span>
              <span>
                Closing balance: <strong className="tabular-nums">{formatAmount(data.closingBalance ?? 0)}</strong>
              </span>
            </div>
            {data.entries?.length ? (
              <div className="overflow-x-auto">
                <table data-mobile="scroll" className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="p-2 font-medium">Date</th>
                      <th className="p-2 font-medium">Reference</th>
                      <th className="p-2 font-medium">Description</th>
                      <th className="p-2 text-right font-medium">Debit</th>
                      <th className="p-2 text-right font-medium">Credit</th>
                      <th className="p-2 text-right font-medium">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.entries.map((entry) => (
                      <tr className="border-b border-border/60 last:border-0" key={`${entry.type}-${entry.sourceId}`}>
                        <td className="whitespace-nowrap p-2">{shortDate(entry.date)}</td>
                        <td className="whitespace-nowrap p-2">{entry.reference ?? '—'}</td>
                        <td className="p-2">{entry.description ?? ''}</td>
                        <td className="p-2 text-right tabular-nums">{formatAmount(entry.debit, true)}</td>
                        <td className="p-2 text-right tabular-nums">{formatAmount(entry.credit, true)}</td>
                        <td className="p-2 text-right font-medium tabular-nums">{formatAmount(entry.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing in this period.</p>
            )}
          </CardContent>
        </Card>
      ) : null}
      </div>
    </AppLayout>
  );
}
