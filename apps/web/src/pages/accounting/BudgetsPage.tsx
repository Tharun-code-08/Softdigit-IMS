import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type FiscalYear, type GlAccount, useFiscalYears, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  type Budget,
  type BudgetAction,
  BUDGET_ACTION_LABEL,
  BUDGET_STATUS_LABEL,
  type BudgetDetail,
  type CostCenter,
  dimensionValueLabel,
  evenShares,
  MONTH_NAMES,
  type MonthlyDistribution,
  sharesTotal,
  useActivateBudget,
  useBudget,
  useBudgets,
  useCancelBudget,
  useCostCenters,
  useDeleteBudget,
  useDeleteDistribution,
  useMonthlyDistributions,
  useSaveBudget,
  useSaveDistribution,
} from '@/hooks/accounting/use-budgets';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { money } from './banking-format';
import { BudgetDimensionValueSelect } from './BudgetDimensionValueSelect';
import { selectClass } from './StatementTable';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const ACTIONS: BudgetAction[] = ['STOP', 'WARN', 'IGNORE'];

const today = () => localDateString();
/** The fiscal year containing today, else the latest. */
const currentYear = (years: FiscalYear[]) => years.find((y) => y.startDate.slice(0, 10) <= today() && today() <= y.endDate.slice(0, 10)) ?? years[0];
const centerLabel = (c: Pick<CostCenter, 'code' | 'name' | 'isGroup' | 'parentId'>) => `${c.code} ${c.name}${!c.parentId ? ' (whole company)' : c.isGroup ? ' (group)' : ''}`;

/**
 * Budgets (accounting roadmap 6.5): a cost center's budget for a fiscal year, per expense account, spread over the
 * months evenly or by a monthly distribution, optionally for one dimension value such as a project (roadmap 2, 10.1c).
 * Active budgets are checked when journals and supplier bills post: over a budget set to stop the posting is refused,
 * set to warn it goes through with a warning.
 */
