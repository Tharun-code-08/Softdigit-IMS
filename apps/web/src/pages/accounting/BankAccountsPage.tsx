import { Plus } from '@/components/ui/icons';
import { FilePicker } from '@/components/shared/file-picker';
import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { useConfirm } from '@/hooks/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  BANK_ACCOUNT_KINDS,
  type BankAccount,
  type BankAccountKind,
  type DateOrder,
  STATEMENT_FIELDS,
  type StatementField,
  type StatementMapping,
  type StatementPreview,
  describeRules,
  useBankAccounts,
  useBankTransactions,
  useCreateBankAccount,
  useImportStatement,
  usePreviewStatement,
  useStatementImports,
  useUndoStatementImport,
  useUpdateBankAccount,
} from '@/hooks/accounting/use-banking';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { day, masked, money } from './banking-format';

/** A form field: full width on a phone, its own width from sm up. */
const field = 'w-full space-y-1 text-sm sm:w-auto';
const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const DATE_ORDERS: { value: DateOrder; label: string }[] = [
  { value: 'DMY', label: 'Day first (05/11/2026)' },
  { value: 'MDY', label: 'Month first (11/05/2026)' },
  { value: 'YMD', label: 'Year first (2026/11/05)' },
];

/**
 * Company bank accounts and their statements (accounting roadmap 5.1): each account's bank details and ledger, its book
 * balance against its statement balance, importing a statement (CSV or Excel) with the columns read from its header,
 * its imports (which can be undone) and its transactions.
 */
