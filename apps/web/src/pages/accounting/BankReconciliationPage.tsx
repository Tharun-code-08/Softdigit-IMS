import { ChoiceSelect } from '@/components/shared/choice-select';
import { Fragment, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  type BankAccount,
  type BankLineStatus,
  type BankMatchMethod,
  type ReconLine,
  type ReconPosting,
  describeRules,
  useAutoMatch,
  useBankAccounts,
  useClearedPostings,
  useClearPostings,
  useIgnoreLine,
  useLineSuggestions,
  useMatchLine,
  useReconciliationLines,
  useReconciliationStatement,
  useRecordLineJournal,
  useUnclearPostings,
  useUnmatchLine,
} from '@/hooks/accounting/use-banking';
import { accountNeedsShop, useJournalApprovers } from '@/hooks/accounting/use-journal-entries';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { labelFor } from '@/lib/labels';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { day, masked, money } from './banking-format';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Amounts in paise, so sums never drift. */
const paise = (v: string | number) => Math.round(Number(v) * 100);
const good = 'text-emerald-700 dark:text-emerald-300';
const bad = 'text-red-700 dark:text-red-300';

const FILTERS: { value: BankLineStatus | 'ALL'; label: string }[] = [
  { value: 'UNRECONCILED', label: 'To reconcile' },
  { value: 'RECONCILED', label: 'Reconciled' },
  { value: 'IGNORED', label: 'Set aside' },
  { value: 'ALL', label: 'All' },
];
const STATUS_LABEL: Record<BankLineStatus, string> = { UNRECONCILED: 'To reconcile', RECONCILED: 'Reconciled', IGNORED: 'Set aside' };
const METHOD_LABEL: Record<BankMatchMethod, string> = { AUTO: 'matched automatically', MANUAL: 'matched by hand', RULE: 'matched by a rule', CLEARED: 'cleared by hand' };
const SOURCE_LABEL: Record<string, string> = {
  PAYMENT_RECEIPT: 'Customer receipt',
  CUSTOMER_REFUND: 'Money back to customer',
  SUPPLIER_PAYMENT: 'Supplier payment',
  JOURNAL_ENTRY: 'Journal',
  PAYMENT_ENTRY: 'Payment entry',
  PAYROLL_PAYMENT: 'Salary',
  PAYROLL_ADVANCE: 'Advance to staff',
  PAYROLL_DUES: 'PF, ESI or tax',
};
const sourceLabel = (type: string) => labelFor(SOURCE_LABEL, type);
const documentLink = (p: ReconPosting) =>
  p.sourceType === 'JOURNAL_ENTRY' ? `/accounting/journals/${p.sourceId}` : p.sourceType === 'PAYMENT_ENTRY' ? `/accounting/payment-entries/${p.sourceId}` : null;
const postingName = (p: ReconPosting) => [sourceLabel(p.sourceType), p.reference].filter(Boolean).join(' ');

/**
 * Bank reconciliation (accounting roadmap 5.2a): a bank account's statement lines matched to the receipts, payments and
 * journals on its ledger, by hand from suggestions or automatically; bank-only lines (charges, interest) recorded as
 * journals; lines set aside; postings from before statements were imported cleared by hand; and the reconciliation
 * statement, which explains the difference between the books and the bank.
 */
