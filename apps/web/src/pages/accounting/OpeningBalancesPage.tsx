import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { EmptyState } from '@/components/shared/empty-state';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Wallet } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import {
  useCloseTemporaryOpening,
  useConfirmUnitCost,
  useGenerateOpeningDrafts,
  useOpeningProposal,
  type OpeningProposal,
  type OpeningSection,
  type OpeningSectionKey,
} from '@/hooks/accounting/use-opening-balances';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';
import { ENTRY_STATUS_CLASS, ENTRY_STATUS_LABEL } from './JournalEntriesPage';

const selectClass =
  'h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';

function UnvaluedStock({ rows, canClose }: { rows: OpeningProposal['unvaluedStock']; canClose: boolean }) {
  const confirm = useConfirmUnitCost();
  const [costs, setCosts] = useState<Record<string, string>>({});
  if (!rows.length) return null;
  const key = (r: { shopId: string; productId: string }) => `${r.shopId}:${r.productId}`;
  return (
    <section className="rounded-xl border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-500/30 dark:bg-amber-500/5" aria-labelledby="unvalued-heading">
      <h2 id="unvalued-heading" className="font-semibold">
        First: stock with no value
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        These products have stock but no cost in the stock ledger, so they would open at zero. Confirm a unit cost for each; it is recorded as a stock adjustment, and the stock section below updates.
      </p>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Shop</th>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              <th className="w-56 px-3 py-2 font-medium">Unit cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const value = costs[key(row)] ?? (Number(row.suggestedUnitCost) > 0 ? row.suggestedUnitCost : '');
              return (
                <tr key={key(row)} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-2">{row.shopName}</td>
                  <td className="px-3 py-2">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{row.productCode}</span>
                    {row.productName}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.quantity}</td>
                  <td className="px-3 py-2">
                    {canClose ? (
                      <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          confirm.mutate(
                            { shopId: row.shopId, productId: row.productId, unitCost: Number(value) },
                            {
                              onSuccess: (r) => toast.success(`${row.productName}: valued at ${formatAmount(r.stockValue)}`),
                              onError: (error) => toast.error(getApiErrorMessage(error, 'Could not set the unit cost')),
                            },
                          );
                        }}
                      >
                        <Input
                          aria-label={`Unit cost of ${row.productName} at ${row.shopName}`}
                          inputMode="decimal"
                          className="h-8 w-28 text-right"
                          value={value}
                          onChange={onAmount((value) => setCosts((c) => ({ ...c, [key(row)]: value })))}
                        />
                        <Button type="submit" size="sm" disabled={!(Number(value) > 0) || confirm.isPending}>
                          Confirm
                        </Button>
                      </form>
                    ) : (
                      <span className="text-xs text-muted-foreground">Needs accounting:close</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SectionCard({ section, checked, onToggle, canPost, unattributed }: { section: OpeningSection; checked: boolean; onToggle: () => void; canPost: boolean; unattributed?: OpeningProposal['unattributedReturns'] }) {
  return (
    <section className="rounded-xl border border-border bg-card" aria-labelledby={`opening-${section.key}`} data-testid={`opening-section-${section.key}`}>
      <header className="flex flex-wrap items-start gap-3 border-b border-border px-4 py-3">
        {canPost ? (
          <input
            type="checkbox"
            className="mt-1 h-4 w-4"
            aria-label={`Include ${section.title}`}
            checked={checked && !section.locked && section.lines.length > 0}
            disabled={section.locked || section.lines.length === 0}
            onChange={onToggle}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 id={`opening-${section.key}`} className="font-semibold">
            {section.title}
          </h2>
          <p className="text-sm text-muted-foreground">{section.description}</p>
          {section.entries.length ? (
            <ul className="mt-2 flex flex-wrap gap-2 text-xs">
              {section.entries.map((entry) => (
                <li key={entry.id}>
                  <Link to={`/accounting/journals/${entry.id}`} className="inline-flex items-center gap-1 hover:underline">
                    <span className="font-mono">{entry.entryNumber}</span>
                    <span className={cn('rounded px-1.5 py-0.5 font-medium', ENTRY_STATUS_CLASS[entry.status])}>{ENTRY_STATUS_LABEL[entry.status]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {section.locked ? <p className="mt-1 text-xs text-muted-foreground">Already posted or waiting for approval. Cancel or reject it to draft this section again.</p> : null}
        </div>
      </header>
      {section.lines.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Nothing to open.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Account</th>
                <th className="px-4 py-2 font-medium">Shop</th>
                <th className="px-4 py-2 font-medium">Customer / supplier</th>
                <th className="px-4 py-2 font-medium">From</th>
                <th className="px-4 py-2 text-right font-medium">Debit</th>
                <th className="px-4 py-2 text-right font-medium">Credit</th>
              </tr>
            </thead>
            <tbody>
              {section.lines.map((line, index) => (
                <tr key={`${line.accountId}:${line.shopId}:${line.partyId}:${index}`} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-1.5">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{line.accountCode}</span>
                    {line.accountName}
                  </td>
                  <td className="px-4 py-1.5 text-muted-foreground">{line.shopName ?? ''}</td>
                  <td className="px-4 py-1.5">{line.partyName ?? ''}</td>
                  <td className="px-4 py-1.5 text-xs text-muted-foreground">{line.detail?.replace(/\b\d+\.\d{2}\b/g, (n) => formatAmount(n))}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatAmount(line.debit, true)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatAmount(line.credit, true)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 font-semibold">
              <tr>
                <td className="px-4 py-2" colSpan={4}>
                  Total (the other side goes to Temporary Opening)
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatAmount(section.total.debit)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatAmount(section.total.credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {unattributed?.length ? (
        <p className="border-t border-border px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
          Not included, no supplier recorded: {unattributed.map((r) => `${r.returnNumber} (${r.supplierName}, ${formatAmount(r.amount)})`).join(', ')}. Add these by hand if they are still owed back.
        </p>
      ) : null}
    </section>
  );
}

function TemporaryOpening({ proposal, canPost }: { proposal: OpeningProposal; canPost: boolean }) {
  const accountsQuery = useGlAccounts();
  const accounts = accountsQuery.data;
  const close = useCloseTemporaryOpening();
  const equity = useMemo(() => (accounts ?? []).filter((a) => a.rootType === 'EQUITY' && !a.isGroup && a.isActive && !a.isFrozen), [accounts]);
  const [equityId, setEquityId] = useState('');
  const chosen = equityId || equity.find((a) => a.templateKey === 'owners_capital')?.id || '';
  const balance = Number(proposal.temporaryOpening.balance);

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="temporary-heading">
      <h2 id="temporary-heading" className="font-semibold">
        Last: what is left in Temporary Opening
      </h2>
      <p className="text-sm text-muted-foreground" data-testid="temporary-balance">
        {balance === 0
          ? 'Temporary Opening is at zero: the opening balances agree.'
          : `Temporary Opening holds ${formatAmount(Math.abs(balance))} ${balance > 0 ? 'Dr' : 'Cr'} from posted openings. The difference is the owners' equity at the start.`}
      </p>
      {proposal.pendingOpenings > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {proposal.pendingOpenings} opening {proposal.pendingOpenings === 1 ? 'entry is' : 'entries are'} still a draft or waiting for approval. Submit them in{' '}
          <Link to="/accounting/journals" className="text-primary hover:underline">
            Journal entries
          </Link>{' '}
          first.
        </p>
      ) : balance !== 0 && canPost && accountsQuery.isError ? (
        <div className="mt-3">
          <QueryErrorLine error={accountsQuery.error} what="equity accounts" onRetry={() => void accountsQuery.refetch()} />
        </div>
      ) : balance !== 0 && canPost ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="block text-xs font-medium text-muted-foreground">Equity account</span>
            <select aria-label="Equity account" className={selectClass} value={chosen} onChange={(e) => setEquityId(e.target.value)}>
              {equity.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={!chosen || close.isPending}
            onClick={() =>
              close.mutate(
                { equityAccountId: chosen },
                {
                  onSuccess: (r) => toast.success(`${r.entryNumber} drafted; submit it in Journal entries`),
                  onError: (error) => toast.error(getApiErrorMessage(error, 'Could not draft the balancing entry')),
                },
              )
            }
          >
            Draft balancing entry
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** /accounting/opening-balances — the starting position, proposed from the documents already in the system. */
export function OpeningBalancesPage() {
  const { data: proposal, isLoading, isError, error, refetch } = useOpeningProposal();
  const user = useAuthStore((s) => s.user);
  const canPost = hasPermission(user, 'accounting:post');
  const canClose = hasPermission(user, 'accounting:close');
  const generate = useGenerateOpeningDrafts();
  const [excluded, setExcluded] = useState<Set<OpeningSectionKey>>(new Set());

  if (isError) {
    // 409: the books are not set up yet, an expected state rather than a failure.
    const notSetUp = (error as { response?: { status?: number } } | null)?.response?.status === 409;
    return (
      <div>
        <PageHeader title="Opening balances" />
        {notSetUp ? (
          <EmptyState
            icon={Wallet}
            title="The books are not set up yet"
            description="Opening balances are proposed from your open invoices, bills and stock once the books are set up."
            action={
              <Button asChild>
                <Link to="/accounting/setup">Go to books setup</Link>
              </Button>
            }
          />
        ) : (
          <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the opening balances.')} onRetry={() => void refetch()} />
        )}
      </div>
    );
  }
  if (isLoading || !proposal) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading opening balances" />;

  const active = proposal.books === 'ACTIVE';
  const chosen = proposal.sections.filter((s) => !excluded.has(s.key) && !s.locked && s.lines.length > 0).map((s) => s.key);
  const toggle = (key: OpeningSectionKey) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const onGenerate = () =>
    generate.mutate(
      { sections: chosen },
      {
        onSuccess: (result) => {
          if (result.created.length) toast.success(`${result.created.length} opening ${result.created.length === 1 ? 'draft' : 'drafts'} ready to review in Journal entries`);
          else toast.info('Nothing new to draft');
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not draft the opening balances')),
      },
    );

  return (
    <div className="space-y-5">
      <PageHeader title="Opening balances" description={`Proposed from your open documents and stock as at ${formatDate(proposal.asOf)}`}>
        {proposal.books === 'ACTIVE' ? (
          <Button variant="outline" asChild>
            <Link to="/accounting/opening-invoices">Invoices and bills from the previous system</Link>
          </Button>
        ) : null}
        <Button variant="outline" asChild>
          <Link to="/accounting/setup">Back to books setup</Link>
        </Button>
      </PageHeader>

      {active ? (
        <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          The books are active, so opening balances can no longer be drafted. Corrections go through ordinary journal entries.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Each section becomes an opening journal draft against Temporary Opening. Review and submit the drafts in Journal entries (approval rules apply). Add bank and cash balances with a{' '}
          <Link to="/accounting/journals/new?type=OPENING" className="text-primary hover:underline">
            new opening entry
          </Link>
          . Activate the books soon after: documents made in the meantime are not in these figures.
        </p>
      )}

      {!active ? <UnvaluedStock rows={proposal.unvaluedStock} canClose={canClose} /> : null}

      {proposal.sections.map((section) => (
        <SectionCard
          key={section.key}
          section={section}
          checked={!excluded.has(section.key)}
          onToggle={() => toggle(section.key)}
          canPost={canPost && !active}
          unattributed={section.key === 'PAYABLES' ? proposal.unattributedReturns : undefined}
        />
      ))}

      {canPost && !active ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={onGenerate} disabled={chosen.length === 0 || generate.isPending}>
            {generate.isPending ? 'Drafting…' : `Create opening drafts (${chosen.length})`}
          </Button>
          <span className="text-xs text-muted-foreground">Drafting again replaces this tool's earlier drafts for those sections.</span>
        </div>
      ) : null}

      {!active ? <TemporaryOpening proposal={proposal} canPost={canPost} /> : null}
    </div>
  );
}

export default OpeningBalancesPage;
