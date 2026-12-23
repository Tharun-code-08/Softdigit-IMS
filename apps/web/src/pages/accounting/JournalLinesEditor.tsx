import { useMemo } from 'react';
import { onAmount } from '@/lib/amount-input';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import type { GlAccount } from '@/hooks/accounting/use-accounting-status';
import { type Dimension, useDimensions } from '@/hooks/accounting/use-dimensions';
import { accountNeedsShop, accountParty, formatAmount, type JournalEntryType, type JournalLineInput, lineTotals, type PartyType } from '@/hooks/accounting/use-journal-entries';
import { useCustomers } from '@/hooks/use-customers';
import { useShops } from '@/hooks/use-shops';
import { useSuppliers } from '@/hooks/use-suppliers';

export const ENTRY_TYPES: { value: JournalEntryType; label: string }[] = [
  { value: 'JOURNAL', label: 'Journal' },
  { value: 'CONTRA', label: 'Contra (cash and bank)' },
  { value: 'OPENING', label: 'Opening' },
  { value: 'BANK', label: 'Bank' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CREDIT_NOTE', label: 'Credit note' },
  { value: 'DEBIT_NOTE', label: 'Debit note' },
  { value: 'DEPRECIATION', label: 'Depreciation' },
  { value: 'WRITE_OFF', label: 'Write-off' },
];

/** A journal line as typed: amounts as text; dimensions as { dimensionId: valueId }. */
export type LineDraft = { key: number; accountId: string; shopId: string; partyId: string; debit: string; credit: string; remarks: string; dimensions: Record<string, string> };
let nextKey = 1;
export const emptyLine = (): LineDraft => ({ key: nextKey++, accountId: '', shopId: '', partyId: '', debit: '', credit: '', remarks: '', dimensions: {} });

/** Lines to edit from saved ones (a journal's items, a recurring journal's lines); two blank lines when there are none. */
export function lineDraftsFrom(
  items:
    | { accountId: string; shopId: string | null; partyId: string | null; debit: string; credit: string; remarks: string | null; dimensions?: Record<string, string> | null }[]
    | undefined,
): LineDraft[] {
  const amount = (v: string) => (Number(v) === 0 ? '' : String(Number(v)));
  return items?.length
    ? items.map((item) => ({
        key: nextKey++,
        accountId: item.accountId,
        shopId: item.shopId ?? '',
        partyId: item.partyId ?? '',
        debit: amount(item.debit),
        credit: amount(item.credit),
        remarks: item.remarks ?? '',
        dimensions: { ...(item.dimensions ?? {}) },
      }))
    : [emptyLine(), emptyLine()];
}

export const accountLabel = (account: GlAccount | undefined) => (account ? `${account.code} · ${account.name}` : 'Unknown account');

/** The lines to send: blank ones dropped, a party only on receivable and payable lines. */
export function toLineInputs(lines: LineDraft[], byId: Map<string, GlAccount>): JournalLineInput[] {
  return lines
    .filter((line) => line.accountId || Number(line.debit) || Number(line.credit))
    .map((line) => {
      const party: PartyType | null = accountParty(byId.get(line.accountId));
      const dimensions = Object.fromEntries(Object.entries(line.dimensions ?? {}).filter(([, v]) => v));
      return {
        accountId: line.accountId,
        debit: Number(line.debit) || 0,
        credit: Number(line.credit) || 0,
        shopId: line.shopId || undefined,
        partyType: party && line.partyId ? party : undefined,
        partyId: party && line.partyId ? line.partyId : undefined,
        remarks: line.remarks.trim() || undefined,
        dimensions: Object.keys(dimensions).length ? dimensions : undefined,
      };
    });
}

/**
 * A message for the first thing that stops the lines being saved (as the ledger would refuse them), or null.
 * `dimensions` adds the company's rule that a required dimension has a value on income and expense lines (not on
 * opening entries).
 */
export function linesProblem(lines: LineDraft[], byId: Map<string, GlAccount>, dimensions: Dimension[] = []): string | null {
  const inputs = toLineInputs(lines, byId);
  if (inputs.length < 2) return 'An entry needs at least two lines.';
  for (const [index, line] of inputs.entries()) {
    const at = `Line ${index + 1}`;
    const account = byId.get(line.accountId);
    if (!account) return `${at}: choose an account.`;
    if ((line.debit ?? 0) > 0 && (line.credit ?? 0) > 0) return `${at}: enter a debit or a credit, not both.`;
    if (!line.debit && !line.credit) return `${at}: enter an amount.`;
    if (accountNeedsShop(account) && !line.shopId) return `${at}: ${account.name} needs a shop.`;
    const party = accountParty(account);
    if (party && !line.partyId) return `${at}: ${account.name} needs a ${party === 'CUSTOMER' ? 'customer' : 'supplier'}.`;
    if (account.rootType === 'INCOME' || account.rootType === 'EXPENSE') {
      const missing = dimensions.find((d) => d.isActive && d.requiredOnPnl && !line.dimensions?.[d.id]);
      if (missing) return `${at}: choose a ${missing.name}.`;
    }
  }
  const totals = lineTotals(lines);
  if (!totals.balanced) return `Debits and credits differ by ${formatAmount(Math.abs(totals.difference))}.`;
  return null;
}

/**
 * The lines of a journal (account, shop, customer or supplier, debit, credit, remarks) with their totals; used by the
 * journal entry and recurring journal forms.
 */
export function JournalLinesEditor({ lines, onChange, accounts }: { lines: LineDraft[]; onChange: (lines: LineDraft[]) => void; accounts: GlAccount[] }) {
  const { data: shops } = useShops();
  const { data: allDimensions } = useDimensions();
  // Dimensions in use, plus any an existing line still carries a value for.
  const dimensions = (allDimensions ?? []).filter((d) => d.isActive || lines.some((l) => l.dimensions[d.id]));
  const { data: customers } = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers } = useSuppliers(undefined, undefined, { fetchAll: true });
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const postable = useMemo(
    () => accounts.filter((a) => !a.isGroup && a.isActive && !a.isFrozen).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [accounts],
  );
  const totals = lineTotals(lines);
  const accountChoices = postable.map((a) => ({ value: a.id, label: accountLabel(a) }));
  const shopChoices = (shops ?? []).map((s) => ({ value: s.id, label: s.shopName }));
  const setLine = (key: number, patch: Partial<LineDraft>) => onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[60rem] table-fixed text-sm max-md:flex! max-md:flex-col">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th data-mobile-cell="title" className="w-10 px-3 py-2 font-medium">#</th>
            <th data-mobile-cell="wide" className="px-3 py-2 font-medium">Account</th>
            <th className="w-44 px-3 py-2 font-medium">Shop</th>
            <th className="w-48 px-3 py-2 font-medium">Customer / supplier</th>
            <th className="w-32 px-3 py-2 text-right font-medium">Debit</th>
            <th className="w-32 px-3 py-2 text-right font-medium">Credit</th>
            <th data-mobile-cell="corner" className="w-14 px-2 py-2">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const account = byId.get(line.accountId);
            const party = accountParty(account);
            const shopRequired = accountNeedsShop(account);
            const parties = party === 'CUSTOMER' ? (customers ?? []).map((c) => ({ id: c.id, name: c.customerName })) : (suppliers ?? []).map((s) => ({ id: s.id, name: s.supplierName }));
            return (
              <tr key={line.key} className="border-b border-border/60 align-top last:border-0">
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  <span className="flex h-9 items-center gap-1 max-md:h-6">
                    <span className="md:hidden">Line</span>
                    {index + 1}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <ChoiceSelect
                    aria-label={`Line ${index + 1} account`}
                    className="h-9"
                    search="accounts"
                    emptyLabel="Choose an account…"
                    value={line.accountId}
                    onValueChange={(accountId) => setLine(line.key, { accountId, partyId: '' })}
                    // A saved line keeps showing an account that can no longer be posted to.
                    options={line.accountId && !postable.some((a) => a.id === line.accountId) ? [{ value: line.accountId, label: accountLabel(account) }, ...accountChoices] : accountChoices}
                  />
                  <Input
                    aria-label={`Line ${index + 1} remarks`}
                    className="mt-1 h-8 text-xs max-md:mt-2"
                    placeholder="Line remarks"
                    maxLength={300}
                    value={line.remarks}
                    onChange={(e) => setLine(line.key, { remarks: e.target.value })}
                  />
                  {dimensions.length ? (
                    <div className="mt-1 grid gap-1 max-md:mt-2 max-md:grid-cols-2 max-md:gap-2 sm:grid-cols-2">
                      {dimensions.map((d) => {
                        const chosen = line.dimensions[d.id] ?? '';
                        const required = d.isActive && d.requiredOnPnl && (account?.rootType === 'INCOME' || account?.rootType === 'EXPENSE');
                        return (
                          <ChoiceSelect
                            key={d.id}
                            aria-label={`Line ${index + 1} ${d.name}`}
                            className="h-8 text-xs"
                            emptyLabel={required ? `Choose a ${d.name}…` : `No ${d.name}`}
                            value={chosen}
                            onValueChange={(valueId) => setLine(line.key, { dimensions: { ...line.dimensions, [d.id]: valueId } })}
                            options={d.values
                              .filter((v) => v.isActive || v.id === chosen)
                              .map((v) => ({ value: v.id, label: `${d.name}: ${v.code} · ${v.name}${v.isActive ? '' : ' (not in use)'}` }))}
                          />
                        );
                      })}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <ChoiceSelect
                    aria-label={`Line ${index + 1} shop`}
                    className="h-9"
                    emptyLabel={shopRequired ? 'Choose a shop…' : 'No shop'}
                    value={line.shopId}
                    onValueChange={(shopId) => setLine(line.key, { shopId })}
                    options={shopChoices}
                  />
                </td>
                <td className="px-3 py-2">
                  {party ? (
                    <ChoiceSelect
                      aria-label={`Line ${index + 1} ${party === 'CUSTOMER' ? 'customer' : 'supplier'}`}
                      className="h-9"
                      search={party === 'CUSTOMER' ? 'customers' : 'suppliers'}
                      emptyLabel={party === 'CUSTOMER' ? 'Choose a customer…' : 'Choose a supplier…'}
                      value={line.partyId}
                      onValueChange={(partyId) => setLine(line.key, { partyId })}
                      options={parties.map((p) => ({ value: p.id, label: p.name }))}
                    />
                  ) : (
                    <span className="flex h-9 items-center text-xs text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-3 py-2 max-md:col-start-1">
                  <Input
                    aria-label={`Line ${index + 1} debit`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={line.debit}
                    onChange={onAmount((debit) => setLine(line.key, { debit, credit: debit ? '' : line.credit }))}
                  />
                </td>
                <td className="px-3 py-2">
                  <Input
                    aria-label={`Line ${index + 1} credit`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={line.credit}
                    onChange={onAmount((credit) => setLine(line.key, { credit, debit: credit ? '' : line.debit }))}
                  />
                </td>
                <td className="px-2 py-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove line ${index + 1}`}
                    disabled={lines.length <= 2}
                    onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
        {/* Phones: the totals stay in view under the header while the lines are filled in. */}
        <tfoot className="border-t border-border bg-muted/30 text-sm max-md:sticky max-md:top-[112px] max-md:z-20 max-md:order-first max-md:mb-2.5 max-md:border max-md:bg-card max-md:shadow-sm">
          <tr className="max-md:flex-nowrap! max-md:items-center">
            <td colSpan={4} className="px-3 py-2 max-md:order-last">
              <Button type="button" variant="outline" size="sm" onClick={() => onChange([...lines, emptyLine()])}>
                Add line
              </Button>
            </td>
            <td className="px-3 py-2 text-right font-semibold tabular-nums" data-testid="journal-total-debit">
              {formatAmount(totals.debit)}
            </td>
            <td className="px-3 py-2 text-right font-semibold tabular-nums" data-testid="journal-total-credit">
              {formatAmount(totals.credit)}
            </td>
            <td />
          </tr>
          {totals.difference !== 0 ? (
            <tr>
              <td colSpan={7} className="px-3 pb-2 text-right text-xs text-destructive" data-testid="journal-difference">
                Out of balance by {formatAmount(Math.abs(totals.difference))}
              </td>
            </tr>
          ) : null}
        </tfoot>
      </table>
    </div>
  );
}
