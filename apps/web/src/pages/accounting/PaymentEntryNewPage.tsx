import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { formatAmount, useJournalApprovers } from '@/hooks/accounting/use-journal-entries';
import {
  allocateOldestFirst,
  allocationsFrom,
  PAYMENT_METHODS,
  type PaymentEntryType,
  sumAmounts,
  useCreatePaymentEntry,
  useOutstanding,
} from '@/hooks/accounting/use-payment-entries';
import { useModesOfPayment } from '@/hooks/accounting/use-payment-terms';
import { useTdsOverview, useTdsPreview } from '@/hooks/compliance/use-tds';
import { useConfirm } from '@/hooks/use-confirm';
import { useCustomers } from '@/hooks/use-customers';
import { useShops } from '@/hooks/use-shops';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { AllocationTable } from './AllocationTable';
import { formatDate } from './format-date';

const field = 'space-y-1 text-sm';
const caption = 'text-xs font-medium text-muted-foreground';

/** Record money received from a customer or paid to a supplier, and allocate it to open invoices or bills. */
export function PaymentEntryNewPage() {
  const [params, setParams] = useSearchParams();
  const paymentType: PaymentEntryType = params.get('type') === 'PAY' ? 'PAY' : 'RECEIVE';
  const receiving = paymentType === 'RECEIVE';
  const navigate = useNavigate();

  const [partyId, setPartyId] = useState('');
  const [shopId, setShopId] = useState('');
  const [postingDate, setPostingDate] = useState('');
  const [method, setMethod] = useState<string>('Cash');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [approverId, setApproverId] = useState('');
  const [allocated, setAllocated] = useState<Record<string, string>>({});
  /** TDS on a payment's advance: '' for the supplier's own section, a section id, or 'none'. */
  const [tdsChoice, setTdsChoice] = useState('');

  const customers = useCustomers(undefined, { fetchAll: true });
  const { data: suppliers } = useSuppliers(undefined, undefined, { fetchAll: true });
  const { data: shops } = useShops();
  const accountsQuery = useGlAccounts();
  const accounts = accountsQuery.data;
  const { data: status } = useAccountingStatus();
  const outstandingQuery = useOutstanding(paymentType, partyId);
  const { data: outstanding, isLoading: loadingOpen } = outstandingQuery;
  const create = useCreatePaymentEntry();
  const { confirm, confirmDialog } = useConfirm();
  // The company's modes of payment first (each posts to its own account), then the usual methods.
  const { data: modes = [] } = useModesOfPayment({ quiet: true });
  const methods = useMemo(() => {
    const names = [...modes.filter((m) => m.isActive).map((m) => m.name), ...PAYMENT_METHODS];
    return names.filter((n, i) => names.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i);
  }, [modes]);

  const parties = receiving
    ? (customers.data ?? []).map((c) => ({ id: c.id, name: c.customerName }))
    : (suppliers ?? []).map((s) => ({ id: s.id, name: s.supplierName }));
  const moneyAccounts = useMemo(
    () => (accounts ?? []).filter((a) => !a.isGroup && a.isActive && !a.isFrozen && (a.accountType === 'CASH' || a.accountType === 'BANK')),
    [accounts],
  );
  const modeAccount = modes.find((m) => m.isActive && m.account && m.name.toLowerCase() === method.toLowerCase())?.account;
  const defaultAccountLabel = modeAccount ? `${modeAccount.name} (${method}'s account)` : method.toLowerCase() === 'cash' ? 'Cash (default)' : 'First bank account (default)';
  const documents = outstanding?.documents ?? [];
  const allocations = allocationsFrom(documents, allocated);
  const total = Number(amount) || 0;
  const allocatedTotal = sumAmounts(allocations.map((a) => a.amount));
  const left = sumAmounts([total, -allocatedTotal]);
  const threshold = status?.paymentApprovalThreshold ? Number(status.paymentApprovalThreshold) : null;
  const needsApprover = threshold !== null && total >= threshold;
  const { data: approvers } = useJournalApprovers(needsApprover);
  const overOpen = documents.some((d) => Number(allocated[d.documentId] ?? 0) > Number(d.open));
  const canSave = Boolean(partyId) && total > 0 && left >= 0 && !overOpen && (!needsApprover || Boolean(approverId)) && !create.isPending;

  // TDS on what is left as an advance to a supplier (what is allocated settles bills that deducted their own).
  const { data: tdsSetup } = useTdsOverview({ quiet: true });
  const activeSections = (tdsSetup?.sections ?? []).filter((s) => s.isActive);
  const supplierSectionId = !receiving ? ((suppliers ?? []).find((s) => s.id === partyId)?.tdsSectionId ?? null) : null;
  const supplierSection = activeSections.find((s) => s.id === supplierSectionId) ?? null;
  const tdsSectionId = tdsChoice === 'none' ? null : tdsChoice || supplierSection?.id || null;
  const { data: tds, isFetching: tdsLoading } = useTdsPreview(
    !receiving && partyId && tdsSectionId && left > 0 ? { supplierId: partyId, sectionId: tdsSectionId, base: left, date: postingDate || undefined } : null,
  );
  const tdsAmount = tdsSectionId && left > 0 && tds ? Number(tds.amount) : 0;
  const tdsSummary = (() => {
    if (tdsChoice === 'none') return `No TDS deducted on this payment; the bank pays out ${formatAmount(total)}.`;
    if (!tdsSectionId) return `No TDS section applies; the bank pays out ${formatAmount(total)}.`;
    if (left <= 0) return 'Nothing is left as an advance, so no TDS: the bills deduct their own.';
    if (tdsLoading && !tds) return 'Working out the TDS…';
    if (!tds) return `No TDS section applies; the bank pays out ${formatAmount(total)}.`;
    return `TDS ${formatAmount(tdsAmount)} on the ${formatAmount(left)} advance (${tds.note}) · the bank pays out ${formatAmount(sumAmounts([total, -tdsAmount]))}`;
  })();

  const switchType = (type: PaymentEntryType) => {
    setParams({ type }, { replace: true });
    setPartyId('');
    setAllocated({});
    setTdsChoice('');
  };

  const save = async () => {
    if (!needsApprover) {
      const partyName = parties.find((p) => p.id === partyId)?.name ?? (receiving ? 'the customer' : 'the supplier');
      const ok = await confirm({
        title: receiving ? 'Record this receipt?' : 'Record this payment?',
        description: `${formatAmount(total)} ${receiving ? 'from' : 'to'} ${partyName}, dated ${postingDate ? formatDate(postingDate) : 'today'}: ${formatAmount(allocatedTotal)} allocated, ${formatAmount(left)} left as an advance. It posts to the books straight away.`,
        confirmLabel: receiving ? 'Post receipt' : 'Post payment',
      });
      if (!ok) return;
    }
    create.mutate(
      {
        paymentType,
        partyId,
        shopId: shopId || undefined,
        postingDate: postingDate || undefined,
        method,
        accountId: accountId || undefined,
        amount: total,
        reference: reference.trim() || undefined,
        remarks: remarks.trim() || undefined,
        allocations,
        approverId: needsApprover ? approverId : undefined,
        tdsSectionId: !receiving && tdsChoice && tdsChoice !== 'none' ? tdsChoice : undefined,
        skipTds: !receiving && tdsChoice === 'none' ? true : undefined,
      },
      {
        onSuccess: (entry) => {
          toast.success(entry.status === 'PENDING_APPROVAL' ? `${entry.entryNumber} sent for approval` : `${entry.entryNumber} posted`);
          navigate(`/accounting/payment-entries/${entry.id}`);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not record the payment')),
      },
    );
  };

  return (
    <div>
      <PageHeader
        title={receiving ? 'Receive payment' : 'Pay supplier'}
        description={receiving ? 'Money from a customer, allocated to their open invoices; the rest is an advance' : 'Money to a supplier, allocated to their open bills; the rest is an advance'}
      />

      {confirmDialog}
      {accountsQuery.isError ? (
        <div className="mb-4">
          <QueryErrorLine error={accountsQuery.error} what="cash and bank accounts" onRetry={() => void accountsQuery.refetch()} />
        </div>
      ) : null}
      <div className="mb-4 flex gap-2 max-md:[&>button]:flex-1 max-md:[&>button]:px-2" role="group" aria-label="Kind of payment">
        {(['RECEIVE', 'PAY'] as const).map((type) => (
          <Button key={type} variant={paymentType === type ? 'default' : 'outline'} size="sm" aria-pressed={paymentType === type} onClick={() => switchType(type)}>
            {type === 'RECEIVE' ? 'Received from a customer' : 'Paid to a supplier'}
          </Button>
        ))}
      </div>

      <div className="m-fields grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className={field}>
          <span className={caption}>{receiving ? 'Customer' : 'Supplier'}</span>
          <ChoiceSelect
            aria-label={receiving ? 'Customer' : 'Supplier'}
            search={receiving ? 'customers' : 'suppliers'}
            emptyLabel="Choose…"
            value={partyId}
            onValueChange={(next) => {
              setPartyId(next);
              setAllocated({});
              setTdsChoice('');
            }}
            options={parties.map((p) => ({ value: p.id, label: p.name }))}
          />
        </label>
        <label className={field}>
          <span className={caption}>Amount</span>
          <Input aria-label="Amount" inputMode="decimal" value={amount} onChange={onAmount(setAmount)} />
        </label>
        <label className={field}>
          <span className={caption}>Date</span>
          <Input type="date" aria-label="Date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} />
        </label>
        <label className={`${field} m-half`}>
          <span className={caption}>Method</span>
          <ChoiceSelect
            aria-label="Method"
            // A mode of payment replaces the usual method of the same name, whatever its capitals.
            value={methods.find((m) => m.toLowerCase() === method.toLowerCase()) ?? method}
            onValueChange={setMethod}
            options={methods.map((m) => ({ value: m, label: m }))}
          />
        </label>
        <label className={`${field} m-half`}>
          <span className={caption}>{receiving ? 'Received into' : 'Paid from'}</span>
          <ChoiceSelect
            aria-label="Account"
            search="accounts"
            emptyLabel={defaultAccountLabel}
            value={accountId}
            onValueChange={setAccountId}
            options={moneyAccounts.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </label>
        <label className={`${field} m-half`}>
          <span className={caption}>Shop</span>
          <ChoiceSelect
            aria-label="Shop"
            emptyLabel={receiving ? "The customer's shop" : 'Your shop'}
            value={shopId}
            onValueChange={setShopId}
            options={(shops ?? []).map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </label>
        <label className={`${field} m-half`}>
          <span className={caption}>Reference</span>
          <Input aria-label="Reference" placeholder="Cheque no., UTR…" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label className={`${field} sm:col-span-2`}>
          <span className={caption}>Remarks</span>
          <Input aria-label="Remarks" maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>

      {partyId ? (
        <section className="mt-5 space-y-3 max-md:flex max-md:flex-col" aria-labelledby="allocate-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="allocate-heading" className="font-semibold">
              {receiving ? 'Open invoices' : 'Open bills'}
            </h2>
            <Button variant="outline" size="sm" disabled={!total || documents.length === 0} onClick={() => setAllocated(allocateOldestFirst(documents, total))}>
              Allocate oldest first
            </Button>
          </div>
          {outstandingQuery.isError ? (
            <QueryErrorLine error={outstandingQuery.error} what={receiving ? 'open invoices' : 'open bills'} onRetry={() => void outstandingQuery.refetch()} />
          ) : loadingOpen ? (
            <div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading open documents" />
          ) : (
            <AllocationTable documents={documents} amounts={allocated} onChange={(id, value) => setAllocated((cur) => ({ ...cur, [id]: value }))} />
          )}
          <p className="text-sm max-md:sticky max-md:top-[112px] max-md:z-20 max-md:-order-1 max-md:rounded-xl max-md:border max-md:border-border max-md:bg-card max-md:px-3 max-md:py-2 max-md:shadow-sm" data-testid="allocation-summary">
            Allocated {formatAmount(allocatedTotal)} of {formatAmount(total)} ·{' '}
            {left < 0 ? <span className="text-destructive">{formatAmount(-left)} more than the amount</span> : <span>{formatAmount(left)} left as an advance</span>}
          </p>
          {overOpen ? <p className="text-sm text-destructive">An allocation is more than that document has open.</p> : null}
        </section>
      ) : null}

      {!receiving && partyId ? (
        <section className="mt-5 space-y-2 rounded-xl border border-border bg-card p-4" aria-labelledby="tds-heading" data-testid="payment-tds">
          <h2 id="tds-heading" className="font-semibold">
            TDS on the advance
          </h2>
          <label className={`${field} block max-w-sm`}>
            <span className={caption}>Section</span>
            <ChoiceSelect
              aria-label="TDS section"
              emptyLabel={supplierSection ? `The supplier's: ${supplierSection.code}` : 'The supplier has none'}
              value={tdsChoice}
              onValueChange={setTdsChoice}
              options={[...activeSections.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })), { value: 'none', label: 'No TDS on this payment' }]}
            />
          </label>
          <p className="text-sm" data-testid="payment-tds-summary">
            {tdsSummary}
          </p>
        </section>
      ) : null}

      {needsApprover ? (
        <label className={`${field} mt-5 block max-w-sm`}>
          <span className={caption}>Approver (payments of {formatAmount(threshold!)} or more need someone else's approval)</span>
          <ChoiceSelect
            aria-label="Approver"
            emptyLabel="Choose an approver…"
            value={approverId}
            onValueChange={setApproverId}
            options={(approvers ?? []).map((a) => ({ value: a.id, label: a.name }))}
          />
        </label>
      ) : null}

      <div className="m-sticky-actions mt-5 flex flex-wrap items-center gap-2">
        <Button onClick={() => void save()} disabled={!canSave}>
          {create.isPending ? 'Saving…' : needsApprover ? 'Send for approval' : receiving ? 'Record receipt' : 'Record payment'}
        </Button>
        <Button variant="ghost" onClick={() => navigate('/accounting/payment-entries')}>
          Back
        </Button>
        {!partyId || !(total > 0) ? (
          <span className="text-sm text-muted-foreground" data-testid="payment-entry-hint">
            {!partyId ? `Choose ${receiving ? 'a customer' : 'a supplier'}${total > 0 ? '' : ' and enter the amount'} first.` : 'Enter the amount first.'}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export default PaymentEntryNewPage;
