import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus } from '@/hooks/accounting/use-accounting-status';
import {
  type BillingPlan,
  type CustomerSubscription,
  describeBilling,
  per,
  SUBSCRIPTION_STATUS_LABEL,
  useBillingPlans,
  useBillPeriodAgain,
  useBillSubscriptions,
  useCustomerSubscription,
  useCustomerSubscriptions,
  useDeleteBillingPlan,
  useDeleteCustomerSubscription,
  useSaveBillingPlan,
  useSaveCustomerSubscription,
  useSubscriptionAction,
} from '@/hooks/accounting/use-customer-subscriptions';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { usePaymentTerms } from '@/hooks/accounting/use-payment-terms';
import { FREQUENCY_LABEL, type RecurringFrequency } from '@/hooks/accounting/use-recurring-journals';
import { type Customer, useCustomers } from '@/hooks/use-customers';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { rowOpenProps } from '@/lib/row-open';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';
import { StatusPill } from './StatusPill';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const FREQUENCIES = Object.keys(FREQUENCY_LABEL) as RecurringFrequency[];
const PERIOD_CLASS = { INVOICED: 'text-emerald-700 dark:text-emerald-300', FAILED: 'text-destructive' } as const;

/** "16 Nov 2026 to 15 Dec 2026", or the one day of a daily period. */
const span = (start: string, end: string) => (start === end ? day(start) : `${day(start)} to ${day(end)}`);
const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

/**
 * Customer subscriptions (accounting roadmap 7.2): the plans customers pay for every period, and their subscriptions.
 * Each period goes on one sales invoice, made by the nightly job (or "Bill what is due") when the period starts, or
 * once it has ended for those billed in arrears.
 */
export function CustomerSubscriptionsPage() {
  const user = useAuthStore((s) => s.user);
  const canPost = hasPermission(user, 'accounting:post');
  const canPlans = hasPermission(user, 'accounting:close');
  const { data: rows = [], isLoading, isError } = useCustomerSubscriptions();
  const { data: plans = [] } = useBillingPlans();
  const bill = useBillSubscriptions();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [showing, setShowing] = useState<string | null>(null);

  const onBill = () =>
    bill.mutate(undefined, {
      onSuccess: (summary) => (summary.failed.length ? toast.error(describeBilling(summary)) : toast.success(describeBilling(summary))),
      onError: failed('Could not bill what is due'),
    });

  return (
    <div className="space-y-6">
      <PageHeader title="Customer subscriptions" description="Plans your customers pay for every period, invoiced as each period comes">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/invoices">Invoices</Link>
          </Button>
          {canPost ? (
            <>
              <Button variant="outline" onClick={onBill} disabled={bill.isPending}>
                {bill.isPending ? 'Billing…' : 'Bill what is due'}
              </Button>
              <Button onClick={() => setEditing('new')} disabled={!plans.some((p) => p.isActive)}>
                New subscription
              </Button>
            </>
          ) : null}
        </div>
      </PageHeader>

      {editing ? <SubscriptionEditorLoader id={editing === 'new' ? null : editing} plans={plans} onDone={() => setEditing(null)} /> : null}

      <section className={section} aria-labelledby="subscriptions-heading">
        <div>
          <h2 id="subscriptions-heading" className="font-semibold">
            Subscriptions
          </h2>
          <p className="text-xs text-muted-foreground">
            Each period goes on one sales invoice, made every night: on the day the period starts, or the day after it ends for those billed in arrears. The invoice is dated the day it is made. A period that cannot be invoiced is recorded
            with the reason and can be billed again.
          </p>
        </div>
        {isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load the subscriptions.
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem] text-sm" data-testid="subscriptions-table">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Subscription</th>
                  <th data-mobile-cell="wide" className={th}>Plans</th>
                  <th className={cn(th, 'text-right')}>Each period, before GST</th>
                  <th className={th}>Next invoice</th>
                  <th className={th}>Last period</th>
                  <th className={th}>Status</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <SubscriptionRow key={r.id} row={r} canPost={canPost} showing={showing === r.id} onShow={() => setShowing(showing === r.id ? null : r.id)} onEdit={() => setEditing(r.id)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{plans.length ? 'No subscriptions yet.' : 'No subscriptions yet. Add a plan below first.'}</p>
        )}
        {showing ? <PeriodHistory id={showing} canPost={canPost} /> : null}
      </section>

      <PlansSection plans={plans} canPlans={canPlans} />
    </div>
  );
}

