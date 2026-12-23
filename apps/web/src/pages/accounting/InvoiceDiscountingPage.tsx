import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type GlAccount, useAccountingStatus, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  DISCOUNTING_STATUS_LABEL,
  type InvoiceDiscounting,
  useCancelInvoiceDiscounting,
  useDeleteInvoiceDiscounting,
  useDiscountableInvoices,
  useDisburseInvoiceDiscounting,
  useInvoiceDiscountings,
  useSaveInvoiceDiscounting,
  useSettleInvoiceDiscounting,
} from '@/hooks/accounting/use-invoice-discounting';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useShops } from '@/hooks/use-shops';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const STATUS_CLASS = { DRAFT: 'text-muted-foreground', DISBURSED: 'text-amber-700 dark:text-amber-300', SETTLED: 'text-emerald-700 dark:text-emerald-300', CANCELLED: 'text-muted-foreground' } as const;
const postable = (a: GlAccount) => !a.isGroup && a.isActive;
/** The seeded accounts an advance may be owed on (as the API allows). */
const LOAN_TEMPLATE_KEYS = ['secured_loans', 'unsecured_loans', 'bank_overdraft'];

/**
 * Invoice discounting (accounting roadmap 7.4): open sales invoices pledged to a bank or financier for an advance, with
 * recourse. The invoices stay with the customers to pay as usual; the advance is a loan until it is repaid.
 */
export function InvoiceDiscountingPage() {
  const canChange = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const { data: rows = [], isLoading, isError } = useInvoiceDiscountings();
  const { data: status } = useAccountingStatus();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const current = editing && editing !== 'new' ? (rows.find((r) => r.id === editing) ?? null) : null;
  const live = rows.filter((r) => r.status === 'DISBURSED');
  const owed = live.reduce((sum, r) => sum + Number(r.loanAmount), 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Invoice discounting" description="Invoices pledged to a bank for an advance: the advance is a loan until it is repaid">
        {canChange ? (
          <Button onClick={() => setEditing('new')} disabled={status?.books !== 'ACTIVE'}>
            New discounting
          </Button>
        ) : null}
      </PageHeader>

      {status && status.books !== 'ACTIVE' ? <p className="text-sm text-muted-foreground">Activate the books to discount invoices: the advance and its repayment are posted to them.</p> : null}
      {editing ? <DiscountingEditor key={editing} row={current} onDone={() => setEditing(null)} /> : null}

      <section className={section} aria-labelledby="discountings-heading">
        <div>
          <h2 id="discountings-heading" className="font-semibold">
            Discountings
          </h2>
          <p className="text-xs text-muted-foreground">
            With recourse: the customers still owe the invoices and pay them as usual, and whatever they do not pay the company still owes the bank. {live.length ? `Owed to banks now: ${formatAmount(owed)} on ${live.length} ${live.length === 1 ? 'advance' : 'advances'}.` : ''}
          </p>
        </div>
        {isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load the discountings.
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length ? (
          <div className="space-y-3" data-testid="discountings">
            {rows.map((r) => (
              <DiscountingCard key={r.id} row={r} canChange={canChange} onEdit={() => setEditing(r.id)} />
            ))}
          </div>
        ) : (
          <EmptyState compact title="No invoices discounted yet." />
        )}
      </section>
    </div>
  );
}

