import { ChoiceSelect } from '@/components/shared/choice-select';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeReferences, useMergeAccounts, useMergeHistory, useMergePreview } from '@/hooks/accounting/use-account-merge';
import { chartTree, type GlAccount, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { humanizeEnum } from '@/lib/labels';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { EditAccountForm, NewAccountForm } from './AccountForm';
import { day } from './banking-format';

const ROOT_LABEL = { ASSET: 'Asset', LIABILITY: 'Liability', EQUITY: 'Equity', INCOME: 'Income', EXPENSE: 'Expense' } as const;

function typeLabel(accountType: string | null): string {
  return humanizeEnum(accountType, 'Ledger');
}

/** An account that can be merged into another: postable, not one the books post to by themselves, not merged already. */
const mergeable = (a: GlAccount) => !a.isGroup && !a.templateKey && !a.mergedIntoId;

/** The chart of accounts as a tree: groups in bold, accounts indented under them; accounts are added and edited here, and one can be merged into another (8.2c). */
export function ChartOfAccountsPage() {
  const canMerge = hasPermission(useAuthStore((s) => s.user), 'accounting:close');
  const { data: accounts, isLoading, isError, error, refetch } = useGlAccounts();
  const rows = useMemo(() => chartTree(accounts ?? []), [accounts]);
  const byId = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);
  const [merging, setMerging] = useState<GlAccount | null>(null);
  const [editing, setEditing] = useState<GlAccount | null>(null);
  const [adding, setAdding] = useState(false);
  const open = (panel: 'add' | 'edit' | 'merge', account?: GlAccount) => {
    setAdding(panel === 'add');
    setEditing(panel === 'edit' ? account! : null);
    setMerging(panel === 'merge' ? account! : null);
  };
  // The chart is long: a panel opened from a row far down is brought into view.
  const panels = useRef<HTMLDivElement>(null);
  const openPanel = adding ? 'add' : (editing?.id ?? merging?.id ?? null);
  useEffect(() => {
    if (openPanel) panels.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [openPanel]);

  return (
    <div className="space-y-6">
      <PageHeader title="Chart of accounts" description="Groups hold accounts; postings go to accounts, never to groups">
        {canMerge && rows.length ? <Button onClick={() => open('add')}>New account</Button> : null}
      </PageHeader>
      <div ref={panels} className="scroll-mt-20 space-y-6 empty:hidden">
        {adding && accounts ? <NewAccountForm accounts={accounts} onDone={() => setAdding(false)} /> : null}
        {editing ? <EditAccountForm key={editing.id} account={editing} onDone={() => setEditing(null)} /> : null}
        {merging && accounts ? <MergePanel key={merging.id} source={merging} accounts={accounts} onDone={() => setMerging(null)} /> : null}
      </div>
      {isError ? (
        <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the chart of accounts.')} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading chart of accounts" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">The books are not set up yet, so there is no chart of accounts.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm max-md:block" data-mobile="off" data-testid="chart-table">
            <thead className="max-md:hidden border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Code</th>
                <th className="px-4 py-2 font-medium">Account</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Root</th>
                {canMerge ? <th className="px-4 py-2" /> : null}
              </tr>
            </thead>
            {/* Phones: code and name on one line, the type and the actions under them; the root is the group at the top. */}
            <tbody className="max-md:block">
              {rows.map(({ account, depth }) => (
                <tr key={account.id} className={cn('border-b border-border/60 last:border-0 max-md:grid max-md:grid-cols-[3.5rem_minmax(0,1fr)_auto] max-md:items-center max-md:px-3 max-md:pt-2.5 max-md:pb-0.5', !account.isActive && 'opacity-50')}>
                  <td className="px-4 py-1.5 font-mono text-xs text-muted-foreground max-md:p-0!">{account.code}</td>
                  <td className="py-1.5 pr-4 pl-[calc(1rem+var(--depth)*1.25rem)]! max-md:col-span-2 max-md:py-0! max-md:pr-0! max-md:pl-[calc(var(--depth)*0.75rem)]!" style={{ '--depth': depth } as CSSProperties}>
                    <span className={cn(account.isGroup && 'font-semibold')}>{account.name}</span>
                    {account.mergedIntoId ? (
                      <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">Merged into {byId.get(account.mergedIntoId)?.code ?? 'another account'}</span>
                    ) : account.isFrozen ? (
                      <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">Frozen</span>
                    ) : null}
                    {!account.isActive && !account.mergedIntoId ? <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">Inactive</span> : null}
                  </td>
                  <td className="px-4 py-1.5 text-muted-foreground max-md:col-start-2 max-md:py-0! max-md:pr-0! max-md:pl-[calc(var(--depth)*0.75rem)]! max-md:text-xs" style={{ '--depth': depth } as CSSProperties}>{account.isGroup ? 'Group' : typeLabel(account.accountType)}</td>
                  <td className="px-4 py-1.5 text-muted-foreground max-md:hidden">{ROOT_LABEL[account.rootType]}</td>
                  {canMerge ? (
                    <td className="px-4 py-1 text-right whitespace-nowrap max-md:col-start-3 max-md:-mr-2 max-md:p-0!">
                      {!account.mergedIntoId ? (
                        <Button size="sm" variant="ghost" aria-label={`Edit ${account.code}`} onClick={() => open('edit', account)}>
                          Edit
                        </Button>
                      ) : null}
                      {mergeable(account) ? (
                        <Button size="sm" variant="ghost" aria-label={`Merge ${account.code} into another account`} onClick={() => open('merge', account)}>
                          Merge into…
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <MergeHistory />
    </div>
  );
}

function MergePanel({ source, accounts, onDone }: { source: GlAccount; accounts: GlAccount[]; onDone: () => void }) {
  const targets = accounts.filter((a) => a.id !== source.id && !a.isGroup && a.isActive && !a.isFrozen && !a.mergedIntoId && a.rootType === source.rootType && (a.accountType ?? null) === (source.accountType ?? null));
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const { data: preview, isFetching, isError, error } = useMergePreview(source.id, targetId || null);
  const merge = useMergeAccounts();
  const onMerge = () =>
    merge.mutate(
      { sourceAccountId: source.id, targetAccountId: targetId, reason: reason.trim() },
      {
        onSuccess: (done) => {
          toast.success(`${source.code} ${source.name} merged: ${formatAmount(done.balance)} moved`);
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not merge the accounts')),
      },
    );
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={`Merge ${source.code} ${source.name}`} data-testid="merge-panel">
      <div>
        <h2 className="font-semibold">
          Merge {source.code} {source.name} into another account
        </h2>
        <p className="text-xs text-muted-foreground">
          The ledger is never rewritten: its balance moves to the other account by a voucher dated today (shop by shop, cost center by cost center), what is set up to post to it is pointed at the other account, and it is frozen. Its past
          entries stay where they were posted.
        </p>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="block text-xs font-medium text-muted-foreground">Into</span>
        <ChoiceSelect
          aria-label="Merge into"
          className="w-full sm:w-80"
          search="accounts"
          emptyLabel="Choose…"
          value={targetId}
          onValueChange={setTargetId}
          options={targets.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
        />
      </label>
      {!targets.length ? <p className="text-sm text-muted-foreground">No other active account of the same kind to merge into.</p> : null}
      {!targetId ? null : isFetching ? (
        <p className="text-sm text-muted-foreground">Working it out…</p>
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(error, 'Could not work out the merge')}
        </p>
      ) : preview ? (
        <div className="space-y-2 rounded-lg border border-border/60 p-3 text-sm" data-testid="merge-preview">
          <p>
            Balance to move on {day(preview.mergeDate)}: <span className="font-medium tabular-nums">{formatAmount(preview.balance)}</span>
            {preview.dimensions > 1 ? ` (${preview.dimensions} shop and cost center parts)` : ''}.
          </p>
          <p>Pointed at {preview.target.code}: {describeReferences(preview.references)}.</p>
          {preview.blockers.length ? (
            <ul className="list-disc pl-5 text-destructive" data-testid="merge-blockers">
              {preview.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="Why they are merged" className="h-8 w-full sm:w-72" placeholder="Why (kept with the merge)" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" variant="destructive" disabled={reason.trim().length < 3 || merge.isPending} onClick={onMerge}>
                Merge for good
              </Button>
            </div>
          )}
        </div>
      ) : null}
      <Button size="sm" variant="ghost" onClick={onDone}>
        Close
      </Button>
    </section>
  );
}

function MergeHistory() {
  const { data = [], isError, error, refetch } = useMergeHistory();
  if (isError) return <QueryErrorLine error={error} what="merge history" onRetry={() => void refetch()} />;
  if (!data.length) return null;
  return (
    <section className="space-y-2 rounded-xl border border-border bg-card p-4" aria-labelledby="merges-heading">
      <h2 id="merges-heading" className="font-semibold">
        Accounts merged
      </h2>
      <table data-mobile="off" className="w-full text-xs max-md:block" data-testid="merge-history">
        <tbody className="max-md:block">
          {data.map((m) => (
            <tr key={m.id} className="border-t border-border/60 max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-1 max-md:py-3">
              <td className="py-1.5 pr-3 whitespace-nowrap max-md:p-0!">{day(m.mergeDate)}</td>
              <td className="py-1.5 pr-3 max-md:order-first max-md:col-span-2 max-md:p-0! max-md:text-sm max-md:font-medium">
                {m.source.code} {m.source.name} into {m.target.code} {m.target.name}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums max-md:p-0!">{formatAmount(m.moved.balance)}</td>
              <td className="py-1.5 pr-3 text-muted-foreground max-md:col-span-2 max-md:p-0!">{m.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default ChartOfAccountsPage;
