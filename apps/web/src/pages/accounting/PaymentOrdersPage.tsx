import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus } from '@/hooks/accounting/use-accounting-status';
import { formatAmount, useJournalApprovers } from '@/hooks/accounting/use-journal-entries';
import {
  downloadPaymentOrderCsv,
  type PaymentOrder,
  useCancelPaymentOrder,
  useCreatePaymentOrder,
  usePayableBills,
  usePaymentOrder,
  usePaymentOrders,
  useSubmitPaymentOrder,
} from '@/hooks/accounting/use-payment-orders';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from './format-date';

const caption = 'block text-xs font-medium text-muted-foreground';
const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', SUBMITTED: 'Paid', CANCELLED: 'Cancelled' };
const STATUS_CLASS: Record<string, string> = { DRAFT: 'text-amber-700 dark:text-amber-300', SUBMITTED: 'text-emerald-700 dark:text-emerald-300', CANCELLED: 'text-muted-foreground' };

/** Payment orders: pick supplier bills to pay, then pay them in one go (one payment entry per supplier) and download the bank file. */
export function PaymentOrdersPage() {
  const canPay = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const ordersQuery = usePaymentOrders();
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader title="Payment orders" description="Pay several supplier bills in one go, and download the file for your bank" />
      {canPay ? <NewOrder onCreated={setSelected} /> : null}
      <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="orders-heading">
        <h2 id="orders-heading" className="font-semibold">
          Orders
        </h2>
        <QueryState query={ordersQuery} what="payment orders" emptyTitle="No payment orders yet">
          {(orders) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid="payment-orders">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Order</th>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Method</th>
                  <th className="py-2 pr-3 text-right font-medium">Suppliers</th>
                  <th className="py-2 pr-3 text-right font-medium">Bills</th>
                  <th data-mobile-cell="amount" className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => setSelected(selected === o.id ? null : o.id))}>
                    <td className="whitespace-nowrap py-1.5 pr-3 font-mono text-xs">{o.orderNumber}</td>
                    <td className="py-1.5 pr-3">{formatDate(o.postingDate)}</td>
                    <td className="py-1.5 pr-3">{o.method}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{o.suppliers}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{o.bills}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(o.total)}</td>
                    <td className={cn('py-1.5 pr-3', STATUS_CLASS[o.status])}>{STATUS_LABEL[o.status]}</td>
                    <td className="py-1.5 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(selected === o.id ? null : o.id)}>
                        {selected === o.id ? 'Hide' : 'Open'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </QueryState>
      </section>
      {selected ? <OrderDetail id={selected} canPay={canPay} /> : null}
    </div>
  );
}