function DiscountingCard({ row: r, canChange, onEdit }: { row: InvoiceDiscounting; canChange: boolean; onEdit: () => void }) {
  const disburse = useDisburseInvoiceDiscounting();
  const remove = useDeleteInvoiceDiscounting();
  const cancel = useCancelInvoiceDiscounting();
  const { confirm, confirmDialog } = useConfirm();
  const [acting, setActing] = useState<'settle' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const onDisburse = () => disburse.mutate(r.id, { onSuccess: () => toast.success(`${r.discountingNumber} disbursed: ${formatAmount(r.net)} into ${r.bankAccount.name}`), onError: failed('Could not disburse it') });
  const onCancel = () =>
    cancel.mutate(
      { id: r.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${r.discountingNumber} cancelled${r.status === 'DISBURSED' ? ': the advance is reversed' : ''}`);
          setActing(null);
        },
        onError: failed('Could not cancel it'),
      },
    );

  return (
    <article className={cn('space-y-2 rounded-lg border border-border/60 p-3', r.status === 'CANCELLED' && 'opacity-70')} data-testid={`discounting-${r.discountingNumber}`}>
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {r.discountingNumber} · {r.financier}
            {r.reference ? <span className="font-normal text-muted-foreground"> ({r.reference})</span> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {r.shop.name} · advance on {day(r.discountDate)}, to be repaid by {day(r.dueDate)}
            {r.settledDate ? ` · repaid on ${day(r.settledDate)}` : ''}
          </p>
        </div>
        <p className="text-sm">
          <span className={STATUS_CLASS[r.status]}>{DISCOUNTING_STATUS_LABEL[r.status]}</span>
          {r.overdue ? <span className="ml-2 text-destructive">Past its repayment date</span> : null}
        </p>
      </div>

      <dl className="grid gap-2 text-sm max-md:grid-cols-2 sm:grid-cols-5" data-testid="discounting-figures">
        <div>
          <dt className={caption}>Invoices outstanding</dt>
          <dd className="tabular-nums">{formatAmount(r.invoiceTotal)}</dd>
        </div>
        <div>
          <dt className={caption}>Advance ({r.advancePercent}%)</dt>
          <dd className="tabular-nums">{formatAmount(r.loanAmount)}</dd>
        </div>
        <div>
          <dt className={caption}>Charges kept back</dt>
          <dd className="tabular-nums">{formatAmount(r.charges)}</dd>
        </div>
        <div>
          <dt className={caption}>Into {r.bankAccount.name}</dt>
          <dd className="tabular-nums">{formatAmount(r.net)}</dd>
        </div>
        <div>
          <dt className={caption}>Owed on</dt>
          <dd>
            {r.loanAccount.code} {r.loanAccount.name}
          </dd>
        </div>
      </dl>

      {r.coverage ? (
        <p className="text-xs text-muted-foreground" data-testid="discounting-coverage">
          Since pledging, the customers have paid {formatAmount(r.coverage.collected)} and still owe {formatAmount(r.coverage.open)}
          {Number(r.coverage.overdue) > 0 ? <span className="text-destructive">, {formatAmount(r.coverage.overdue)} of it past due</span> : ''}.{' '}
          {r.coverage.covered ? 'That covers the advance.' : ''}
        </p>
      ) : null}
      {r.status === 'SETTLED' && r.interest ? <p className="text-xs text-muted-foreground">Further interest paid on repayment: {formatAmount(r.interest)}.</p> : null}
      {r.cancelReason ? <p className="text-xs text-muted-foreground">Cancelled: {r.cancelReason}</p> : null}

      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {r.invoices.length} {r.invoices.length === 1 ? 'invoice' : 'invoices'}
        </summary>
        <table className="mt-2 w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th data-mobile-cell="title" className={th}>Invoice</th>
              <th className={th}>Customer</th>
              <th className={th}>Due</th>
              <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Pledged</th>
              <th data-mobile-cell="value" className={cn(th, 'text-right')}>Outstanding now</th>
            </tr>
          </thead>
          <tbody>
            {r.invoices.map((i) => (
              <tr key={i.id} className="border-t border-border/60">
                <td className={td}>{i.invoiceNumber}</td>
                <td className={td}>{i.customer.name}</td>
                <td className={td}>{i.dueDate ? day(i.dueDate) : '—'}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(i.pledged)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(i.outstanding)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {canChange ? (
        <div className="flex flex-wrap gap-2">
          {r.status === 'DRAFT' ? (
            <>
              <Button size="sm" onClick={onDisburse} disabled={disburse.isPending}>
                {disburse.isPending ? 'Posting…' : 'Advance received'}
              </Button>
              <Button aria-label={`Edit ${r.discountingNumber}`} size="sm" variant="ghost" onClick={onEdit}>
                Edit
              </Button>
              <Button aria-label={`Delete ${r.discountingNumber}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={async () => {
                  if (await confirm({ title: `Delete ${r.discountingNumber}?`, description: 'The draft goes; nothing has been posted from it.', confirmLabel: 'Delete', variant: 'destructive' }))
                    void remove.mutateAsync(r.id).then(() => toast.success(`${r.discountingNumber} deleted`), failed('Could not delete it'));
                }}
              >
                Delete
              </Button>
            </>
          ) : null}
          {r.status === 'DISBURSED' && acting === null ? (
            <>
              <Button size="sm" onClick={() => setActing('settle')}>
                Repaid
              </Button>
              <Button aria-label={`Cancel ${r.discountingNumber}`} size="sm" variant="ghost" onClick={() => setActing('cancel')}>
                Cancel
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {acting === 'settle' ? <SettleForm row={r} onDone={() => setActing(null)} /> : null}
      {acting === 'cancel' ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="cancel-form">
          <Input aria-label="Why it is cancelled" className="h-8 w-64 text-xs" placeholder="Why it is cancelled" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" variant="destructive" disabled={!reason.trim() || cancel.isPending} onClick={onCancel}>
            Cancel and reverse the advance
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setActing(null)}>
            Keep it
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function SettleForm({ row, onDone }: { row: InvoiceDiscounting; onDone: () => void }) {
  const settle = useSettleInvoiceDiscounting();
  const { data: accounts = [] } = useGlAccounts();
  const today = localDateString();
  const banks = accounts.filter((a) => postable(a) && a.accountType === 'BANK');
  const expenses = accounts.filter((a) => postable(a) && a.rootType === 'EXPENSE');
  const [settledDate, setSettledDate] = useState(today);
  const [accountId, setAccountId] = useState(row.bankAccount.id);
  const [interest, setInterest] = useState('');
  const [interestAccountId, setInterestAccountId] = useState(row.chargesAccount?.id ?? '');
  const extra = interest === '' ? 0 : Number(interest);

  const problem = !settledDate || settledDate > today ? 'The repayment is dated today or earlier.' : settledDate < row.discountDate ? 'It cannot be repaid before the advance was received.' : !accountId ? 'Choose the bank account it was repaid from.' : !(extra >= 0) ? 'Interest cannot be negative.' : null;
  const onSave = () =>
    settle.mutate(
      { id: row.id, input: { settledDate, accountId, interest: extra > 0 ? extra : undefined, interestAccountId: extra > 0 && interestAccountId ? interestAccountId : undefined } },
      {
        onSuccess: () => {
          toast.success(`${row.discountingNumber} repaid: ${formatAmount(Number(row.loanAmount) + extra)} out of the bank`);
          onDone();
        },
        onError: failed('Could not record the repayment'),
      },
    );

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" role="group" aria-label={`Repayment of ${row.discountingNumber}`} data-testid="settle-form">
      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Repaid on</span>
          <Input aria-label="Repaid on" type="date" value={settledDate} min={row.discountDate} max={today} onChange={(e) => setSettledDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Repaid from</span>
          <ChoiceSelect
            aria-label="Repaid from"
            search="accounts"
            value={accountId}
            onValueChange={setAccountId}
            // The account the money went into stays listed even if it can no longer be posted to.
            options={(banks.some((a) => a.id === row.bankAccount.id) ? banks : [row.bankAccount, ...banks]).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Further interest paid (optional)</span>
          <Input aria-label="Further interest" type="number" min="0" step="0.01" value={interest} onChange={(e) => setInterest(e.target.value)} />
        </label>
        {extra > 0 ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Interest goes to</span>
            <ChoiceSelect
              aria-label="Interest account"
              search="accounts"
              emptyLabel="Bank Charges"
              value={interestAccountId}
              onValueChange={setInterestAccountId}
              options={expenses.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
            />
          </label>
        ) : null}
      </div>
      <p className="text-sm" data-testid="settle-total">
        {formatAmount(row.loanAmount)} clears the loan{extra > 0 ? ` and ${formatAmount(extra)} interest` : ''}: <span className="font-medium tabular-nums">{formatAmount(Number(row.loanAmount) + extra)}</span> out of the bank.
      </p>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="settle-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={problem !== null || settle.isPending}>
          {settle.isPending ? 'Posting…' : 'Record the repayment'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

function DiscountingEditor({ row, onDone }: { row: InvoiceDiscounting | null; onDone: () => void }) {
  const save = useSaveInvoiceDiscounting();
  const { data: shops = [] } = useShops();
  const { data: accounts = [] } = useGlAccounts();
  const today = localDateString();
  const [shopId, setShopId] = useState(row?.shop.id ?? '');
  const effectiveShop = shopId || (shops.length === 1 ? shops[0].id : '');
  const { data: open = [], isLoading: loadingInvoices } = useDiscountableInvoices(effectiveShop || null);
  const [financier, setFinancier] = useState(row?.financier ?? '');
  const [reference, setReference] = useState(row?.reference ?? '');
  const [discountDate, setDiscountDate] = useState(row?.discountDate ?? today);
  const [dueDate, setDueDate] = useState(row?.dueDate ?? '');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(row?.invoices.map((i) => i.id) ?? []));
  const [loanAmount, setLoanAmount] = useState(row ? String(Number(row.loanAmount)) : '');
  const [charges, setCharges] = useState(row ? String(Number(row.charges)) : '');
  const [bankAccountId, setBankAccountId] = useState(row?.bankAccount.id ?? '');
  const [loanAccountId, setLoanAccountId] = useState(row?.loanAccount.id ?? '');
  const [chargesAccountId, setChargesAccountId] = useState(row?.chargesAccount?.id ?? '');
  const [remarks, setRemarks] = useState(row?.remarks ?? '');

  // The draft's own invoices are offered with the open ones (they are pledged to it, so not "open").
  const invoices = useMemo(() => {
    const own = (row?.invoices ?? []).filter((i) => row?.shop.id === effectiveShop && !open.some((o) => o.id === i.id));
    return [...own, ...open];
  }, [open, row, effectiveShop]);
  const banks = accounts.filter((a) => postable(a) && a.accountType === 'BANK');
  // Loan accounts only: not the accounts the books post to by themselves (received-not-billed, customer advances…).
  const liabilities = accounts.filter(
    (a) =>
      postable(a) &&
      a.rootType === 'LIABILITY' &&
      a.accountType !== 'PAYABLE' &&
      a.accountType !== 'TAX' &&
      a.accountType !== 'STOCK_RECEIVED_NOT_BILLED' &&
      (!a.templateKey || LOAN_TEMPLATE_KEYS.includes(a.templateKey)),
  );
  const expenses = accounts.filter((a) => postable(a) && a.rootType === 'EXPENSE');
  const defaultLoan = liabilities.find((a) => a.templateKey === 'secured_loans');
  const loanAccount = loanAccountId || defaultLoan?.id || '';
  const bankAccount = bankAccountId || (banks.length === 1 ? banks[0].id : '');

  const total = invoices.filter((i) => picked.has(i.id)).reduce((sum, i) => sum + Number(i.outstanding), 0);
  const loan = Number(loanAmount);
  const fee = charges === '' ? 0 : Number(charges);
  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const problem = !effectiveShop
    ? 'Choose the shop.'
    : !financier.trim()
      ? 'Name the bank or financier.'
      : !picked.size
        ? 'Choose the invoices to pledge.'
        : !(loan > 0)
          ? 'Give the amount advanced.'
          : loan > total + 0.0001
            ? `The advance is more than the invoices have outstanding (${formatAmount(total)}).`
            : !(fee >= 0)
              ? 'The charges cannot be negative.'
              : fee >= loan
                ? 'The charges take the whole advance.'
                : !dueDate
                  ? 'Give the date it is to be repaid by.'
                  : dueDate < discountDate
                    ? 'The repayment date is before the advance.'
                    : !bankAccount
                      ? 'Choose the bank account the advance comes into.'
                      : !loanAccount
                        ? 'Choose the loan account it is owed on.'
                        : null;

  const onSave = () =>
    save.mutate(
      {
        id: row?.id,
        input: {
          shopId: effectiveShop,
          financier: financier.trim(),
          reference: reference.trim() || undefined,
          discountDate,
          dueDate,
          invoiceIds: invoices.filter((i) => picked.has(i.id)).map((i) => i.id),
          loanAmount: loan,
          charges: fee,
          bankAccountId: bankAccount,
          loanAccountId: loanAccount,
          chargesAccountId: chargesAccountId || undefined,
          remarks: remarks.trim() || undefined,
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.discountingNumber} saved as a draft: mark the advance received when it reaches the bank`);
          onDone();
        },
        onError: failed('Could not save the discounting'),
      },
    );

  const title = row ? `Edit ${row.discountingNumber}` : 'New discounting';
  return (
    <section className={section} aria-label={title} data-testid="discounting-editor">
      <h2 className="font-semibold">{title}</h2>
      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <ChoiceSelect
            aria-label="Shop"
            emptyLabel="Choose…"
            disabled={Boolean(row)}
            value={effectiveShop}
            onValueChange={(next) => {
              setShopId(next);
              setPicked(new Set());
            }}
            options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Bank or financier</span>
          <Input aria-label="Financier" value={financier} maxLength={160} onChange={(e) => setFinancier(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Its reference (optional)</span>
          <Input aria-label="Financier reference" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Advance received on</span>
          <Input aria-label="Advance date" type="date" value={discountDate} onChange={(e) => setDiscountDate(e.target.value)} />
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm" data-testid="discountable-invoices">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th} />
              <th data-mobile-cell="title" className={th}>Invoice</th>
              <th className={th}>Customer</th>
              <th className={th}>Due</th>
              <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Outstanding</th>
            </tr>
          </thead>
          <tbody>
            {!effectiveShop ? null : loadingInvoices ? (
              <tr>
                <td className={td} colSpan={5}>
                  Loading…
                </td>
              </tr>
            ) : invoices.length ? (
              invoices.map((i) => (
                <tr key={i.id} className="border-b border-border/60 last:border-0">
                  <td className={td}>
                    <input type="checkbox" aria-label={`Pledge ${i.invoiceNumber}`} checked={picked.has(i.id)} onChange={() => toggle(i.id)} />
                  </td>
                  <td className={td}>{i.invoiceNumber}</td>
                  <td className={td}>{i.customer.name}</td>
                  <td className={td}>{i.dueDate ? day(i.dueDate) : '—'}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(i.outstanding)}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td className={cn(td, 'text-muted-foreground')} colSpan={5}>
                  The shop has no open invoices to pledge.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-sm" data-testid="pledged-total">
        {picked.size} {picked.size === 1 ? 'invoice' : 'invoices'} with <span className="font-medium tabular-nums">{formatAmount(total)}</span> outstanding
        {loan > 0 && total > 0 ? `: an advance of ${((loan * 100) / total).toFixed(2)}%, ${formatAmount(loan - fee)} into the bank` : ''}.
      </p>

      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Amount advanced</span>
          <Input aria-label="Amount advanced" type="number" min="0" step="0.01" value={loanAmount} onChange={(e) => setLoanAmount(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Charges kept back (optional)</span>
          <Input aria-label="Charges" type="number" min="0" step="0.01" value={charges} onChange={(e) => setCharges(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>To be repaid by</span>
          <Input aria-label="Repayment date" type="date" value={dueDate} min={discountDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Comes into</span>
          <ChoiceSelect
            aria-label="Bank account"
            search="accounts"
            emptyLabel="Choose…"
            value={bankAccount}
            onValueChange={setBankAccountId}
            options={banks.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Owed on (loan account)</span>
          <ChoiceSelect
            aria-label="Loan account"
            search="accounts"
            emptyLabel="Choose…"
            value={loanAccount}
            onValueChange={setLoanAccountId}
            options={liabilities.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Charges go to</span>
          <ChoiceSelect
            aria-label="Charges account"
            search="accounts"
            emptyLabel="Bank Charges"
            value={chargesAccountId}
            onValueChange={setChargesAccountId}
            options={expenses.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Discounting remarks" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Saved as a draft: nothing is posted until you mark the advance received.</p>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="discounting-problem">
          {problem}
        </p>
      ) : null}
      <div className="m-sticky-actions flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save draft'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

export default InvoiceDiscountingPage;