export function BudgetsPage() {
  const user = useAuthStore((s) => s.user);
  const canConfigure = hasPermission(user, 'accounting:close');
  const canReport = hasPermission(user, 'accounting:report');
  const { data: years = [] } = useFiscalYears();
  const [yearId, setYearId] = useState<string | null>(null);
  const year = years.find((y) => y.id === yearId) ?? currentYear(years);
  const { data: budgets = [], isLoading, isError, error, refetch } = useBudgets(year?.id);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [showing, setShowing] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader title="Budgets" description="Expense budgets per cost center and year, checked when journals and supplier bills post">
        <div className="flex flex-wrap gap-2">
          {canReport ? (
            <Button variant="outline" asChild>
              <Link to="/accounting/reports/budget-variance">Budget variance</Link>
            </Button>
          ) : null}
          {canConfigure ? <Button onClick={() => setEditing('new')}>New budget</Button> : null}
        </div>
      </PageHeader>

      {editing ? <BudgetEditorLoader id={editing === 'new' ? null : editing} years={years} defaultYearId={year?.id ?? ''} onDone={() => setEditing(null)} /> : null}

      <section className={section} aria-labelledby="budgets-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="budgets-heading" className="font-semibold">
              Budgets for {year?.label ?? '…'}
            </h2>
            <p className="text-xs text-muted-foreground">
              A draft is checked against nothing. An active budget is checked when journals and supplier bills post; cost of sales, stock counts and other postings the system makes are never refused, but count as spent.
            </p>
          </div>
          <label className="space-y-1 text-sm">
            <span className={caption}>Fiscal year</span>
            <select aria-label="Fiscal year" className={cn(selectClass, 'w-36')} value={year?.id ?? ''} onChange={(e) => setYearId(e.target.value)}>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {isError ? (
          <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the budgets. Set up the books first.')} onRetry={() => void refetch()} />
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : budgets.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm" data-testid="budgets-table">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Cost center</th>
                  <th className={cn(th, 'text-right')}>Accounts</th>
                  <th className={cn(th, 'text-right')}>For the year</th>
                  <th className={th}>Spread</th>
                  <th className={th}>Over the year</th>
                  <th className={th}>Over the month</th>
                  <th className={th}>Status</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {budgets.map((b) => (
                  <BudgetRow key={b.id} budget={b} canConfigure={canConfigure} showing={showing === b.id} onShow={() => setShowing(showing === b.id ? null : b.id)} onEdit={() => setEditing(b.id)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No budgets for {year?.label ?? 'this year'} yet.</p>
        )}
        {showing ? <BudgetMonths id={showing} /> : null}
      </section>

      <DistributionsSection canConfigure={canConfigure} />
    </div>
  );
}

function BudgetRow({ budget: b, canConfigure, showing, onShow, onEdit }: { budget: Budget; canConfigure: boolean; showing: boolean; onShow: () => void; onEdit: () => void }) {
  const activate = useActivateBudget();
  const cancel = useCancelBudget();
  const remove = useDeleteBudget();
  const { confirm, confirmDialog } = useConfirm();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const done = (message: string) => () => toast.success(message);
  const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
  const live = b.status !== 'CANCELLED';
  const onDelete = async () => {
    if (!(await confirm({ title: `Delete the draft budget for ${b.costCenter.name}?`, confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(b.id, { onSuccess: done('Draft deleted'), onError: failed('Could not delete the draft') });
  };

  return (
    <tr className={cn('border-b border-border/60 align-top last:border-0', !live && 'text-muted-foreground')}>
      <td className={cn(td, 'font-medium')}>
        {b.costCenter.code} {b.costCenter.name}
        {b.dimensionValue ? <p className="text-xs font-normal text-muted-foreground">Only {dimensionValueLabel(b.dimensionValue)}</p> : null}
        {b.remarks ? <p className="text-xs font-normal text-muted-foreground">{b.remarks}</p> : null}
        {b.cancelReason ? <p className="text-xs font-normal">Cancelled: {b.cancelReason}</p> : null}
      </td>
      <td className={cn(td, 'text-right tabular-nums')}>{b.accountCount}</td>
      <td className={cn(td, 'text-right tabular-nums')}>{money(b.total)}</td>
      <td className={td}>{b.monthlyDistribution?.name ?? 'Evenly'}</td>
      <td className={td}>{BUDGET_ACTION_LABEL[b.annualAction]}</td>
      <td className={td}>{BUDGET_ACTION_LABEL[b.monthlyAction]}</td>
      <td className={td}>{BUDGET_STATUS_LABEL[b.status]}</td>
      <td className={cn(td, 'text-right')}>
        <div className="flex flex-wrap justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={onShow}>
            {showing ? 'Hide months' : 'Months'}
          </Button>
          {canConfigure && live ? (
            <Button aria-label={`${b.status === 'ACTIVE' ? 'Revise' : 'Edit'} budget for ${b.costCenter.name}`} size="sm" variant="ghost" onClick={onEdit}>
              {b.status === 'ACTIVE' ? 'Revise' : 'Edit'}
            </Button>
          ) : null}
          {canConfigure && b.status === 'DRAFT' ? (
            <>
              <Button aria-label={`Activate budget for ${b.costCenter.name}`} size="sm" disabled={activate.isPending} onClick={() => activate.mutate(b.id, { onSuccess: done('Budget active: postings are checked against it'), onError: failed('Could not activate the budget') })}>
                Activate
              </Button>
              <Button aria-label={`Delete budget for ${b.costCenter.name}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onDelete()}>
                Delete
              </Button>
            </>
          ) : null}
          {canConfigure && b.status === 'ACTIVE' && !cancelling ? (
            <Button aria-label={`Cancel budget for ${b.costCenter.name}`} size="sm" variant="ghost" onClick={() => setCancelling(true)}>
              Cancel
            </Button>
          ) : null}
        </div>
        {cancelling ? (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <Input aria-label="Why cancel" className="w-56" placeholder="Why it is cancelled" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <Button
              size="sm"
              variant="destructive"
              disabled={!reason.trim() || cancel.isPending}
              onClick={() =>
                cancel.mutate(
                  { id: b.id, reason: reason.trim() },
                  {
                    onSuccess: () => {
                      toast.success('Budget cancelled: nothing is checked against it now');
                      setCancelling(false);
                    },
                    onError: failed('Could not cancel the budget'),
                  },
                )
              }
            >
              Cancel budget
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        ) : null}
        {confirmDialog}
      </td>
    </tr>
  );
}

/** Each account's budget month by month. */
function BudgetMonths({ id }: { id: string }) {
  const { data, isLoading, isError, error, refetch } = useBudget(id);
  if (isError) return <QueryErrorLine error={error} what="months" onRetry={() => void refetch()} />;
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading the months…</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-border/60 p-3">
      <p className="mb-2 text-sm font-medium">
        {data.costCenter.code} {data.costCenter.name}
        {data.dimensionValue ? `, only ${dimensionValueLabel(data.dimensionValue)}` : ''}, {data.fiscalYear.label}: spread {data.monthlyDistribution ? `by ${data.monthlyDistribution.name}` : 'evenly'}
      </p>
      <table className="w-full min-w-[64rem] text-xs" data-testid="budget-months">
        <thead className="border-b border-border text-left text-muted-foreground">
          <tr>
            <th className={th}>Account</th>
            {data.months.map((m) => (
              <th key={m.start} className={cn(th, 'text-right')}>
                {m.label}
              </th>
            ))}
            <th className={cn(th, 'text-right')}>Year</th>
          </tr>
        </thead>
        <tbody>
          {data.accounts.map((line) => (
            <tr key={line.accountId} className="border-b border-border/60 last:border-0">
              <td className={cn(td, 'whitespace-nowrap')}>
                {line.account.code} {line.account.name}
              </td>
              {line.monthly.map((m, i) => (
                <td key={i} className={cn(td, 'text-right tabular-nums')}>
                  {money(m)}
                </td>
              ))}
              <td className={cn(td, 'text-right font-medium tabular-nums')}>{money(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Loads the budget being changed (its lines) before showing the editor. */
function BudgetEditorLoader({ id, years, defaultYearId, onDone }: { id: string | null; years: FiscalYear[]; defaultYearId: string; onDone: () => void }) {
  const { data, isLoading, isError, error, refetch } = useBudget(id);
  if (id && isError) return <QueryErrorLine error={error} what="budget" onRetry={() => void refetch()} />;
  if (id && (isLoading || !data)) return <p className="text-sm text-muted-foreground">Loading the budget…</p>;
  return <BudgetEditor key={id ?? 'new'} budget={id ? (data ?? null) : null} years={years} defaultYearId={defaultYearId} onDone={onDone} />;
}

type Line = { accountId: string; amount: string };

function BudgetEditor({ budget, years, defaultYearId, onDone }: { budget: BudgetDetail | null; years: FiscalYear[]; defaultYearId: string; onDone: () => void }) {
  const { data: centers = [] } = useCostCenters();
  const { data: distributions = [] } = useMonthlyDistributions();
  const { data: chart = [] } = useGlAccounts();
  const expenseAccounts = useMemo(() => chart.filter((a: GlAccount) => a.rootType === 'EXPENSE' && !a.isGroup && a.isActive).sort((a, b) => a.code.localeCompare(b.code)), [chart]);
  const save = useSaveBudget();
  const active = budget?.status === 'ACTIVE';

  const [fiscalYearId, setFiscalYearId] = useState(budget?.fiscalYear.id ?? defaultYearId);
  const [costCenterId, setCostCenterId] = useState(budget?.costCenter.id ?? '');
  const [dimensionValueId, setDimensionValueId] = useState(budget?.dimensionValue?.id ?? '');
  const [distributionId, setDistributionId] = useState(budget?.monthlyDistribution?.id ?? '');
  const [annualAction, setAnnualAction] = useState<BudgetAction>(budget?.annualAction ?? 'STOP');
  const [monthlyAction, setMonthlyAction] = useState<BudgetAction>(budget?.monthlyAction ?? 'WARN');
  const [remarks, setRemarks] = useState(budget?.remarks ?? '');
  const [lines, setLines] = useState<Line[]>(budget?.accounts.map((l) => ({ accountId: l.accountId, amount: String(Number(l.amount)) })) ?? [{ accountId: '', amount: '' }]);
  const set = (index: number, patch: Partial<Line>) => setLines((cur) => cur.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const chosen = lines.map((l) => l.accountId).filter(Boolean);
  const repeated = chosen.some((id, i) => chosen.indexOf(id) !== i);
  const total = lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const valid = Boolean(fiscalYearId && costCenterId) && lines.length > 0 && lines.every((l) => l.accountId && l.amount !== '' && Number(l.amount) >= 0) && !repeated;

  const onSave = () =>
    save.mutate(
      {
        id: budget?.id,
        input: {
          fiscalYearId,
          costCenterId,
          dimensionValueId: dimensionValueId || null,
          monthlyDistributionId: distributionId || null,
          annualAction,
          monthlyAction,
          remarks: remarks.trim() || undefined,
          accounts: lines.map((l) => ({ accountId: l.accountId, amount: Number(l.amount) })),
        },
      },
      {
        onSuccess: () => {
          toast.success(budget ? (active ? 'Budget revised: postings are checked against the new amounts' : 'Budget saved') : 'Draft budget added: activate it to start checking');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the budget')),
      },
    );

  return (
    <section className={section} aria-label={budget ? `Change the budget of ${budget.costCenter.name}` : 'New budget'} data-testid="budget-editor">
      <h2 className="font-semibold">{budget ? (active ? 'Revise budget' : 'Edit draft budget') : 'New budget'}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Fiscal year</span>
          <select aria-label="Budget fiscal year" className={cn(selectClass, 'w-36')} value={fiscalYearId} disabled={active} onChange={(e) => setFiscalYearId(e.target.value)}>
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Cost center</span>
          <select aria-label="Budget cost center" className={cn(selectClass, 'w-full sm:w-72')} value={costCenterId} disabled={active} onChange={(e) => setCostCenterId(e.target.value)}>
            <option value="">Choose…</option>
            {centers.map((c) => (
              <option key={c.id} value={c.id}>
                {centerLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <BudgetDimensionValueSelect
          label="Only lines with"
          emptyLabel="Any value (whole cost center)"
          value={dimensionValueId}
          disabled={active}
          onChange={setDimensionValueId}
        />
        <label className="space-y-1 text-sm">
          <span className={caption}>Spread over the months</span>
          <select aria-label="Monthly distribution" className={cn(selectClass, 'w-52')} value={distributionId} onChange={(e) => setDistributionId(e.target.value)}>
            <option value="">Evenly</option>
            {distributions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Over the budget for the year</span>
          <select aria-label="Over the year" className={cn(selectClass, 'w-48')} value={annualAction} onChange={(e) => setAnnualAction(e.target.value as BudgetAction)}>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {BUDGET_ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Over the budget to the month end</span>
          <select aria-label="Over the month" className={cn(selectClass, 'w-48')} value={monthlyAction} onChange={(e) => setMonthlyAction(e.target.value as BudgetAction)}>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {BUDGET_ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Budget remarks" className="w-64" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        A group cost center covers the ones under it, and the top one the whole company. Lines without a cost center count under their shop’s. A
        budget for one value, such as a project, counts only the lines that carry it; the cost center can have its own budget for all its lines too.
      </p>
      <div className="space-y-2">
        {lines.map((line, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2" data-testid={`budget-line-${i}`}>
            <label className="space-y-1 text-sm">
              <span className={caption}>Expense account</span>
              <select aria-label={`Line ${i + 1} account`} className={cn(selectClass, 'w-full sm:w-72')} value={line.accountId} onChange={(e) => set(i, { accountId: e.target.value })}>
                <option value="">Choose…</option>
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>For the year</span>
              <Input aria-label={`Line ${i + 1} amount`} inputMode="decimal" className="w-36" value={line.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })} />
            </label>
            {lines.length > 1 ? (
              <Button aria-label={`Remove line ${i + 1}`} size="sm" variant="ghost" onClick={() => setLines((cur) => cur.filter((_, j) => j !== i))}>
                Remove
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={() => setLines((cur) => [...cur, { accountId: '', amount: '' }])}>
          Add account
        </Button>
        <span className="text-sm text-muted-foreground" data-testid="budget-total">
          Total for the year: {money(total)}
        </span>
        {repeated ? <span className="text-sm text-destructive">An account is chosen twice; one line per account.</span> : null}
      </div>
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={!valid || save.isPending}>
          {save.isPending ? 'Saving…' : budget ? 'Save budget' : 'Add draft'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

/** Monthly distributions: named shares per calendar month that a budget can be spread by. */
function DistributionsSection({ canConfigure }: { canConfigure: boolean }) {
  const { data: distributions = [] } = useMonthlyDistributions();
  const remove = useDeleteDistribution();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<MonthlyDistribution | 'new' | null>(null);
  const onDelete = async (d: MonthlyDistribution) => {
    if (!(await confirm({ title: `Delete the distribution ${d.name}?`, confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(d.id, { onSuccess: () => toast.success('Distribution deleted'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not delete the distribution')) });
  };

  return (
    <section className={section} aria-labelledby="distributions-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="distributions-heading" className="font-semibold">
            Monthly distributions
          </h2>
          <p className="text-xs text-muted-foreground">For spending that is not even across the year (a festive season, an annual fee): each month’s share of the year, adding up to 100%.</p>
        </div>
        {canConfigure ? (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            New distribution
          </Button>
        ) : null}
      </div>
      {editing ? <DistributionEditor distribution={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
      {distributions.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-xs" data-testid="distributions-table">
            <thead className="border-b border-border text-left text-muted-foreground">
              <tr>
                <th className={th}>Name</th>
                {MONTH_NAMES.map((m) => (
                  <th key={m} className={cn(th, 'text-right')}>
                    {m}
                  </th>
                ))}
                <th className={th}>Used by</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {distributions.map((d) => (
                <tr key={d.id} className="border-b border-border/60 last:border-0">
                  <td className={cn(td, 'font-medium')}>{d.name}</td>
                  {MONTH_NAMES.map((_, i) => (
                    <td key={i} className={cn(td, 'text-right tabular-nums')}>
                      {Number(d.months.find((m) => m.month === i + 1)?.percent ?? 0).toFixed(2)}%
                    </td>
                  ))}
                  <td className={td}>{d.budgets ? `${d.budgets} budget${d.budgets === 1 ? '' : 's'}` : '—'}</td>
                  <td className={cn(td, 'text-right whitespace-nowrap')}>
                    {canConfigure ? (
                      <>
                        <Button aria-label={`Edit ${d.name}`} size="sm" variant="ghost" onClick={() => setEditing(d)}>
                          Edit
                        </Button>
                        {!d.budgets ? (
                          <Button aria-label={`Delete ${d.name}`}
                            size="sm"
                            variant="ghost"
                            disabled={remove.isPending}
                            onClick={() => void onDelete(d)}
                          >
                            Delete
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">None yet: budgets are spread evenly.</p>
      )}
    </section>
  );
}

function DistributionEditor({ distribution, onDone }: { distribution: MonthlyDistribution | null; onDone: () => void }) {
  const save = useSaveDistribution();
  const [name, setName] = useState(distribution?.name ?? '');
  const [shares, setShares] = useState<string[]>(
    distribution ? MONTH_NAMES.map((_, i) => String(Number(distribution.months.find((m) => m.month === i + 1)?.percent ?? 0))) : evenShares(),
  );
  const total = sharesTotal(shares);
  const valid = name.trim().length > 0 && total === 100 && shares.every((s) => s !== '' && Number(s) >= 0 && Number(s) <= 100);

  const onSave = () =>
    save.mutate(
      { id: distribution?.id, input: { name: name.trim(), months: shares.map((s, i) => ({ month: i + 1, percent: Number(s) })) } },
      {
        onSuccess: () => {
          toast.success(distribution ? 'Distribution saved' : 'Distribution added');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the distribution')),
      },
    );

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" data-testid="distribution-editor">
      <label className="space-y-1 text-sm">
        <span className={caption}>Name</span>
        <Input aria-label="Distribution name" className="w-64" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-12">
        {MONTH_NAMES.map((m, i) => (
          <label key={m} className="space-y-1 text-sm">
            <span className={caption}>{m} %</span>
            <Input
              aria-label={`${m} share`}
              inputMode="decimal"
              value={shares[i]}
              onChange={(e) => {
                const value = e.target.value.replace(/[^0-9.]/g, '');
                setShares((cur) => cur.map((s, j) => (j === i ? value : s)));
              }}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={() => setShares(evenShares())}>
          Spread evenly
        </Button>
        <span className={cn('text-sm', total === 100 ? 'text-muted-foreground' : 'text-destructive')} data-testid="distribution-total">
          Shares add up to {total}%{total === 100 ? '' : ' — they must add up to 100%'}
        </span>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={!valid || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save distribution'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

export default BudgetsPage;
