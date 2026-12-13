import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  nextChildCode,
  useActivateBooks,
  useBooksReadiness,
  useCreateGlAccount,
  useGlAccounts,
  useUpdateBooksSettings,
  type OpeningGap,
  type ReadinessCheck,
} from '@/hooks/accounting/use-accounting-status';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format-money';
import { formatDate } from './format-date';

const FIX_LINKS: Record<string, { to: string; label: string }> = {
  default_accounts: { to: '/accounting/chart', label: 'Open the chart of accounts' },
  current_period: { to: '/accounting/fiscal-years', label: 'Open fiscal years' },
  next_fiscal_year: { to: '/accounting/fiscal-years', label: 'Open fiscal years' },
  temporary_opening_cleared: { to: '/accounting/opening-balances', label: 'Open opening balances' },
  opening_balances: { to: '/accounting/opening-balances', label: 'Open opening balances' },
  stock_valued: { to: '/accounting/opening-balances', label: 'Confirm unit costs' },
  pending_journals: { to: '/approvals', label: 'Open approvals' },
};

const GAP_LABELS: Record<OpeningGap['key'], { title: string; source: string }> = {
  STOCK: { title: 'Stock', source: 'in Inventory' },
  RECEIVABLES: { title: 'Owed by customers', source: 'on open invoices' },
  PAYABLES: { title: 'Owed to suppliers', source: 'on open bills' },
  RECEIVED_NOT_BILLED: { title: 'Received, not billed', source: 'on goods receipts' },
  CASH_AND_BANK: { title: 'Cash and bank', source: '' },
};

function GapList({ gaps }: { gaps: OpeningGap[] }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm" aria-label="Balances missing from the books">
      {gaps.map((gap) => (
        <li key={gap.key}>
          <span className="font-medium">{GAP_LABELS[gap.key].title}:</span>{' '}
          {gap.expected === null
            ? 'no opening balance entered'
            : `${formatMoney(Number(gap.expected))} ${GAP_LABELS[gap.key].source}, ${formatMoney(Number(gap.inBooks))} in the books`}
        </li>
      ))}
    </ul>
  );
}

function PanFix() {
  const [pan, setPan] = useState('');
  const update = useUpdateBooksSettings();
  const valid = /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/.test(pan.trim());
  return (
    <form
      className="mt-2 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        // Awaited, not mutate's own callbacks: saving takes this form off the page, and those would never run.
        update.mutateAsync({ pan: pan.trim().toUpperCase() }).then(
          () => toast.success('PAN saved'),
          (error) => toast.error(getApiErrorMessage(error, 'Could not save the PAN')),
        );
      }}
    >
      <Input aria-label="Company PAN" className="w-40 uppercase" maxLength={10} placeholder="AAACW1234K" value={pan} onChange={(e) => setPan(e.target.value)} />
      <Button type="submit" disabled={!valid || update.isPending}>
        Save PAN
      </Button>
    </form>
  );
}

function BankFix() {
  const [name, setName] = useState('');
  const { data: accounts } = useGlAccounts();
  const create = useCreateGlAccount();
  const group = accounts?.find((a) => a.templateKey === 'bank_accounts');
  if (!accounts) return null;
  if (!group) return <p className="mt-1 text-xs text-muted-foreground">The Bank Accounts group is missing from the chart.</p>;
  return (
    <form
      className="mt-2 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutateAsync({ parentId: group.id, code: nextChildCode(accounts, group), name: name.trim(), accountType: 'BANK' }).then(
          (account) => {
            toast.success(`${account.name} added`);
            setName('');
          },
          (error) => toast.error(getApiErrorMessage(error, 'Could not add the bank account')),
        );
      }}
    >
      <Input aria-label="Bank account name" className="w-full sm:w-64" maxLength={120} placeholder="e.g. HDFC Current Account" value={name} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" disabled={!name.trim() || create.isPending}>
        Add bank account
      </Button>
    </form>
  );
}

function ThresholdFix() {
  const [amount, setAmount] = useState('');
  const update = useUpdateBooksSettings();
  const value = Number(amount);
  return (
    <form
      className="mt-2 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutateAsync({ journalApprovalThreshold: value }).then(
          () => toast.success('Approval threshold saved'),
          (error) => toast.error(getApiErrorMessage(error, 'Could not save the threshold')),
        );
      }}
    >
      <Input aria-label="Approval threshold" inputMode="decimal" className="w-40" placeholder="100000" value={amount} onChange={onAmount(setAmount)} />
      <Button type="submit" variant="outline" disabled={!(value > 0) || update.isPending}>
        Save threshold
      </Button>
    </form>
  );
}