function NewOrder({ onCreated }: { onCreated: (id: string) => void }) {
  const billsQuery = usePayableBills();
  const { data: bills = [] } = billsQuery;
  const create = useCreatePaymentOrder();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [method, setMethod] = useState('Bank transfer');
  const [postingDate, setPostingDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const picked = Object.entries(amounts);
  const openOf = useMemo(() => new Map(bills.map((b) => [b.supplierBillId, Number(b.open)])), [bills]);
  const over = picked.some(([id, value]) => value.trim() !== '' && (!(Number(value) > 0) || Number(value) > (openOf.get(id) ?? 0)));
  const total = picked.reduce((s, [id, value]) => s + (value.trim() === '' ? (openOf.get(id) ?? 0) : Number(value) || 0), 0);
  const toggle = (id: string) =>
    setAmounts((prev) => {
      const next = { ...prev };
      if (id in next) delete next[id];
      else next[id] = '';
      return next;
    });

  const save = () =>
    create.mutate(
      {
        method: method.trim(),
        postingDate: postingDate || undefined,
        remarks: remarks.trim() || undefined,
        lines: picked.map(([supplierBillId, value]) => ({ supplierBillId, amount: value.trim() === '' ? undefined : Number(value) })),
      },
      {
        onSuccess: (order) => {
          toast.success(`Payment order ${order.orderNumber} saved as a draft`);
          setAmounts({});
          setRemarks('');
          onCreated(order.id);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the payment order')),
      },
    );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="new-order-heading">
      <h2 id="new-order-heading" className="font-semibold">
        New payment order
      </h2>
      {billsQuery.isError ? (
        <QueryErrorLine error={billsQuery.error} what="bills to pay" onRetry={() => void billsQuery.refetch()} />
      ) : bills.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm" data-testid="payable-bills">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 py-2 pr-2" />
                <th data-mobile-cell="title" className="py-2 pr-3 font-medium">Supplier</th>
                <th className="py-2 pr-3 font-medium">Bill</th>
                <th className="py-2 pr-3 font-medium">Due</th>
                <th data-mobile-cell="amount" className="py-2 pr-3 text-right font-medium">Open</th>
                <th className="py-2 pr-3 font-medium">Pay (blank: all open)</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((b) => {
                const on = b.supplierBillId in amounts;
                return (
                  <tr key={b.supplierBillId} className="border-b border-border/60 last:border-0">
                    <td className="py-1.5 pr-2">
                      <input type="checkbox" aria-label={`Pay ${b.billNumber}`} checked={on} onChange={() => toggle(b.supplierBillId)} />
                    </td>
                    <td className="py-1.5 pr-3">{b.supplierName}</td>
                    <td className="py-1.5 pr-3">
                      <span className="whitespace-nowrap font-mono text-xs">{b.billNumber}</span>
                      {b.supplierInvoiceNumber ? <span className="ml-1 text-muted-foreground">({b.supplierInvoiceNumber})</span> : null}
                      {b.inDraftOrder ? <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">in draft {b.inDraftOrder}</span> : null}
                    </td>
                    <td className="py-1.5 pr-3">{b.dueDate ? formatDate(b.dueDate) : '—'}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(b.open)}</td>
                    <td className="py-1.5 pr-3">
                      {on ? (
                        <Input
                          aria-label={`Amount for ${b.billNumber}`}
                          inputMode="decimal"
                          className="h-8 w-32"
                          value={amounts[b.supplierBillId]}
                          onChange={onAmount((value) => setAmounts((prev) => ({ ...prev, [b.supplierBillId]: value })))}
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No supplier bills are waiting to be paid." />
      )}
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Method</span>
          <Input aria-label="Payment method" className="w-44" maxLength={60} value={method} onChange={(e) => setMethod(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Payment date (blank: today)</span>
          <Input type="date" aria-label="Payment date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Remarks</span>
          <Input aria-label="Order remarks" className="w-64" maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
        <Button onClick={save} disabled={!picked.length || over || !method.trim() || create.isPending}>
          {create.isPending ? 'Saving…' : picked.length ? `Save draft (${picked.length} ${picked.length === 1 ? 'bill' : 'bills'}, ${formatAmount(total)})` : 'Save draft'}
        </Button>
      </div>
      {over ? <p className="text-sm text-destructive">An amount is more than that bill has open.</p> : null}
    </section>
  );
}

function OrderDetail({ id, canPay }: { id: string; canPay: boolean }) {
  const orderQuery = usePaymentOrder(id);
  const { data: order } = orderQuery;
  const { confirm, confirmDialog } = useConfirm();
  const { data: status } = useAccountingStatus();
  const submit = useSubmitPaymentOrder();
  const cancel = useCancelPaymentOrder();
  const [approverId, setApproverId] = useState('');
  const threshold = status?.paymentApprovalThreshold ? Number(status.paymentApprovalThreshold) : null;
  const needsApprover = Boolean(order && order.status === 'DRAFT' && threshold !== null && order.suppliers.some((s) => Number(s.total) >= threshold));
  const { data: approvers } = useJournalApprovers(needsApprover);
  if (orderQuery.isError) {
    return (
      <section className="rounded-xl border border-border bg-card p-4">
        <QueryErrorLine error={orderQuery.error} what="payment order" onRetry={() => void orderQuery.refetch()} />
      </section>
    );
  }
  if (!order) {
    return (
      <section className="rounded-xl border border-border bg-card p-4" aria-busy="true" aria-label="Loading the payment order">
        <LoadingSkeleton rows={3} cols={4} />
      </section>
    );
  }

  const onSubmit = () =>
    submit.mutate(
      { id: order.id, approverId: needsApprover ? approverId : undefined },
      {
        onSuccess: (o: PaymentOrder) => toast.success(`${o.orderNumber} paid: ${o.suppliers.length} payment ${o.suppliers.length === 1 ? 'entry' : 'entries'}`),
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not pay the order')),
      },
    );
  const onCancel = async () => {
    const ok = await confirm({
      title: `Cancel payment order ${order.orderNumber}?`,
      description: `It pays ${formatAmount(order.total)} to ${order.suppliers.length} supplier${order.suppliers.length === 1 ? '' : 's'}; the bills stay open.`,
      confirmLabel: 'Cancel order',
      cancelLabel: 'Keep order',
      variant: 'destructive',
    });
    if (!ok) return;
    cancel.mutate(order.id, { onSuccess: () => toast.success('Payment order cancelled'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not cancel')) });
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="order-heading" data-testid="payment-order-detail">
      {confirmDialog}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="order-heading" className="font-semibold">
          {order.orderNumber} <span className={cn('ml-2 text-sm font-normal', STATUS_CLASS[order.status])}>{STATUS_LABEL[order.status]}</span>
        </h2>
        <p className="text-sm text-muted-foreground">
          {formatDate(order.postingDate)} · {order.method}
          {order.accountName ? ` · from ${order.accountName}` : ''} · {formatAmount(order.total)}
        </p>
      </div>
      {order.remarks ? <p className="text-sm">{order.remarks}</p> : null}
      <div className="space-y-3">
        {order.suppliers.map((s) => (
          <div key={s.supplierId} className="rounded-lg border border-border/70 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">{s.supplierName}</p>
              <p className="tabular-nums">{formatAmount(s.total)}</p>
            </div>
            <p className="text-xs text-muted-foreground">
              {[s.bank.bankName, s.bank.accountNumber, s.bank.ifsc].filter(Boolean).join(' · ') || 'No bank details on file'}
              {s.paymentEntryId ? (
                <>
                  {' · '}
                  <Link className="underline" to={`/accounting/payment-entries/${s.paymentEntryId}`}>
                    {s.paymentEntryNumber}
                  </Link>
                  {s.paymentEntryStatus === 'PENDING_APPROVAL' ? ' (waiting for approval)' : ''}
                </>
              ) : null}
            </p>
            <ul className="mt-1 text-sm">
              {s.bills.map((b) => (
                <li key={b.lineId} className="flex justify-between gap-2">
                  <span>
                    <span className="whitespace-nowrap font-mono text-xs">{b.billNumber}</span>
                    {b.supplierInvoiceNumber ? <span className="ml-1 text-muted-foreground">({b.supplierInvoiceNumber})</span> : null}
                  </span>
                  <span className="tabular-nums">{formatAmount(b.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <Button variant="outline" onClick={() => downloadPaymentOrderCsv(order.id, order.orderNumber).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the bank file')))}>
          Download bank file (CSV)
        </Button>
        {canPay && order.status === 'DRAFT' ? (
          <>
            {needsApprover ? (
              <label className="space-y-1 text-sm">
                <span className={caption}>Approver (payments of {formatAmount(threshold!)} or more)</span>
                <ChoiceSelect
                  aria-label="Approver"
                  className="w-64"
                  emptyLabel="Choose an approver…"
                  value={approverId}
                  onValueChange={setApproverId}
                  options={(approvers ?? []).map((a) => ({ value: a.id, label: a.name }))}
                />
              </label>
            ) : null}
            <Button onClick={onSubmit} disabled={submit.isPending || (needsApprover && !approverId)}>
              {submit.isPending ? 'Paying…' : needsApprover ? 'Pay (send for approval)' : 'Pay'}
            </Button>
            <Button variant="ghost" onClick={() => void onCancel()} disabled={cancel.isPending}>
              Cancel order
            </Button>
          </>
        ) : null}
      </div>
    </section>
  );
}

export default PaymentOrdersPage;