function SubscriptionRow({ row: r, canPost, showing, onShow, onEdit }: { row: CustomerSubscription; canPost: boolean; showing: boolean; onShow: () => void; onEdit: () => void }) {
  const act = useSubscriptionAction();
  const remove = useDeleteCustomerSubscription();
  const { confirm, confirmDialog } = useConfirm();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const live = r.status === 'ACTIVE' || r.status === 'PAUSED';
  const doAction = (action: 'pause' | 'resume', message: string) => act.mutate({ id: r.id, action }, { onSuccess: () => toast.success(message), onError: failed(`Could not ${action} it`) });
  const onCancel = () =>
    act.mutate(
      { id: r.id, action: 'cancel', reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          toast.success(`${r.subscriptionNumber} cancelled`);
          setCancelling(false);
        },
        onError: failed('Could not cancel it'),
      },
    );
  return (
    <tr className={cn('border-b border-border/60 align-top last:border-0', !live && 'text-muted-foreground')} {...rowOpenProps(onShow)}>
      <td className={cn(td, 'font-medium')}>
        {r.subscriptionNumber}
        <p className="text-xs font-normal text-muted-foreground">
          {r.customer.name} · {r.shop.name}
        </p>
      </td>
      <td className={td}>
        {r.items.map((item) => (
          <p key={item.lineNo}>
            {Number(item.quantity) === 1 ? '' : `${Number(item.quantity)} × `}
            {item.description ?? item.planName}
          </p>
        ))}
        <p className="text-xs text-muted-foreground">
          {FREQUENCY_LABEL[r.frequency]}, {r.billInAdvance ? 'in advance' : 'in arrears'}, from {day(r.startDate)}
          {r.endDate ? ` to ${day(r.endDate)}` : ''}
        </p>
      </td>
      <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.amount)}</td>
      <td className={td}>
        {r.nextPeriod ? (
          <>
            {day(r.nextPeriod.invoiceOn)}
            <p className="text-xs text-muted-foreground">for {span(r.nextPeriod.start, r.nextPeriod.end)}</p>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className={cn(td, 'text-xs')}>
        {r.lastPeriod ? (
          <>
            <span className={PERIOD_CLASS[r.lastPeriod.status]}>{r.lastPeriod.status === 'FAILED' ? 'Failed' : (r.lastPeriod.invoice?.invoiceNumber ?? 'Invoiced')}</span>
            <p className="text-muted-foreground">{r.lastPeriod.note ?? span(r.lastPeriod.periodStart, r.lastPeriod.periodEnd)}</p>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className={td}>
        {SUBSCRIPTION_STATUS_LABEL[r.status]}
        {r.cancelReason ? <p className="text-xs text-muted-foreground">{r.cancelReason}</p> : null}
      </td>
      <td className={cn(td, 'text-right')}>
        <div className="flex flex-wrap justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={onShow}>
            {showing ? 'Hide history' : 'History'}
          </Button>
          {canPost ? (
            <>
              {r.status !== 'CANCELLED' ? (
                <Button aria-label={`Edit ${r.subscriptionNumber}`} size="sm" variant="ghost" onClick={onEdit}>
                  Edit
                </Button>
              ) : null}
              {r.status === 'ACTIVE' ? (
                <Button aria-label={`Pause ${r.subscriptionNumber}`} size="sm" variant="ghost" disabled={act.isPending} onClick={() => doAction('pause', `${r.subscriptionNumber} paused`)}>
                  Pause
                </Button>
              ) : null}
              {r.status === 'PAUSED' ? (
                <Button aria-label={`Resume ${r.subscriptionNumber}`} size="sm" variant="ghost" disabled={act.isPending} onClick={() => doAction('resume', `${r.subscriptionNumber} resumed from the next period to start`)}>
                  Resume
                </Button>
              ) : null}
              {live && !cancelling ? (
                <Button aria-label={`Cancel ${r.subscriptionNumber}`} size="sm" variant="ghost" onClick={() => setCancelling(true)}>
                  Cancel
                </Button>
              ) : null}
              {!r.lastPeriod ? (
                <Button aria-label={`Delete ${r.subscriptionNumber}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={async () => {
                    if (await confirm({ title: `Delete ${r.subscriptionNumber}?`, description: 'Nothing has been billed from it yet.', confirmLabel: 'Delete', variant: 'destructive' }))
                      void remove.mutateAsync(r.id).then(() => toast.success(`${r.subscriptionNumber} deleted`), failed('Could not delete it'));
                  }}
                >
                  Delete
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {cancelling ? (
          <div className="mt-2 flex flex-wrap justify-end gap-1" data-testid="cancel-form">
            <Input aria-label="Why it is cancelled" className="h-8 w-48 text-xs" placeholder="Why (optional)" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button size="sm" variant="destructive" disabled={act.isPending} onClick={onCancel}>
              Cancel it for good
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

/** The periods a subscription has been through: the invoice of each, or why it failed (with a way to bill it again). */
function PeriodHistory({ id, canPost }: { id: string; canPost: boolean }) {
  const { data, isLoading } = useCustomerSubscription(id);
  const again = useBillPeriodAgain();
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading the history…</p>;
  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3" data-testid="subscription-history">
      <p className="text-sm font-medium">
        {data.subscriptionNumber}, {data.customer.name}: {data.nextPeriod ? `next invoiced on ${day(data.nextPeriod.invoiceOn)}` : 'nothing more to invoice'}
      </p>
      {data.periods.length ? (
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className={th}>Period</th>
              <th className={th}>What happened</th>
              <th className={th}>Invoice</th>
              <th className={cn(th, 'text-right')}>Amount, with GST</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {data.periods.map((p) => (
              <tr key={p.id} className="border-t border-border/60 align-top">
                <td className={cn(td, 'whitespace-nowrap')}>{span(p.periodStart, p.periodEnd)}</td>
                <td className={td}>
                  <StatusPill tone={p.status === 'FAILED' ? 'destructive' : p.invoice?.status === 'VOID' ? 'secondary' : 'success'}>{p.status === 'FAILED' ? 'Failed' : p.invoice?.status === 'VOID' ? 'Invoiced, then voided' : 'Invoiced'}</StatusPill>
                  {p.note ? <p className="text-muted-foreground">{p.note}</p> : null}
                </td>
                <td className={td}>{p.invoice ? p.invoice.invoiceNumber : '—'}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{p.amount ? formatAmount(p.amount) : '—'}</td>
                <td className={cn(td, 'text-right')}>
                  {canPost && p.canBillAgain && data.status !== 'CANCELLED' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={again.isPending}
                      onClick={() =>
                        again.mutate(p.id, {
                          onSuccess: (summary) => (summary.failed.length ? toast.error(describeBilling(summary)) : toast.success(describeBilling(summary))),
                          onError: failed('Could not bill it again'),
                        })
                      }
                    >
                      Bill again
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-xs text-muted-foreground">Nothing invoiced yet.</p>
      )}
    </div>
  );
}

function SubscriptionEditorLoader({ id, plans, onDone }: { id: string | null; plans: BillingPlan[]; onDone: () => void }) {
  const { data, isLoading } = useCustomerSubscription(id);
  const { data: customers } = useCustomers(undefined, { fetchAll: true });
  if ((id && (isLoading || !data)) || !customers) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <SubscriptionEditor key={id ?? 'new'} row={id ? (data ?? null) : null} billed={Boolean(data?.periods.length)} plans={plans} customers={customers} onDone={onDone} />;
}

type ItemDraft = { planId: string; description: string; quantity: string; unitPrice: string };
const blankItem = (): ItemDraft => ({ planId: '', description: '', quantity: '1', unitPrice: '' });

function SubscriptionEditor({ row, billed, plans, customers, onDone }: { row: CustomerSubscription | null; billed: boolean; plans: BillingPlan[]; customers: Customer[]; onDone: () => void }) {
  const save = useSaveCustomerSubscription();
  const { data: status } = useAccountingStatus();
  const { data: terms } = usePaymentTerms({ quiet: true });
  const planById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  const had = useMemo(() => new Set(row?.items.map((i) => i.planId) ?? []), [row]);
  const [customerId, setCustomerId] = useState(row?.customer.id ?? '');
  const [startDate, setStartDate] = useState(row?.startDate ?? localDateString());
  const [endDate, setEndDate] = useState(row?.endDate ?? '');
  const [billInAdvance, setBillInAdvance] = useState(row?.billInAdvance ?? true);
  const [spreadRevenue, setSpreadRevenue] = useState(row?.spreadRevenue ?? false);
  const [termsId, setTermsId] = useState(row?.paymentTermsTemplateId ?? '');
  const [remarks, setRemarks] = useState(row?.remarks ?? '');
  const [items, setItems] = useState<ItemDraft[]>(() =>
    row ? row.items.map((i) => ({ planId: i.planId, description: i.description ?? '', quantity: String(Number(i.quantity)), unitPrice: i.unitPrice ? String(Number(i.unitPrice)) : '' })) : [blankItem()],
  );

  const chosen = items.map((i) => planById.get(i.planId)).filter((p): p is BillingPlan => Boolean(p));
  const frequency = chosen[0]?.frequency ?? null;
  // A line is offered the plans of the other lines' period; a subscription already billed keeps its period.
  const offered = (index: number) => {
    const others = items.flatMap((item, i) => (i !== index && planById.get(item.planId) ? [planById.get(item.planId)!.frequency] : []));
    const fixed = billed && row ? row.frequency : (others[0] ?? null);
    return plans.filter((p) => p.id === items[index].planId || ((p.isActive || had.has(p.id)) && (!fixed || p.frequency === fixed)));
  };
  const lineAmount = (i: ItemDraft) => {
    const plan = planById.get(i.planId);
    return plan ? Number(i.quantity || 0) * (i.unitPrice === '' ? Number(plan.price) : Number(i.unitPrice)) : 0;
  };
  const total = items.reduce((sum, i) => sum + lineAmount(i), 0);
  const setItem = (index: number, patch: Partial<ItemDraft>) => setItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const booksActive = status?.books === 'ACTIVE';

  const problem = !customerId
    ? 'Choose the customer.'
    : !startDate
      ? 'Choose the first day.'
      : endDate && endDate < startDate
        ? 'The last day is before the first day.'
        : items.some((i) => !i.planId)
          ? 'Choose a plan on every line.'
          : chosen.some((p) => p.frequency !== frequency)
            ? 'The plans of one subscription are billed over the same period.'
            : items.some((i) => !(Number(i.quantity) > 0))
              ? 'Every line needs a quantity.'
              : items.some((i) => i.unitPrice !== '' && !(Number(i.unitPrice) >= 0))
                ? 'A price cannot be negative.'
                : null;

  const onSave = () =>
    save.mutate(
      {
        id: row?.id,
        input: {
          customerId,
          startDate,
          endDate: endDate || null,
          billInAdvance,
          spreadRevenue: spreadRevenue && booksActive,
          paymentTermsTemplateId: termsId || null,
          remarks: remarks.trim() || undefined,
          items: items.map((i) => ({ planId: i.planId, description: i.description.trim() || undefined, quantity: Number(i.quantity), unitPrice: i.unitPrice === '' ? null : Number(i.unitPrice) })),
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(saved.nextPeriod ? `${saved.subscriptionNumber} saved: next invoiced on ${day(saved.nextPeriod.invoiceOn)}` : `${saved.subscriptionNumber} saved`);
          onDone();
        },
        onError: failed('Could not save the subscription'),
      },
    );

  const title = row ? `Edit ${row.subscriptionNumber}` : 'New subscription';
  return (
    <section className={section} aria-label={title} data-testid="subscription-editor">
      <h2 className="font-semibold">{title}</h2>
      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Customer</span>
          <ChoiceSelect
            aria-label="Customer"
            search="customers"
            emptyLabel="Choose…"
            disabled={Boolean(row)}
            value={customerId}
            onValueChange={setCustomerId}
            options={customers.filter((c) => c.isActive || c.id === customerId).map((c) => ({ value: c.id, label: `${c.customerName} (${c.customerCode})` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>First day of the first period</span>
          <Input aria-label="First day" type="date" value={startDate} disabled={billed} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Last day a period may start (optional)</span>
          <Input aria-label="Last day" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Invoice each period</span>
          <ChoiceSelect
            aria-label="When each period is invoiced"
            value={billInAdvance ? 'advance' : 'arrears'}
            onValueChange={(next) => setBillInAdvance(next === 'advance')}
            options={[{ value: 'advance', label: 'When it starts (in advance)' }, { value: 'arrears', label: 'Once it has ended (in arrears)' }]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Payment terms</span>
          <ChoiceSelect
            aria-label="Payment terms"
            emptyLabel="The customer's own"
            value={termsId}
            onValueChange={setTermsId}
            options={(terms ?? []).filter((t) => t.isActive || t.id === termsId).map((t) => ({ value: t.id, label: t.name }))}
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Subscription remarks" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <label className={cn('flex items-center gap-2 text-sm', !booksActive && 'text-muted-foreground')}>
        <input type="checkbox" checked={spreadRevenue && booksActive} disabled={!booksActive} onChange={(e) => setSpreadRevenue(e.target.checked)} />
        Recognize the revenue over each period (deferred revenue){booksActive ? '' : ': needs active books'}
      </label>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm" data-testid="subscription-items">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th data-mobile-cell="wide" className={th}>Plan</th>
              <th data-mobile-cell="wide" className={th}>On the invoice as (optional)</th>
              <th className={cn(th, 'w-24')}>Quantity</th>
              <th className={cn(th, 'w-36')}>This customer's price</th>
              <th className={cn(th, 'text-right')}>Each period</th>
              <th data-mobile-cell="actions" className={th} />
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const plan = planById.get(item.planId);
              return (
                <tr key={index} className="border-b border-border/60 last:border-0">
                  <td className={td}>
                    <ChoiceSelect
                      aria-label={`Plan on line ${index + 1}`}
                      emptyLabel="Choose…"
                      value={item.planId}
                      onValueChange={(planId) => setItem(index, { planId })}
                      options={offered(index).map((p) => ({ value: p.id, label: `${p.name}: ${formatAmount(p.price)} ${per(p.frequency)}` }))}
                    />
                  </td>
                  <td className={td}>
                    <Input aria-label={`Description on line ${index + 1}`} value={item.description} maxLength={200} placeholder={plan?.name ?? ''} onChange={(e) => setItem(index, { description: e.target.value })} />
                  </td>
                  <td className={td}>
                    <Input aria-label={`Quantity on line ${index + 1}`} type="number" min="0" step="any" value={item.quantity} onChange={(e) => setItem(index, { quantity: e.target.value })} />
                  </td>
                  <td className={td}>
                    <Input
                      aria-label={`Price on line ${index + 1}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.unitPrice}
                      placeholder={plan ? `${formatAmount(plan.price)} (the plan's)` : ''}
                      onChange={(e) => setItem(index, { unitPrice: e.target.value })}
                    />
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(lineAmount(item))}</td>
                  <td className={cn(td, 'text-right')}>
                    {items.length > 1 ? (
                      <Button size="sm" variant="ghost" aria-label={`Remove line ${index + 1}`} onClick={() => setItems(items.filter((_, i) => i !== index))}>
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Button size="sm" variant="outline" onClick={() => setItems([...items, blankItem()])}>
          Add a plan
        </Button>
        <p data-testid="subscription-total">
          {frequency ? (
            <>
              <span className="font-medium tabular-nums">{formatAmount(total)}</span> {per(frequency)}, before GST
            </>
          ) : (
            'Choose a plan to see what each period comes to.'
          )}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">A line without its own price follows the plan's price as it is when each period is invoiced. A period is invoiced whole: there is no part-period charge.</p>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="subscription-problem">
          {problem}
        </p>
      ) : null}
      <div className="m-sticky-actions flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

function PlansSection({ plans, canPlans }: { plans: BillingPlan[]; canPlans: boolean }) {
  const remove = useDeleteBillingPlan();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const current = editing && editing !== 'new' ? (plans.find((p) => p.id === editing) ?? null) : null;
  return (
    <section className={section} aria-labelledby="plans-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="plans-heading" className="font-semibold">
            Plans
          </h2>
          <p className="text-xs text-muted-foreground">A price for each period, before GST. A new price applies from the next invoices of the subscriptions that follow it.</p>
        </div>
        {canPlans ? (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            New plan
          </Button>
        ) : null}
      </div>
      {editing ? <PlanEditor key={editing} plan={current} onDone={() => setEditing(null)} /> : null}
      {plans.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm" data-testid="plans-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Plan</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Price</th>
                <th className={th}>GST</th>
                <th className={th}>HSN/SAC</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id} className={cn('border-b border-border/60 align-top last:border-0', !p.isActive && 'text-muted-foreground')}>
                  <td className={cn(td, 'font-medium')}>
                    {p.name}
                    {p.isActive ? '' : ' (inactive)'}
                    {p.description ? <p className="text-xs font-normal text-muted-foreground">{p.description}</p> : null}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>
                    {formatAmount(p.price)} <span className="text-xs text-muted-foreground">{per(p.frequency)}</span>
                  </td>
                  <td className={td}>{p.gstRate === null ? "The code's rate" : `${Number(p.gstRate)}%`}</td>
                  <td className={td}>{p.hsnCode ?? '—'}</td>
                  <td className={cn(td, 'text-right')}>
                    {canPlans ? (
                      <div className="flex justify-end gap-1">
                        <Button aria-label={`Edit ${p.name}`} size="sm" variant="ghost" onClick={() => setEditing(p.id)}>
                          Edit
                        </Button>
                        {!p.inUse ? (
                          <Button aria-label={`Delete ${p.name}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={async () => {
                              if (await confirm({ title: `Delete the plan ${p.name}?`, confirmLabel: 'Delete', variant: 'destructive' }))
                                void remove.mutateAsync(p.id).then(() => toast.success(`${p.name} deleted`), failed('Could not delete the plan'));
                            }}
                          >
                            Delete
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No plans yet." />
      )}
    </section>
  );
}

function PlanEditor({ plan, onDone }: { plan: BillingPlan | null; onDone: () => void }) {
  const save = useSaveBillingPlan();
  const [name, setName] = useState(plan?.name ?? '');
  const [description, setDescription] = useState(plan?.description ?? '');
  const [price, setPrice] = useState(plan ? String(Number(plan.price)) : '');
  const [frequency, setFrequency] = useState<RecurringFrequency>(plan?.frequency ?? 'MONTHLY');
  const [gstRate, setGstRate] = useState(plan?.gstRate ? String(Number(plan.gstRate)) : '');
  const [hsnCode, setHsnCode] = useState(plan?.hsnCode ?? '');
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);

  const problem = !name.trim() ? 'Give the plan a name.' : price === '' || !(Number(price) >= 0) ? 'Give its price for one period.' : gstRate !== '' && !(Number(gstRate) >= 0 && Number(gstRate) <= 100) ? 'GST is a percentage from 0 to 100.' : null;

  const onSave = () =>
    save.mutate(
      { id: plan?.id, input: { name: name.trim(), description: description.trim() || undefined, price: Number(price), frequency, gstRate: gstRate === '' ? null : Number(gstRate), hsnCode: hsnCode.trim() || undefined, isActive } },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} saved: ${formatAmount(saved.price)} ${per(saved.frequency)}`);
          onDone();
        },
        onError: failed('Could not save the plan'),
      },
    );

  const title = plan ? `Edit ${plan.name}` : 'New plan';
  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" role="group" aria-label={title} data-testid="plan-editor">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Name</span>
          <Input aria-label="Plan name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Price for one period, before GST</span>
          <Input aria-label="Plan price" type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Billed</span>
          <ChoiceSelect
            aria-label="Plan period"
            disabled={Boolean(plan?.inUse)}
            value={frequency}
            onValueChange={(next) => setFrequency(next as RecurringFrequency)}
            options={FREQUENCIES.map((f) => ({ value: f, label: FREQUENCY_LABEL[f] }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>GST % (blank: the code's rate)</span>
          <Input aria-label="Plan GST rate" type="number" min="0" max="100" step="0.01" value={gstRate} onChange={(e) => setGstRate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>HSN or SAC code (optional)</span>
          <Input aria-label="Plan HSN code" value={hsnCode} maxLength={20} onChange={(e) => setHsnCode(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Description (optional)</span>
          <Input aria-label="Plan description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        Offered for new subscriptions
      </label>
      {plan?.inUse ? <p className="text-xs text-muted-foreground">Subscriptions are billed on this plan, so its period stays as it is.</p> : null}
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="plan-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save plan'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

export default CustomerSubscriptionsPage;