export function BankAccountsPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const accountsQuery = useBankAccounts();
  const accounts = accountsQuery.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const selected = accounts.find((a) => a.id === selectedId) ?? accounts[0] ?? null;
  return (
    <div className="space-y-6">
      <PageHeader title="Bank accounts" description="Your bank accounts and their statements, against what the books hold">
        {accounts.length ? (
          <Button asChild variant="outline">
            <Link to={selected ? `/accounting/banking/reconcile?account=${selected.id}` : '/accounting/banking/reconcile'}>Reconcile</Link>
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <Link to="/accounting/banking/cheques">Cheques</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/accounting/banking/guarantees">Guarantees</Link>
        </Button>
        {canEdit ? (
          <Button onClick={() => setAdding(true)} disabled={adding}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New bank account
          </Button>
        ) : null}
      </PageHeader>
      <QueryState query={accountsQuery} what="bank accounts" isEmpty={() => false}>
        {() => (
        <>
          <Accounts accounts={accounts} selected={selected} onSelect={setSelectedId} canEdit={canEdit} />
          {canEdit && adding ? <AddBankAccount accounts={accounts} onClose={() => setAdding(false)} /> : null}
          {selected ? (
            <>
              {canEdit ? <ImportStatement key={selected.id} account={selected} /> : null}
              <Imports account={selected} canEdit={canEdit} />
              <Transactions account={selected} />
            </>
          ) : null}
        </>
        )}
      </QueryState>
    </div>
  );
}

function Accounts({ accounts, selected, onSelect, canEdit }: { accounts: BankAccount[]; selected: BankAccount | null; onSelect: (id: string) => void; canEdit: boolean }) {
  const update = useUpdateBankAccount();
  if (!accounts.length) {
    return (
      <section className={section}>
        <EmptyState compact title="No bank accounts yet. Add one for each bank ledger to import its statements." />
      </section>
    );
  }
  return (
    <section className={section} aria-labelledby="bank-accounts-heading">
      <h2 id="bank-accounts-heading" className="font-semibold">
        Accounts
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm" data-testid="bank-accounts">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Bank</th>
              <th className={th}>Account</th>
              <th className={th}>Ledger</th>
              <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Book balance</th>
              <th className={cn(th, 'text-right')}>Statement balance</th>
              <th className={cn(th, 'text-right')}>Unreconciled</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr
                key={a.id}
                className={cn('border-b border-border/60 last:border-0', selected?.id === a.id && 'bg-accent/50', !a.isActive && 'text-muted-foreground')}
                {...rowOpenProps(() => onSelect(a.id))}
              >
                <td className={td}>
                  <div className="font-medium">
                    {a.bankName}
                    {a.isDefault ? <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-300">default</span> : null}
                  </div>
                  <div className="text-xs text-muted-foreground">{[BANK_ACCOUNT_KINDS.find((k) => k.value === a.kind)?.label, a.branch].filter(Boolean).join(' · ')}</div>
                </td>
                <td className={td}>
                  <div className="font-mono text-xs">{masked(a.accountNumber)}</div>
                  <div className="text-xs text-muted-foreground">{a.ifsc ?? ''}</div>
                </td>
                <td className={td}>
                  {a.glAccount.code} {a.glAccount.name}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{money(a.bookBalance)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>
                  {money(a.statement?.lastBalance)}
                  {a.statement?.lastDate ? <div className="text-xs text-muted-foreground">{day(a.statement.lastDate)}</div> : null}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{a.statement?.unreconciled ?? 0}</td>
                <td className="py-1.5 text-right">
                  {canEdit && !a.isDefault && a.isActive ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        update.mutate({ id: a.id, isDefault: true }, { onSuccess: () => toast.success(`${a.bankName} is the default`), onError: fail('Could not change the default') });
                      }}
                    >
                      Make default
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AddBankAccount({ accounts, onClose }: { accounts: BankAccount[]; onClose: () => void }) {
  const create = useCreateBankAccount();
  const { data: ledgers = [] } = useGlAccounts();
  const linked = new Set(accounts.map((a) => a.glAccountId));
  const free = ledgers.filter((l) => l.accountType === 'BANK' && !l.isGroup && l.isActive && !linked.has(l.id));
  const [form, setForm] = useState({ bankName: '', accountNumber: '', ifsc: '', branch: '', accountHolder: '', kind: 'CURRENT' as BankAccountKind, glAccountId: '' });
  const setValue = (key: keyof typeof form) => (value: string) => setForm((p) => ({ ...p, [key]: value }));
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setValue(key)(e.target.value);
  const add = () =>
    create.mutate(
      {
        bankName: form.bankName.trim(),
        accountNumber: form.accountNumber.trim(),
        ifsc: form.ifsc.trim() || undefined,
        branch: form.branch.trim() || undefined,
        accountHolder: form.accountHolder.trim() || undefined,
        kind: form.kind,
        glAccountId: form.glAccountId || undefined,
      },
      {
        onSuccess: (a) => {
          toast.success(`${a.bankName} added (ledger ${a.glAccount.code} ${a.glAccount.name})`);
          onClose();
        },
        onError: fail('Could not add the bank account'),
      },
    );
  return (
    <section className={section} aria-labelledby="add-bank-heading" data-testid="add-bank-account">
      <h2 id="add-bank-heading" className="font-semibold">
        Add a bank account
      </h2>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className={field}>
          <span className={caption}>Bank</span>
          <Input aria-label="Bank name" className="w-full sm:w-44" maxLength={100} value={form.bankName} onChange={set('bankName')} placeholder="HDFC Bank" />
        </label>
        <label className={field}>
          <span className={caption}>Account number</span>
          <Input aria-label="Account number" className="w-full font-mono sm:w-48" maxLength={30} value={form.accountNumber} onChange={set('accountNumber')} />
        </label>
        <label className={field}>
          <span className={caption}>IFSC</span>
          <Input aria-label="IFSC" className="w-full font-mono uppercase sm:w-36" maxLength={11} value={form.ifsc} onChange={set('ifsc')} />
        </label>
        <label className={field}>
          <span className={caption}>Branch</span>
          <Input aria-label="Branch" className="w-full sm:w-36" maxLength={100} value={form.branch} onChange={set('branch')} />
        </label>
        <label className={field}>
          <span className={caption}>Account holder</span>
          <Input aria-label="Account holder" className="w-full sm:w-48" maxLength={150} value={form.accountHolder} onChange={set('accountHolder')} />
        </label>
        <label className={field}>
          <span className={caption}>Type</span>
          <ChoiceSelect
            aria-label="Account type"
            className="sm:w-40"
            value={form.kind}
            onValueChange={setValue('kind')}
            options={BANK_ACCOUNT_KINDS.map((k) => ({ value: k.value, label: k.label }))}
          />
        </label>
        <label className={field}>
          <span className={caption}>Ledger</span>
          <ChoiceSelect
            aria-label="Ledger"
            className="sm:w-72"
            search="accounts"
            emptyLabel="A new ledger under Bank Accounts"
            value={form.glAccountId}
            onValueChange={setValue('glAccountId')}
            options={free.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <Button onClick={add} disabled={!form.bankName.trim() || form.accountNumber.trim().length < 6 || create.isPending}>
          Add bank account
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </section>
  );
}

function ImportStatement({ account }: { account: BankAccount }) {
  const preview = usePreviewStatement();
  const importStatement = useImportStatement();
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<StatementPreview | null>(null);
  const [mapping, setMapping] = useState<StatementMapping>({});
  const [headerRow, setHeaderRow] = useState(1);
  const [dateOrder, setDateOrder] = useState<DateOrder>('DMY');

  const onFile = (next: File | null) => {
    setFile(next);
    setRead(null);
    if (!next) return;
    preview.mutate(
      { accountId: account.id, file: next },
      {
        onSuccess: (p) => {
          setRead(p);
          setMapping(p.suggestedMapping);
          setHeaderRow(p.headerRow);
          setDateOrder(p.dateOrder);
        },
        onError: fail('Could not read the statement'),
      },
    );
  };
  const setField = (field: StatementField, value: string) =>
    setMapping((m) => {
      const next = { ...m };
      if (value === '') delete next[field];
      else next[field] = Number(value);
      return next;
    });
  const onImport = () => {
    if (!file || !read) return;
    importStatement.mutate(
      { accountId: account.id, file, sheet: read.sheet, headerRow, mapping, dateOrder },
      {
        onSuccess: (r) => {
          const rules = describeRules(r.rules);
          toast.success(
            `${r.imported} transaction${r.imported === 1 ? '' : 's'} imported${r.duplicates ? `; ${r.duplicates} were already there` : ''}${r.autoMatched ? `; ${r.autoMatched} matched to the books` : ''}${rules ? `; ${rules}` : ''}`,
          );
          setFile(null);
          setRead(null);
        },
        onError: fail('Nothing was imported'),
      },
    );
  };
  const headers = read?.headers ?? [];

  return (
    <section className={section} aria-labelledby="import-statement-heading" data-testid="import-statement">
      <h2 id="import-statement-heading" className="font-semibold">
        Import a statement for {account.bankName} {masked(account.accountNumber)}
      </h2>
      <p className="text-sm text-muted-foreground">CSV or Excel, as the bank exports it. Lines already imported (an overlapping statement) are not added again.</p>
      <FilePicker label="Statement file" accept=".csv,.xlsx,.xls" chosen={file?.name} onFiles={(files) => onFile(files[0] ?? null)} />
      {preview.isPending ? <p className="text-sm text-muted-foreground">Reading…</p> : null}
      {read ? (
        <div className="space-y-3" data-testid="statement-preview">
          <p className="text-sm">
            {read.fileName}: {read.rowCount} rows below the header on row {read.headerRow}
            {read.sheets.length > 1 ? ` of sheet ${read.sheet}` : ''}.
            {read.trial ? ` With the suggested columns: ${read.trial.transactions} transactions, ${read.trial.skipped} rows skipped.` : ' Choose at least the date and the money columns.'}
          </p>
          {read.trial?.problems.length ? (
            <ul className="list-disc pl-5 text-sm text-red-700 dark:text-red-300">
              {read.trial.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          <div className="m-fields grid gap-3 md:grid-cols-3">
            {STATEMENT_FIELDS.map((f) => (
              <label key={f.key} className="space-y-1 text-sm">
                <span className={caption}>{f.label}</span>
                <ChoiceSelect
                  aria-label={`Column for ${f.label}`}
                  emptyLabel="—"
                  value={String(mapping[f.key] ?? '')}
                  onValueChange={(next) => setField(f.key, next)}
                  options={headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))}
                />
              </label>
            ))}
            <label className="space-y-1 text-sm">
              <span className={caption}>Header row</span>
              <Input aria-label="Header row" type="number" min={1} value={headerRow} onChange={(e) => setHeaderRow(Math.max(1, Number(e.target.value) || 1))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Dates</span>
              <ChoiceSelect
                aria-label="Date order"
                value={dateOrder}
                onValueChange={(next) => setDateOrder(next as DateOrder)}
                options={DATE_ORDERS}
              />
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-xs" data-testid="statement-sample">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  {headers.map((h, i) => (
                    <th key={`${i}-${h}`} className="py-1 pr-3 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {read.sample.map((row, r) => (
                  <tr key={r} className="border-b border-border/60 last:border-0">
                    {headers.map((_, i) => (
                      <td key={i} className="py-1 pr-3">
                        {row[i] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={onImport} disabled={mapping.date === undefined || importStatement.isPending}>
            {importStatement.isPending ? 'Importing…' : 'Import statement'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Imports({ account, canEdit }: { account: BankAccount; canEdit: boolean }) {
  const importsQuery = useStatementImports(account.id);
  const imports = importsQuery.data ?? [];
  const undo = useUndoStatementImport();
  const { confirm, confirmDialog } = useConfirm();
  if (importsQuery.isError) return <QueryErrorLine error={importsQuery.error} what="statement imports" onRetry={() => void importsQuery.refetch()} />;
  if (!imports.length) return null;
  const onUndo = async (importId: string, fileName: string) => {
    if (
      !(await confirm({
        title: `Undo the import of ${fileName}?`,
        description: 'Its transactions are removed.',
        confirmLabel: 'Undo import',
        variant: 'destructive',
      }))
    )
      return;
    undo.mutate({ accountId: account.id, importId }, { onSuccess: (r) => toast.success(`${r.removed} transaction${r.removed === 1 ? '' : 's'} removed`), onError: fail('Could not undo the import') });
  };
  return (
    <section className={section} aria-labelledby="statement-imports-heading">
      {confirmDialog}
      <h2 id="statement-imports-heading" className="font-semibold">
        Statements imported
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm" data-testid="statement-imports">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>File</th>
              <th className={th}>Period</th>
              <th className={cn(th, 'text-right')}>Added</th>
              <th className={cn(th, 'text-right')}>Already there</th>
              <th className={cn(th, 'text-right')}>Closing balance</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {imports.map((i) => (
              <tr key={i.id} className="border-b border-border/60 last:border-0">
                <td className={td}>
                  {i.fileName}
                  <div className="text-xs text-muted-foreground">{new Date(i.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</div>
                </td>
                <td className={td}>
                  {day(i.fromDate)} – {day(i.toDate)}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{i.importedCount}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{i.duplicateCount}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{money(i.closingBalance)}</td>
                <td className="py-1.5 text-right">
                  {canEdit ? (
                    <Button size="sm" variant="ghost" onClick={() => void onUndo(i.id, i.fileName)} disabled={undo.isPending}>
                      Undo
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Transactions({ account }: { account: BankAccount }) {
  const txnQuery = useBankTransactions(account.id);
  const { data } = txnQuery;
  const rows = data?.rows ?? [];
  return (
    <section className={section} aria-labelledby="bank-transactions-heading">
      <h2 id="bank-transactions-heading" className="font-semibold">
        Transactions
      </h2>
      {txnQuery.isError ? (
        <QueryErrorLine error={txnQuery.error} what="transactions" onRetry={() => void txnQuery.refetch()} />
      ) : txnQuery.isLoading ? (
        <LoadingSkeleton rows={3} cols={5} />
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm" data-testid="bank-transactions">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Date</th>
                <th data-mobile-cell="title" className={th}>Description</th>
                <th className={th}>Reference</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Deposit</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Withdrawal</th>
                <th className={cn(th, 'text-right')}>Balance</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-b border-border/60 last:border-0">
                  <td className={cn(td, 'whitespace-nowrap')}>{day(t.txnDate)}</td>
                  <td className={cn(td, 'max-w-[24rem] truncate')} title={t.description}>
                    {t.description}
                  </td>
                  <td className={cn(td, 'font-mono text-xs')}>{t.reference ?? ''}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{Number(t.deposit) ? money(t.deposit) : ''}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{Number(t.withdrawal) ? money(t.withdrawal) : ''}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(t.balance)}</td>
                  <td className={cn(td, 'text-xs')}>{t.status === 'UNRECONCILED' ? 'Unreconciled' : t.status === 'RECONCILED' ? 'Reconciled' : 'Ignored'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border text-sm font-medium">
              <tr>
                <td className={td} colSpan={3}>
                  {data?.totals.count} transactions
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{money(data?.totals.deposits)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{money(data?.totals.withdrawals)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No statement transactions yet." />
      )}
    </section>
  );
}

export default BankAccountsPage;