export function BankReconciliationPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const accountsQuery = useBankAccounts();
  const accounts = accountsQuery.data ?? [];
  const [params, setParams] = useSearchParams();
  const account = accounts.find((a) => a.id === params.get('account')) ?? accounts.find((a) => a.isDefault) ?? accounts[0] ?? null;
  const [asOf, setAsOf] = useState('');
  const autoMatch = useAutoMatch();
  const onAutoMatch = () => {
    if (!account) return;
    autoMatch.mutate(
      { accountId: account.id },
      {
        onSuccess: (r) => {
          const done = [r.matched ? `${plural(r.matched, 'line')} matched` : '', describeRules(r.rules)].filter(Boolean).join('; ');
          toast.success(done || 'Nothing more matches beyond doubt, and no rule fits; match the rest from the suggestions');
        },
        onError: fail('Could not match'),
      },
    );
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Bank reconciliation" description="Match the bank's statement to the books, and see what is left">
        <Button asChild variant="outline">
          <Link to="/accounting/banking/rules">Bank rules</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to={account ? `/accounting/reports/bank-clearance?account=${account.id}` : '/accounting/reports/bank-clearance'}>Clearance summary</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/accounting/banking">Bank accounts and statements</Link>
        </Button>
      </PageHeader>
      <QueryState query={accountsQuery} what="bank accounts" isEmpty={() => false}>
        {() => !account ? (
        <section className={section}>
          <p className="text-sm text-muted-foreground">
            No bank accounts yet.{' '}
            <Link className="underline underline-offset-2" to="/accounting/banking">
              Add one
            </Link>{' '}
            and import its statement to reconcile it.
          </p>
        </section>
      ) : (
        <>
          <div className="m-filters flex flex-wrap items-end gap-3">
            <label className="m-wide w-full space-y-1 text-sm sm:w-auto">
              <span className={caption}>Bank account</span>
              <ChoiceSelect
                aria-label="Bank account"
                className="w-full sm:w-96"
                search="bank accounts"
                value={account.id}
                onValueChange={(next) => setParams({ account: next }, { replace: true })}
                options={accounts.map((a) => ({ value: a.id, label: `${a.bankName} ${masked(a.accountNumber)} · ${a.glAccount.code} ${a.glAccount.name}` }))}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Statement on</span>
              <Input aria-label="Statement on" type="date" className="w-44" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </label>
            {canEdit ? (
              <Button variant="outline" onClick={onAutoMatch} disabled={autoMatch.isPending}>
                {autoMatch.isPending ? 'Matching…' : 'Match automatically'}
              </Button>
            ) : null}
          </div>
          <Statement key={`statement-${account.id}`} account={account} asOf={asOf || undefined} />
          <Lines key={`lines-${account.id}`} account={account} canEdit={canEdit} />
          {canEdit ? <ClearByHand key={`clear-${account.id}`} account={account} /> : null}
        </>
        )}
      </QueryState>
    </div>
  );
}

function PostingCell({ p }: { p: ReconPosting }) {
  const link = documentLink(p);
  return (
    <div>
      <div>
        <span className="font-medium">{sourceLabel(p.sourceType)}</span>{' '}
        {p.reference ? (
          link ? (
            <Link className="underline-offset-2 hover:underline" to={link}>
              {p.reference}
            </Link>
          ) : (
            p.reference
          )
        ) : null}
        {p.outsideReference ? <span className="ml-2 font-mono text-xs text-muted-foreground">{p.outsideReference}</span> : null}
      </div>
      {p.description ? (
        <div className="max-w-[28rem] truncate max-md:whitespace-normal text-xs text-muted-foreground" title={p.description}>
          {p.description}
        </div>
      ) : null}
    </div>
  );
}

function SummaryRow({ label, value, strong, indent, tone }: { label: string; value: string | number | null; strong?: boolean; indent?: boolean; tone?: 'good' | 'bad' }) {
  return (
    <tr className={cn('border-b border-border/60 last:border-0', strong && 'font-semibold')}>
      <td className={cn('py-1.5 pr-3', indent && 'pl-4 font-normal text-muted-foreground')}>{label}</td>
      <td className={cn('py-1.5 text-right tabular-nums', tone === 'good' && good, tone === 'bad' && bad)}>{money(value)}</td>
    </tr>
  );
}

