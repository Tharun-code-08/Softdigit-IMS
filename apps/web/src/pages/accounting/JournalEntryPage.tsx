import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus, useGlAccounts, type GlAccount } from '@/hooks/accounting/use-accounting-status';
import {
  accountNeedsShop,
  accountParty,
  formatAmount,
  lineTotals,
  useCancelJournalEntry,
  useDeleteJournalEntry,
  useJournalApprovers,
  useJournalEntry,
  useSaveJournalEntry,
  useSubmitJournalEntry,
  type JournalEntry,
  type JournalEntryType,
  type SaveJournalEntryInput,
} from '@/hooks/accounting/use-journal-entries';
import { useCustomers } from '@/hooks/use-customers';
import { useShops } from '@/hooks/use-shops';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './AccountingHomePage';
import { ENTRY_STATUS_CLASS, ENTRY_STATUS_LABEL } from './JournalEntriesPage';

const ENTRY_TYPES: { value: JournalEntryType; label: string }[] = [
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
const typeLabel = (type: JournalEntryType) => ENTRY_TYPES.find((t) => t.value === type)?.label ?? type;

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50';

type LineDraft = { key: number; accountId: string; shopId: string; partyId: string; debit: string; credit: string; remarks: string };
let nextKey = 1;
const emptyLine = (): LineDraft => ({ key: nextKey++, accountId: '', shopId: '', partyId: '', debit: '', credit: '', remarks: '' });

function draftFrom(entry: JournalEntry | undefined) {
  const amount = (v: string) => (Number(v) === 0 ? '' : String(Number(v)));
  return {
    entryType: entry?.entryType ?? ('JOURNAL' as JournalEntryType),
    postingDate: entry?.postingDate.slice(0, 10) ?? '',
    reference: entry?.reference ?? '',
    remarks: entry?.remarks ?? '',
    lines:
      entry?.items?.map((item) => ({
        key: nextKey++,
        accountId: item.accountId,
        shopId: item.shopId ?? '',
        partyId: item.partyId ?? '',
        debit: amount(item.debit),
        credit: amount(item.credit),
        remarks: item.remarks ?? '',
      })) ?? [emptyLine(), emptyLine()],
  };
}

const accountLabel = (account: GlAccount | undefined) => (account ? `${account.code} · ${account.name}` : 'Unknown account');

/** /accounting/journals/new and /accounting/journals/:id — the form for drafts, a read-only view once submitted. */
export function JournalEntryPage() {
  const { id } = useParams<{ id: string }>();
  const { data: entry, isLoading, isError } = useJournalEntry(id);
  const { data: accounts } = useGlAccounts();

  if (id && isError) {
    return (
      <div>
        <PageHeader title="Journal entry" />
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the journal entry.
        </p>
      </div>
    );
  }
  if ((id && (isLoading || !entry)) || !accounts) {
    return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading journal entry" />;
  }
  if (entry && entry.status !== 'DRAFT') return <JournalEntryView entry={entry} accounts={accounts} />;
  return <JournalEntryForm key={entry?.id ?? 'new'} entry={entry} accounts={accounts} />;
}

function JournalEntryForm({ entry, accounts }: { entry?: JournalEntry; accounts: GlAccount[] }) {
  const navigate = useNavigate();
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const { data: status } = useAccountingStatus();
  const { data: shops } = useShops();
  const { data: customers } = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers } = useSuppliers();
  const save = useSaveJournalEntry();
  const submit = useSubmitJournalEntry();
  const remove = useDeleteJournalEntry();

  const [params] = useSearchParams();
  const [draft, setDraft] = useState(() => {
    const initial = draftFrom(entry);
    // /accounting/journals/new?type=OPENING (from the opening-balance page) starts as an opening entry.
    const type = params.get('type');
    if (!entry && type && ENTRY_TYPES.some((t) => t.value === type)) initial.entryType = type as JournalEntryType;
    return initial;
  });
  const [approverId, setApproverId] = useState('');

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const postable = useMemo(
    () => accounts.filter((a) => !a.isGroup && a.isActive && !a.isFrozen).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [accounts],
  );
  const totals = lineTotals(draft.lines);
  const threshold = status?.journalApprovalThreshold != null ? Number(status.journalApprovalThreshold) : null;
  const needsApproval = threshold !== null && totals.debit >= threshold && totals.debit > 0;
  const { data: approvers } = useJournalApprovers(needsApproval && canPost);
  const busy = save.isPending || submit.isPending || remove.isPending;

  const setLine = (key: number, patch: Partial<LineDraft>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }));

  const toInput = (): SaveJournalEntryInput => ({
    entryType: draft.entryType,
    postingDate: draft.postingDate || undefined,
    reference: draft.reference.trim() || undefined,
    remarks: draft.remarks.trim() || undefined,
    lines: draft.lines
      .filter((line) => line.accountId || Number(line.debit) || Number(line.credit))
      .map((line) => {
        const account = byId.get(line.accountId);
        const party = accountParty(account);
        return {
          accountId: line.accountId,
          debit: Number(line.debit) || 0,
          credit: Number(line.credit) || 0,
          shopId: line.shopId || undefined,
          partyType: party && line.partyId ? party : undefined,
          partyId: party && line.partyId ? line.partyId : undefined,
          remarks: line.remarks.trim() || undefined,
        };
      }),
  });

  /** A message for the first thing that stops the entry being saved, or null. */
  const problem = (() => {
    const lines = toInput().lines;
    if (lines.length < 2) return 'An entry needs at least two lines.';
    for (const [index, line] of lines.entries()) {
      const at = `Line ${index + 1}`;
      const account = byId.get(line.accountId);
      if (!account) return `${at}: choose an account.`;
      if ((line.debit ?? 0) > 0 && (line.credit ?? 0) > 0) return `${at}: enter a debit or a credit, not both.`;
      if (!line.debit && !line.credit) return `${at}: enter an amount.`;
      if (accountNeedsShop(account) && !line.shopId) return `${at}: ${account.name} needs a shop.`;
      const party = accountParty(account);
      if (party && !line.partyId) return `${at}: ${account.name} needs a ${party === 'CUSTOMER' ? 'customer' : 'supplier'}.`;
    }
    if (!totals.balanced) return `Debits and credits differ by ${formatAmount(Math.abs(totals.difference))}.`;
    return null;
  })();

  const saveDraft = async (): Promise<JournalEntry | null> => {
    try {
      const saved = await save.mutateAsync({ id: entry?.id, input: toInput() });
      return saved;
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the journal entry'));
      return null;
    }
  };

  const onSave = async () => {
    const saved = await saveDraft();
    if (!saved) return;
    toast.success(`${saved.entryNumber} saved as a draft`);
    if (!entry) navigate(`/accounting/journals/${saved.id}`, { replace: true });
  };

  const onSubmit = async () => {
    if (needsApproval && !approverId) {
      toast.error('Choose who approves this entry');
      return;
    }
    const saved = await saveDraft();
    if (!saved) return;
    try {
      const result = await submit.mutateAsync({ id: saved.id, approverId: needsApproval ? approverId : undefined });
      toast.success(result.status === 'POSTED' ? `${result.entryNumber} posted` : `${result.entryNumber} sent for approval`);
      navigate(`/accounting/journals/${result.id}`, { replace: true });
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not submit the journal entry'));
      if (!entry) navigate(`/accounting/journals/${saved.id}`, { replace: true });
    }
  };

  const onDelete = () => {
    if (!entry || !window.confirm(`Delete draft ${entry.entryNumber}?`)) return;
    remove.mutate(entry.id, {
      onSuccess: () => {
        toast.success(`${entry.entryNumber} deleted`);
        navigate('/accounting/journals', { replace: true });
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not delete the draft')),
    });
  };

  return (
    <div>
      <PageHeader
        title={entry ? `Journal entry ${entry.entryNumber}` : 'New journal entry'}
        description={entry ? 'Draft — nothing is posted until it is submitted' : 'Debits must equal credits; nothing is posted until you submit'}
      >
        <Button variant="outline" asChild>
          <Link to="/accounting/journals">Back to journals</Link>
        </Button>
      </PageHeader>

      {entry?.rejectionReason ? (
        <p role="status" className="mb-4 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          Sent back by the approver: {entry.rejectionReason}
        </p>
      ) : null}

      <fieldset disabled={!canPost || busy} className="space-y-5">
        <div className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Type</span>
            <select className={selectClass} value={draft.entryType} onChange={(e) => setDraft((d) => ({ ...d, entryType: e.target.value as JournalEntryType }))}>
              {ENTRY_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Posting date</span>
            <Input type="date" value={draft.postingDate} onChange={(e) => setDraft((d) => ({ ...d, postingDate: e.target.value }))} aria-describedby="posting-date-hint" />
            <span id="posting-date-hint" className="block text-xs text-muted-foreground">
              Blank means today
            </span>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Reference</span>
            <Input value={draft.reference} maxLength={100} placeholder="Cheque or bill number" onChange={(e) => setDraft((d) => ({ ...d, reference: e.target.value }))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Remarks</span>
            <Input value={draft.remarks} maxLength={1000} onChange={(e) => setDraft((d) => ({ ...d, remarks: e.target.value }))} />
          </label>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Account</th>
                <th className="w-44 px-3 py-2 font-medium">Shop</th>
                <th className="w-48 px-3 py-2 font-medium">Customer / supplier</th>
                <th className="w-32 px-3 py-2 text-right font-medium">Debit</th>
                <th className="w-32 px-3 py-2 text-right font-medium">Credit</th>
                <th className="w-10 px-3 py-2">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.lines.map((line, index) => {
                const account = byId.get(line.accountId);
                const party = accountParty(account);
                const shopRequired = accountNeedsShop(account);
                const parties = party === 'CUSTOMER' ? (customers ?? []).map((c) => ({ id: c.id, name: c.customerName })) : (suppliers ?? []).map((s) => ({ id: s.id, name: s.supplierName }));
                return (
                  <tr key={line.key} className="border-b border-border/60 align-top last:border-0">
                    <td className="px-3 py-2 pt-4 text-xs text-muted-foreground">{index + 1}</td>
                    <td className="px-3 py-2">
                      <select
                        aria-label={`Line ${index + 1} account`}
                        className={selectClass}
                        value={line.accountId}
                        onChange={(e) => setLine(line.key, { accountId: e.target.value, partyId: '' })}
                      >
                        <option value="">Choose an account…</option>
                        {line.accountId && !postable.some((a) => a.id === line.accountId) ? <option value={line.accountId}>{accountLabel(account)}</option> : null}
                        {postable.map((a) => (
                          <option key={a.id} value={a.id}>
                            {accountLabel(a)}
                          </option>
                        ))}
                      </select>
                      <Input
                        aria-label={`Line ${index + 1} remarks`}
                        className="mt-1 h-8 text-xs"
                        placeholder="Line remarks"
                        maxLength={300}
                        value={line.remarks}
                        onChange={(e) => setLine(line.key, { remarks: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select aria-label={`Line ${index + 1} shop`} className={selectClass} value={line.shopId} onChange={(e) => setLine(line.key, { shopId: e.target.value })}>
                        <option value="">{shopRequired ? 'Choose a shop…' : 'No shop'}</option>
                        {(shops ?? []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.shopName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      {party ? (
                        <select aria-label={`Line ${index + 1} ${party === 'CUSTOMER' ? 'customer' : 'supplier'}`} className={selectClass} value={line.partyId} onChange={(e) => setLine(line.key, { partyId: e.target.value })}>
                          <option value="">{party === 'CUSTOMER' ? 'Choose a customer…' : 'Choose a supplier…'}</option>
                          {parties.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="block pt-2 text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        aria-label={`Line ${index + 1} debit`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        value={line.debit}
                        onChange={(e) => setLine(line.key, { debit: e.target.value.replace(/[^\d.]/g, ''), credit: e.target.value ? '' : line.credit })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        aria-label={`Line ${index + 1} credit`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        value={line.credit}
                        onChange={(e) => setLine(line.key, { credit: e.target.value.replace(/[^\d.]/g, ''), debit: e.target.value ? '' : line.debit })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove line ${index + 1}`}
                        disabled={draft.lines.length <= 2}
                        onClick={() => setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== line.key) }))}
                      >
                        ×
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 text-sm">
              <tr>
                <td colSpan={4} className="px-3 py-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setDraft((d) => ({ ...d, lines: [...d.lines, emptyLine()] }))}>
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

        {needsApproval ? (
          <label className="block max-w-sm space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">
              Approver — entries of {formatAmount(threshold!)} or more need someone else to approve
            </span>
            <select aria-label="Approver" className={selectClass} value={approverId} onChange={(e) => setApproverId(e.target.value)}>
              <option value="">Choose an approver…</option>
              {(approvers ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role.toLowerCase().replace(/_/g, ' ')})
                </option>
              ))}
            </select>
            {approvers && approvers.length === 0 ? <span className="block text-xs text-destructive">Nobody else can approve journal entries. Give someone the Accountant role.</span> : null}
          </label>
        ) : null}

        {problem ? (
          <p className="text-sm text-muted-foreground" data-testid="journal-problem">
            {problem}
          </p>
        ) : null}

        {canPost ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={onSubmit} disabled={busy || problem !== null || (needsApproval && !approverId)}>
              {submit.isPending ? 'Submitting…' : needsApproval ? 'Send for approval' : 'Post'}
            </Button>
            <Button variant="outline" onClick={onSave} disabled={busy || problem !== null}>
              {save.isPending ? 'Saving…' : 'Save draft'}
            </Button>
            {entry ? (
              <Button variant="ghost" className="text-destructive" onClick={onDelete} disabled={busy}>
                Delete draft
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">You can view journal entries but not make them.</p>
        )}
      </fieldset>
    </div>
  );
}

function JournalEntryView({ entry, accounts }: { entry: JournalEntry; accounts: GlAccount[] }) {
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const { data: shops } = useShops();
  const cancel = useCancelJournalEntry();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const shopName = (id: string | null) => (id ? shops?.find((s) => s.id === id)?.shopName ?? '' : '');

  const onCancel = () =>
    cancel.mutate(
      { id: entry.id, reason: reason.trim() },
      {
        onSuccess: (result) => {
          toast.success(`${result.entryNumber} cancelled; its reversal is posted`);
          setCancelling(false);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not cancel the entry')),
      },
    );

  return (
    <div>
      <PageHeader title={`Journal entry ${entry.entryNumber}`} description={`${typeLabel(entry.entryType)} · ${formatDate(entry.postingDate)}`}>
        <Button variant="outline" asChild>
          <Link to="/accounting/journals">Back to journals</Link>
        </Button>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <span className={cn('rounded px-2 py-0.5 text-xs font-medium', ENTRY_STATUS_CLASS[entry.status])} data-testid="journal-status">
          {ENTRY_STATUS_LABEL[entry.status]}
        </span>
        {entry.reference ? <span className="text-muted-foreground">Reference {entry.reference}</span> : null}
        {entry.remarks ? <span className="text-muted-foreground">{entry.remarks}</span> : null}
      </div>
      {entry.status === 'CANCELLED' && entry.cancelReason ? <p className="mb-4 text-sm text-muted-foreground">Cancelled: {entry.cancelReason}</p> : null}
      {entry.status === 'PENDING_APPROVAL' ? <p className="mb-4 text-sm text-muted-foreground">Nothing is posted until the approver approves it in Approvals.</p> : null}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Account</th>
              <th className="px-4 py-2 font-medium">Shop</th>
              <th className="px-4 py-2 font-medium">Remarks</th>
              <th className="px-4 py-2 text-right font-medium">Debit</th>
              <th className="px-4 py-2 text-right font-medium">Credit</th>
            </tr>
          </thead>
          <tbody>
            {(entry.items ?? []).map((item) => (
              <tr key={item.id} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2">
                  {byId.get(item.accountId) ? (
                    <Link className="text-primary hover:underline" to={`/accounting/reports/general-ledger?accountId=${item.accountId}`}>
                      {accountLabel(byId.get(item.accountId))}
                    </Link>
                  ) : (
                    accountLabel(undefined)
                  )}
                </td>
                <td className="px-4 py-2 text-muted-foreground">{shopName(item.shopId)}</td>
                <td className="px-4 py-2 text-muted-foreground">{item.remarks}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatAmount(item.debit, true)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatAmount(item.credit, true)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border bg-muted/30 font-semibold">
            <tr>
              <td colSpan={3} className="px-4 py-2">
                Total
              </td>
              <td className="px-4 py-2 text-right tabular-nums">{formatAmount(entry.totalDebit)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatAmount(entry.totalCredit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {entry.status === 'POSTED' && canPost ? (
        <div className="mt-5">
          {cancelling ? (
            <div className="max-w-lg space-y-2 rounded-xl border border-border bg-card p-4">
              <label className="block space-y-1 text-sm">
                <span className="text-xs font-medium text-muted-foreground">Why is it being cancelled?</span>
                <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} autoFocus />
              </label>
              <p className="text-xs text-muted-foreground">A reversing entry dated today is posted; the original stays in the ledger.</p>
              <div className="flex gap-2">
                <Button variant="destructive" onClick={onCancel} disabled={cancel.isPending || reason.trim().length < 3}>
                  {cancel.isPending ? 'Cancelling…' : 'Cancel entry'}
                </Button>
                <Button variant="ghost" onClick={() => setCancelling(false)} disabled={cancel.isPending}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setCancelling(true)}>
              Cancel entry
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default JournalEntryPage;