function CheckRow({ check, canAdminister }: { check: ReadinessCheck; canAdminister: boolean }) {
  let fix: ReactNode = null;
  if (!check.ok && canAdminister) {
    if (check.key === 'pan') fix = <PanFix />;
    else if (check.key === 'bank_account') fix = <BankFix />;
    else if (check.key === 'approval_threshold') fix = <ThresholdFix />;
  }
  const link = !check.ok ? FIX_LINKS[check.key] : undefined;
  return (
    <li className="flex gap-3 border-b border-border/60 px-4 py-3 last:border-0" data-testid={`readiness-${check.key}`}>
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold',
          check.ok
            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
            : check.severity === 'BLOCKER'
              ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
              : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
        )}
      >
        {check.ok ? '✓' : check.severity === 'BLOCKER' ? '✕' : '!'}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {check.title}
          <span className="sr-only">{check.ok ? ' — done' : check.severity === 'BLOCKER' ? ' — must be fixed' : ' — advice'}</span>
        </p>
        <p className="text-sm text-muted-foreground">{check.detail}</p>
        {!check.ok && check.gaps?.length ? <GapList gaps={check.gaps} /> : null}
        {fix}
        {link ? (
          <Link to={link.to} className="mt-1 inline-flex min-h-6 items-center text-xs text-primary hover:underline">
            {link.label}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

/** The readiness checklist while the books are being set up, and the button that activates them. */
export function BooksReadiness({ canAdminister }: { canAdminister: boolean }) {
  const { data: readiness, isLoading, isError, error, refetch } = useBooksReadiness();
  const activate = useActivateBooks();
  const { confirm, confirmDialog } = useConfirm();

  if (isError) {
    return (
      <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the readiness checklist.')} onRetry={() => void refetch()} />
    );
  }
  if (isLoading || !readiness) return <div className="h-48 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading readiness checklist" />;

  const blockers = readiness.checks.filter((c) => c.severity === 'BLOCKER');
  const warnings = readiness.checks.filter((c) => c.severity === 'WARNING');
  const openBlockers = blockers.filter((c) => !c.ok).length;
  const openWarnings = warnings.filter((c) => !c.ok).length;

  const onActivate = async () => {
    // Opening balances cannot be added with their real date once the books are active, so that advice is spelled out.
    const opening = warnings.find((c) => c.key === 'opening_balances' && !c.ok);
    const otherWarnings = openWarnings - (opening ? 1 : 0);
    const ok = await confirm({
      title: 'Activate the books?',
      description: (
        <>
          <p>
            They start today: nothing can be posted with an earlier date afterwards, default accounts cannot be switched off, and the accounting module stays on. This cannot be
            undone.
          </p>
          {opening ? (
            <div className="mt-2 text-foreground">
              <p className="font-medium">{opening.gaps?.length ? 'Not in the books yet:' : 'No opening balances have been posted.'}</p>
              {opening.gaps?.length ? <GapList gaps={opening.gaps} /> : null}
            </div>
          ) : null}
          {otherWarnings ? (
            <p className="mt-2">
              {otherWarnings} {opening ? 'other ' : ''}piece{otherWarnings === 1 ? '' : 's'} of advice still open.
            </p>
          ) : null}
        </>
      ),
      acknowledge: opening ? 'I accept that the books will start without these balances' : undefined,
      confirmLabel: 'Activate',
      variant: 'destructive',
    });
    if (!ok) return;
    activate.mutateAsync().then(
      (result) => toast.success(`Books active from ${formatDate(result.booksStartDate)}`),
      (error) => toast.error(getApiErrorMessage(error, 'Could not activate the books')),
    );
  };

  return (
    <section className="rounded-xl border border-border bg-card" aria-labelledby="readiness-heading">
      {confirmDialog}
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 id="readiness-heading" className="font-semibold">
            Before the books go live
          </h2>
          <p className="text-sm text-muted-foreground" data-testid="readiness-summary">
            {openBlockers ? `${openBlockers} of ${blockers.length} required ${openBlockers === 1 ? 'item needs' : 'items need'} fixing` : 'Everything required is in place'}
            {openWarnings ? `; ${openWarnings} piece${openWarnings === 1 ? '' : 's'} of advice` : ''}.
          </p>
        </div>
        {canAdminister ? (
          <Button onClick={() => void onActivate()} disabled={!readiness.canActivate || activate.isPending}>
            {activate.isPending ? 'Activating…' : 'Activate books'}
          </Button>
        ) : null}
      </header>
      <h3 className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Required</h3>
      <ul>
        {blockers.map((check) => (
          <CheckRow key={check.key} check={check} canAdminister={canAdminister} />
        ))}
      </ul>
      <h3 className="border-t border-border px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Advice</h3>
      <ul>
        {warnings.map((check) => (
          <CheckRow key={check.key} check={check} canAdminister={canAdminister} />
        ))}
      </ul>
    </section>
  );
}

export default BooksReadiness;