function PostingList({ title, entries, count }: { title: string; entries: ReconPosting[]; count: number }) {
  if (!count) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {title} ({count})
      </summary>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full min-w-[36rem] text-sm">
          <tbody>
            {entries.map((p) => (
              <tr key={p.id} className="border-b border-border/60 last:border-0">
                <td className={cn(td, 'whitespace-nowrap')}>{day(p.postingDate)}</td>
                <td className={td}>
                  <PostingCell p={p} />
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{money(p.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries.length < count ? <p className="text-xs text-muted-foreground">The oldest {entries.length} are shown.</p> : null}
    </details>
  );
}

/** The reconciliation statement: books to bank, and the difference explained. */
function Statement({ account, asOf }: { account: BankAccount; asOf?: string }) {
  const statementQuery = useReconciliationStatement(account.id, asOf);
  const { data } = statementQuery;
  if (statementQuery.isError) {
    return (
      <section className={section}>
        <QueryErrorLine error={statementQuery.error} what="reconciliation statement" onRetry={() => void statementQuery.refetch()} />
      </section>
    );
  }
  if (!data) {
    return (
      <section className={section} aria-busy="true" aria-label="Loading the reconciliation statement">
        <LoadingSkeleton rows={4} cols={2} />
      </section>
    );
  }
  const settled = data.unexplained !== null && paise(data.unexplained) === 0;
  const less = Number(data.unclearedDeposits.total) ? -Number(data.unclearedDeposits.total) : 0;
  return (
    <section className={section} aria-labelledby="recon-statement-heading" data-testid="reconciliation-statement">
      <h2 id="recon-statement-heading" className="font-semibold">
        Reconciliation statement on {day(data.asOf)}
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full max-w-2xl text-sm">
          <tbody>
            <SummaryRow label="Balance in the books" value={data.bookBalance} />
            <SummaryRow label={`Less deposits the bank had not cleared (${data.unclearedDeposits.count})`} value={less} indent />
            <SummaryRow label={`Add payments the bank had not cleared (${data.unclearedPayments.count})`} value={data.unclearedPayments.total} indent />
            <SummaryRow label="Balance the bank should show" value={data.calculatedBankBalance} strong />
            <SummaryRow label={data.statementDate ? `Balance on the statement (${day(data.statementDate)})` : 'Balance on the statement'} value={data.statementBalance} />
            {data.difference !== null ? (
              <>
                <SummaryRow label="Difference" value={data.difference} strong />
                <SummaryRow label={`On the statement, not yet in the books (${data.bankOnly.count})`} value={data.bankOnly.net} indent />
                <SummaryRow label={`Lines set aside (${data.ignored.count})`} value={data.ignored.net} indent />
                <SummaryRow label="Unexplained" value={data.unexplained} strong tone={settled ? 'good' : 'bad'} />
              </>
            ) : null}
          </tbody>
        </table>
      </div>
      {data.statementBalance === null ? (
        <p className="text-sm text-muted-foreground">No statement balance on or before this date: import a statement with its balance column.</p>
      ) : settled ? (
        <p className={cn('text-sm', good)}>The whole difference is accounted for by the lines still to reconcile and those set aside.</p>
      ) : (
        <p className={cn('text-sm', bad)}>
          Part of the difference is not explained. Check the postings cleared by hand (below): one the bank cleared before your first imported statement may still need clearing,
          or one cleared by hand may not be on the statement. A statement line may also be missing.
        </p>
      )}
      <PostingList title="Deposits the bank had not cleared" entries={data.unclearedDeposits.entries} count={data.unclearedDeposits.count} />
      <PostingList title="Payments the bank had not cleared" entries={data.unclearedPayments.entries} count={data.unclearedPayments.count} />
    </section>
  );
}

/** The statement lines, with a panel per line to match it, record it as a journal or set it aside. */
function Lines({ account, canEdit }: { account: BankAccount; canEdit: boolean }) {
  const [filter, setFilter] = useState<BankLineStatus | 'ALL'>('UNRECONCILED');
  const linesQuery = useReconciliationLines(account.id, filter === 'ALL' ? undefined : filter);
  const { data: lines = [], isLoading } = linesQuery;
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <section className={section} aria-labelledby="recon-lines-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="recon-lines-heading" className="font-semibold">
          Statement lines
        </h2>
        <div role="group" aria-label="Lines to show" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <Button
              key={f.value}
              size="sm"
              variant={filter === f.value ? 'default' : 'outline'}
              aria-pressed={filter === f.value}
              onClick={() => {
                setFilter(f.value);
                setOpenId(null);
              }}
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>
      {linesQuery.isError ? (
        <QueryErrorLine error={linesQuery.error} what="statement lines" onRetry={() => void linesQuery.refetch()} />
      ) : isLoading ? (
        <LoadingSkeleton rows={4} cols={5} />
      ) : !lines.length ? (
        <p className="text-sm text-muted-foreground">{filter === 'UNRECONCILED' ? 'Nothing left to reconcile.' : 'No lines here.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm" data-testid="reconciliation-lines">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Date</th>
                <th data-mobile-cell="title" className={th}>Description</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money in</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money out</th>
                <th className={cn(th, 'text-right')}>Left to match</th>
                <th data-mobile-cell="wide" className={th}>Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const open = openId === line.id;
                return (
                  <Fragment key={line.id}>
                    <tr className={cn('border-b border-border/60', open && 'bg-accent/50')} data-testid={`line-${line.id}`} {...rowOpenProps(() => setOpenId(open ? null : line.id))}>
                      <td className={cn(td, 'whitespace-nowrap')}>{day(line.txnDate)}</td>
                      <td className={cn(td, 'max-w-[24rem]')}>
                        <div className="truncate max-md:whitespace-normal" title={line.description}>
                          {line.description}
                        </div>
                        {line.reference ? <div className="font-mono text-xs text-muted-foreground">{line.reference}</div> : null}
                      </td>
                      <td className={cn(td, 'text-right tabular-nums')}>{line.side === 'IN' ? money(line.amount) : ''}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{line.side === 'OUT' ? money(line.amount) : ''}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{line.status === 'UNRECONCILED' ? money(line.remaining) : ''}</td>
                      <td className={cn(td, 'text-xs')}>
                        {STATUS_LABEL[line.status]}
                        {line.matches.length ? (
                          <div className="text-muted-foreground">
                            {plural(line.matches.length, 'posting')}, {METHOD_LABEL[line.matches[0].method]}
                          </div>
                        ) : null}
                        {line.rule ? <div className="text-muted-foreground">by the rule “{line.rule.name}”</div> : null}
                      </td>
                      <td className="py-1.5 text-right">
                        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpenId(open ? null : line.id)}>
                          {open ? 'Close' : canEdit && line.status === 'UNRECONCILED' ? 'Match' : 'Details'}
                        </Button>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="border-b border-border/60">
                        <td colSpan={7} className="bg-muted/30 p-3">
                          <LinePanel line={line} account={account} canEdit={canEdit} onDone={() => setOpenId(null)} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LinePanel({ line, account, canEdit, onDone }: { line: ReconLine; account: BankAccount; canEdit: boolean; onDone: () => void }) {
  const unmatch = useUnmatchLine();
  const ignore = useIgnoreLine();
  const toReconcile = line.status === 'UNRECONCILED';
  const untouched = toReconcile && !line.matches.length;
  const setIgnored = (ignored: boolean) =>
    ignore.mutate(
      { lineId: line.id, ignored },
      {
        onSuccess: () => {
          toast.success(ignored ? 'Line set aside' : 'Line brought back to reconcile');
          onDone();
        },
        onError: fail(ignored ? 'Could not set the line aside' : 'Could not bring the line back'),
      },
    );
  return (
    <div className="space-y-4" data-testid="line-panel">
      {line.matches.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Matched to</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm" data-testid="line-matches">
              <tbody>
                {line.matches.map((m) => (
                  <tr key={m.id} className="border-b border-border/60 last:border-0">
                    <td className={cn(td, 'whitespace-nowrap')}>{day(m.posting.postingDate)}</td>
                    <td className={td}>
                      <PostingCell p={m.posting} />
                    </td>
                    <td className={cn(td, 'text-xs text-muted-foreground')}>{METHOD_LABEL[m.method]}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(m.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canEdit ? (
            <Button
              size="sm"
              variant="outline"
              disabled={unmatch.isPending}
              onClick={() => unmatch.mutate({ lineId: line.id }, { onSuccess: () => toast.success('Unmatched; the line is to reconcile again'), onError: fail('Could not unmatch') })}
            >
              Unmatch
            </Button>
          ) : null}
        </div>
      ) : null}
      {canEdit && toReconcile ? <Suggestions line={line} onReconciled={onDone} /> : null}
      {canEdit && untouched ? <RecordJournal line={line} account={account} onDone={onDone} /> : null}
      {canEdit && untouched ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button size="sm" variant="ghost" disabled={ignore.isPending} onClick={() => setIgnored(true)}>
            Set aside
          </Button>
          <span className="text-xs text-muted-foreground">For a duplicate, or a line the books will never record.</span>
        </div>
      ) : null}
      {canEdit && line.status === 'IGNORED' ? (
        <Button size="sm" variant="outline" disabled={ignore.isPending} onClick={() => setIgnored(false)}>
          Bring back
        </Button>
      ) : null}
      {!canEdit && !line.matches.length ? <p className="text-sm text-muted-foreground">{line.status === 'IGNORED' ? 'This line is set aside.' : 'Nothing is matched to this line yet.'}</p> : null}
    </div>
  );
}

/** Postings the line could be: pick one or several up to what is left of it. */
function Suggestions({ line, onReconciled }: { line: ReconLine; onReconciled: () => void }) {
  const suggestionsQuery = useLineSuggestions(line.id);
  const { data: suggestions = [], isLoading } = suggestionsQuery;
  const match = useMatchLine();
  const [picked, setPicked] = useState<string[]>([]);
  const left = paise(line.remaining);
  const chosen = suggestions.filter((s) => picked.includes(s.id)).reduce((total, s) => total + paise(s.amount), 0);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const onMatch = () =>
    match.mutate(
      { lineId: line.id, glEntryIds: picked },
      {
        onSuccess: (r) => {
          setPicked([]);
          if (r.status === 'RECONCILED') {
            toast.success('Reconciled');
            onReconciled();
          } else {
            toast.success(`Matched; ${money(r.remaining)} of the line is left`);
          }
        },
        onError: fail('Could not match'),
      },
    );
  const kind = line.side === 'IN' ? 'receipt' : 'payment';
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">{line.side === 'IN' ? 'Receipts' : 'Payments'} in the books this line could be</h3>
      {suggestionsQuery.isError ? (
        <QueryErrorLine error={suggestionsQuery.error} what="matching postings" onRetry={() => void suggestionsQuery.refetch()} />
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Looking…</p>
      ) : !suggestions.length ? (
        <p className="text-sm text-muted-foreground">
          No {kind} in the books of up to {money(line.remaining)} around this date. If the books lack it (bank charges, interest), record it as a journal below.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid="line-suggestions">
              <tbody>
                {suggestions.map((s) => (
                  <tr key={s.id} className="border-b border-border/60 last:border-0">
                    <td className="py-1.5 pr-2">
                      <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Match ${postingName(s)} of ${money(s.amount)}`} checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
                    </td>
                    <td className={cn(td, 'whitespace-nowrap')}>{day(s.postingDate)}</td>
                    <td className={td}>
                      <PostingCell p={s} />
                    </td>
                    <td className={cn(td, 'text-xs text-muted-foreground')}>{[s.exact ? 'exact amount' : null, s.referenceHit ? 'reference matches' : null].filter(Boolean).join(' · ')}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(s.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={onMatch} disabled={!picked.length || chosen > left || match.isPending}>
              {picked.length > 1 ? `Match ${picked.length} postings` : 'Match'}
            </Button>
            <span className={cn('text-sm tabular-nums', chosen > left ? bad : 'text-muted-foreground')} data-testid="match-total">
              {picked.length ? `${money(chosen / 100)} chosen of ${money(line.remaining)} left` : `${money(line.remaining)} left to match`}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

/** A bank-only line recorded as a bank journal against another account, then matched. */
function RecordJournal({ line, account, onDone }: { line: ReconLine; account: BankAccount; onDone: () => void }) {
  const { data: ledgers = [] } = useGlAccounts();
  const { data: shops = [] } = useShops();
  const { data: status } = useAccountingStatus();
  const record = useRecordLineJournal();
  const [form, setForm] = useState({ accountId: '', shopId: account.shopId ?? '', remarks: '', approverId: '' });
  const postable = useMemo(
    () => ledgers.filter((l) => !l.isGroup && l.isActive && !l.isFrozen && l.id !== account.glAccountId).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [ledgers, account.glAccountId],
  );
  const needsShop = accountNeedsShop(postable.find((l) => l.id === form.accountId));
  const threshold = status?.journalApprovalThreshold != null ? Number(status.journalApprovalThreshold) : null;
  const needsApproval = threshold !== null && Number(line.amount) >= threshold;
  const { data: approvers } = useJournalApprovers(needsApproval);
  const setValue = (key: keyof typeof form) => (value: string) => setForm((p) => ({ ...p, [key]: value }));
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setValue(key)(e.target.value);
  const onRecord = () =>
    record.mutate(
      { lineId: line.id, accountId: form.accountId, shopId: form.shopId || undefined, remarks: form.remarks.trim() || undefined, approverId: needsApproval ? form.approverId || undefined : undefined },
      {
        onSuccess: (r) => {
          const name = r.journal.entryNumber ? `Journal ${r.journal.entryNumber}` : 'The journal';
          if (r.matched) {
            toast.success(`${name} posted and matched`);
            onDone();
          } else {
            toast.success(`${name} waits for approval; match the line once it is posted`);
          }
        },
        onError: fail('Could not record the journal'),
      },
    );
  return (
    <div className="space-y-2 border-t border-border pt-3" data-testid="record-journal">
      <h3 className="text-sm font-medium">Not in the books? Record it as a bank journal</h3>
      <p className="text-xs text-muted-foreground">
        {line.side === 'OUT' ? 'Money out debits the account you choose (bank charges, a loan instalment…).' : 'Money in credits the account you choose (interest received, a refund…).'} Dated{' '}
        {day(line.txnDate)}, for {money(line.amount)}.
      </p>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Account</span>
          <ChoiceSelect
            aria-label="Journal account"
            className="w-full sm:w-72"
            search="accounts"
            emptyLabel="Choose an account…"
            value={form.accountId}
            onValueChange={setValue('accountId')}
            options={postable.map((l) => ({ value: l.id, label: `${l.code} ${l.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop{needsShop ? '' : ' (optional)'}</span>
          <ChoiceSelect
            aria-label="Journal shop"
            className="w-48"
            emptyLabel={needsShop ? 'Choose a shop…' : 'No shop'}
            value={form.shopId}
            onValueChange={setValue('shopId')}
            options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Remarks</span>
          <Input aria-label="Journal remarks" className="w-64" maxLength={1000} value={form.remarks} onChange={set('remarks')} placeholder={line.description} />
        </label>
        {needsApproval ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Approver</span>
            <ChoiceSelect
              aria-label="Journal approver"
              className="w-56"
              emptyLabel="Choose an approver…"
              value={form.approverId}
              onValueChange={setValue('approverId')}
              options={(approvers ?? []).map((a) => ({ value: a.id, label: a.name }))}
            />
          </label>
        ) : null}
        <Button size="sm" onClick={onRecord} disabled={!form.accountId || (needsShop && !form.shopId) || (needsApproval && !form.approverId) || record.isPending}>
          Record and match
        </Button>
      </div>
    </div>
  );
}

/**
 * Postings the bank cleared without a statement line to match (before the first imported statement, or an opening
 * balance), cleared by hand on the bank's date; and those cleared so, which can be taken back.
 */
function ClearByHand({ account }: { account: BankAccount }) {
  const statementQuery = useReconciliationStatement(account.id);
  const clearedQuery = useClearedPostings(account.id);
  const { data } = statementQuery;
  const cleared = clearedQuery.data ?? [];
  const clear = useClearPostings();
  const unclear = useUnclearPostings();
  const [picked, setPicked] = useState<string[]>([]);
  const [clearedOn, setClearedOn] = useState('');
  const open = useMemo(
    () => [...(data?.unclearedDeposits.entries ?? []), ...(data?.unclearedPayments.entries ?? [])].sort((a, b) => a.postingDate.localeCompare(b.postingDate)),
    [data],
  );
  const failed = statementQuery.isError ? statementQuery : clearedQuery.isError ? clearedQuery : null;
  if (failed) {
    return (
      <section className={section} data-testid="clear-by-hand">
        <QueryErrorLine error={failed.error} what="postings to clear by hand" onRetry={() => void failed.refetch()} />
      </section>
    );
  }
  if (!open.length && !cleared.length) return null;
  const latest = open.filter((p) => picked.includes(p.id)).reduce((max, p) => (p.postingDate.slice(0, 10) > max ? p.postingDate.slice(0, 10) : max), '');
  const tooEarly = Boolean(clearedOn && latest && clearedOn < latest);
  const allPicked = open.length > 0 && open.every((p) => picked.includes(p.id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const onClear = () =>
    clear.mutate(
      { accountId: account.id, glEntryIds: picked, clearedOn },
      {
        onSuccess: (r) => {
          toast.success(`${plural(r.cleared, 'posting')} cleared`);
          setPicked([]);
        },
        onError: fail('Could not clear the postings'),
      },
    );
  return (
    <section className={section} aria-labelledby="clear-by-hand-heading" data-testid="clear-by-hand">
      <details>
        <summary className="cursor-pointer">
          <h2 id="clear-by-hand-heading" className="inline font-semibold">
            Clear postings by hand
          </h2>
          <span className="ml-2 text-sm text-muted-foreground">for postings the bank cleared before your first imported statement</span>
        </summary>
        <div className="mt-3 space-y-4">
          {open.length ? (
            <div className="space-y-2">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-2">
                        <input type="checkbox" className="h-4 w-4 accent-primary" aria-label="Choose all" checked={allPicked} onChange={() => setPicked(allPicked ? [] : open.map((p) => p.id))} />
                      </th>
                      <th className={th}>Date</th>
                      <th data-mobile-cell="title" className={th}>Posting</th>
                      <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money in</th>
                      <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {open.map((p) => (
                      <tr key={p.id} className="border-b border-border/60 last:border-0">
                        <td className="py-1.5 pr-2">
                          <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Clear ${postingName(p)} of ${money(p.amount)}`} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                        </td>
                        <td className={cn(td, 'whitespace-nowrap')}>{day(p.postingDate)}</td>
                        <td className={td}>
                          <PostingCell p={p} />
                        </td>
                        <td className={cn(td, 'text-right tabular-nums')}>{p.side === 'IN' ? money(p.amount) : ''}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{p.side === 'OUT' ? money(p.amount) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="m-fields flex flex-wrap items-end gap-3">
                <label className="space-y-1 text-sm">
                  <span className={caption}>Cleared by the bank on</span>
                  <Input aria-label="Cleared on" type="date" className="w-44" value={clearedOn} onChange={(e) => setClearedOn(e.target.value)} />
                </label>
                <Button size="sm" onClick={onClear} disabled={!picked.length || !clearedOn || tooEarly || clear.isPending}>
                  {picked.length > 1 ? `Mark ${picked.length} cleared` : 'Mark cleared'}
                </Button>
                {tooEarly ? <span className={cn('text-sm', bad)}>A posting cannot clear before its date ({day(latest)}).</span> : null}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Every posting on the ledger is cleared.</p>
          )}
          {cleared.length ? (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Cleared by hand</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm" data-testid="cleared-by-hand">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className={th}>Cleared on</th>
                      <th data-mobile-cell="title" className={th}>Posting</th>
                      <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {cleared.map((c) => (
                      <tr key={c.id} className="border-b border-border/60 last:border-0">
                        <td className={cn(td, 'whitespace-nowrap')}>{day(c.clearedOn)}</td>
                        <td className={td}>
                          <PostingCell p={c.posting} />
                          <div className="text-xs text-muted-foreground">dated {day(c.posting.postingDate)}</div>
                        </td>
                        <td className={cn(td, 'text-right tabular-nums')}>{money(c.posting.side === 'OUT' ? -Number(c.amount) : c.amount)}</td>
                        <td className="py-1.5 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={unclear.isPending}
                            onClick={() =>
                              unclear.mutate({ accountId: account.id, glEntryIds: [c.posting.id] }, { onSuccess: () => toast.success('Taken back; the posting is not cleared'), onError: fail('Could not take it back') })
                            }
                          >
                            Take back
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </details>
    </section>
  );
}

export default BankReconciliationPage;
