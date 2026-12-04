import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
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
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

type Kind = 'customer' | 'supplier';

type StatementEntry = { type: string; sourceId: string; date: string; reference: string | null; description: string | null; debit: number | string; credit: number | string; balance: number | string };
type Statement = {
  party: { customerName?: string; supplierName?: string; customerCode?: string; supplierCode?: string } | null;
  openingBalance: number | string;
  closingBalance: number | string;
  entries: StatementEntry[];
};

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm';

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
  const user = useAuthStore((s) => s.user);
  // A statement lists the party's documents and payments (ASVS V8.2.1): a customer statement needs
  // customer_payment:read, a supplier statement supplier_bill:read and supplier_payment:read.
  const canCustomer = hasPermission(user, 'customer_payment:read');
  const canSupplier = hasPermission(user, 'supplier_bill:read') && hasPermission(user, 'supplier_payment:read');
  const wantsSupplier = Boolean(params.get('supplier')) || params.get('kind') === 'supplier';
  const kind: Kind = canSupplier && (wantsSupplier || !canCustomer) ? 'supplier' : 'customer';
  const allowed = kind === 'customer' ? canCustomer : canSupplier;
  const partyId = params.get(kind) ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const accountingOn = useModuleUsable()('accounting');

  const customers = useCustomers(undefined, { fetchAll: true });
  const suppliers = useSuppliers();
  const parties =
    kind === 'customer'
      ? (customers.data ?? []).map((c) => ({ id: c.id, label: `${c.customerCode} · ${c.customerName}` }))
      : (suppliers.data ?? []).map((s) => ({ id: s.id, label: `${s.supplierCode} · ${s.supplierName}` }));

  const statement = useQuery({
    queryKey: ['statements', kind, partyId, from, to],
    enabled: allowed && Boolean(partyId),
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

  if (!canCustomer && !canSupplier) {
    return (
      <AppLayout active="Reports">
        <PageHeader title="Account statements" description="A customer's or supplier's documents in a period, with opening, running and closing balances" />
        <p className="text-sm text-muted-foreground">Statements list payments, which your role does not include. Ask an administrator if you need them.</p>
      </AppLayout>
    );
  }

  return (
    <AppLayout active="Reports">
      <div className="space-y-6">
      <PageHeader title="Account statements" description="A customer's or supplier's documents in a period, with opening, running and closing balances">
        {accountingOn && kind === 'customer' && partyId ? (
          <Button variant="outline" asChild>
            <Link to="/accounting/collections">Email statements</Link>
          </Button>
        ) : null}
      </PageHeader>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="statement-kind">Statement of a</Label>
            <select id="statement-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {canCustomer ? <option value="customer">Customer</option> : null}
              {canSupplier ? <option value="supplier">Supplier</option> : null}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="statement-party">{kind === 'customer' ? 'Customer' : 'Supplier'}</Label>
            <select id="statement-party" className={selectClass} value={partyId} onChange={(e) => update({ [kind]: e.target.value })}>
              <option value="">{(kind === 'customer' ? customers.isLoading : suppliers.isLoading) ? 'Loading…' : 'Choose…'}</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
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
            <div className="mb-4 flex flex-wrap gap-6 text-sm">
              <span>
                Opening balance: <strong className="tabular-nums">{formatAmount(data.openingBalance ?? 0)}</strong>
              </span>
              <span>
                Closing balance: <strong className="tabular-nums">{formatAmount(data.closingBalance ?? 0)}</strong>
              </span>
            </div>
            {data.entries?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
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
