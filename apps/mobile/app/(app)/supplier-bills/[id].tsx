import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { Muted } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useSupplierBillPayments } from '@/hooks/use-payments';
import { recordPaymentRoute } from '@/hooks/use-record-payment';
import { useStep } from '@/hooks/use-step';
import { billSupplierName, readSupplierBill, supplierBillKeys, useRefreshSupplierBills, useSupplierBill, voidSupplierBill, type SupplierBill } from '@/hooks/use-supplier-bills';
import { isOverdue } from '@/lib/documents/supplier-bill-form';
import { formatDate, formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { SUPPLIER_BILL_ACTIONS, voidHint, type SupplierBillAction } from '@/lib/kit/actions/supplier-bill';
import { companyToday } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { methodLabel } from '@/lib/pos/till';
import { useAuthStore } from '@/store/authStore';

const totalsOf = ({ totalValue, taxableValue = 0, totalCgst = 0, totalSgst = 0, totalIgst = 0, totalCess = 0 }: SupplierBill) => ({ totalValue, taxableValue, totalCgst, totalSgst, totalIgst, totalCess });
/** The accounts that its lines are charged to, each once. */
const accountsOf = ({ items = [] }: SupplierBill) => [...new Set(items.flatMap(({ account }) => (account ? [`${account.code} ${account.name}`] : [])))];

/** A supplier bill: what it charges, what is still owed, its lines and its PDF. It is paid, or voided while nothing was paid. */
export default function SupplierBillScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useSupplierBill(id);
  const bill = query.data;
  const refreshBills = useRefreshSupplierBills();
  const step = useStep<SupplierBill>({ record: bill, reread: () => rereadRecord(queryClient, supplierBillKeys.detail(id), () => readSupplierBill(id)), onChanged: refreshBills });
  const can = useActions(SUPPLIER_BILL_ACTIONS, bill);
  const now = useActionContext();
  const seesPayments = now.sees('supplier-payments');
  const paymentsQuery = useSupplierBillPayments(id, seesPayments);
  const payments = paymentsQuery.data ?? [];
  const [voiding, setVoiding] = useState<OfferedAction<SupplierBill>['step'] | null>(null);

  function onAction({ id: action, step: rules }: OfferedAction<SupplierBill, SupplierBillAction>, { id: billId }: SupplierBill) {
    if (action === 'pay') return router.push(recordPaymentRoute('supplier', billId) as unknown as Href);
    step.clear();
    setVoiding(rules ?? null);
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this supplier bill"
        record={{ kind: 'supplier-bill', id }}
        head={(one) => ({ title: one.billNumber, statuses: [documentStatus('supplier-bill', one.status)], who: billSupplierName(one), amount: formatMoney(one.totalValue, one.currency) })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={bill ? voidHint(bill, now) : null}
        onPull={seesPayments ? () => paymentsQuery.refetch() : undefined}
        handOver={({ id: documentId, billNumber: number, status, updatedAt }) => ({ paper: paperOf('supplier-bill', { id: documentId, number, status, version: updatedAt ?? status }, (permission) => hasPermission(user, permission)) })}
      >
        {(one) => {
          const money = (value: number) => formatMoney(value, one.currency);
          const accounts = accountsOf(one);
          return (
            <>
              <Section>
                <DetailField label="Bill date" value={formatDate(one.billDate)} />
                {one.dueDate ? <DetailField label={isOverdue(one, companyToday()) ? 'Due date (overdue)' : 'Due date'} value={formatDate(one.dueDate)} /> : null}
                {one.supplierInvoiceNumber ? <DetailField label="Supplier’s invoice" value={[one.supplierInvoiceNumber, one.supplierInvoiceDate ? formatDate(one.supplierInvoiceDate) : null].filter(Boolean).join(' · ')} /> : null}
                {one.reverseCharge ? <DetailField label="Reverse charge" value="You pay the GST" /> : null}
                {one.remarks ? <DetailField label="Remarks" value={one.remarks} /> : null}
              </Section>

              <Section title="Amounts">
                <DetailField label="Total" value={money(one.totalValue)} />
                {one.tdsAmount ? <DetailField label="TDS deducted" value={money(one.tdsAmount)} /> : null}
                <DetailField label="Paid" value={money(one.paidValue)} />
                {one.debitedValue ? <DetailField label="Returns set against it" value={money(one.debitedValue)} /> : null}
                <DetailField label="Still to pay" value={money(one.toPay)} />
              </Section>

              {one.items?.length ? <ServerTotalsCard currency={one.currency} lines={one.items.map((line) => ({ ...line, description: line.description ?? line.product?.productCode ?? null }))} totals={totalsOf(one)} /> : null}
              {accounts.length > 0 ? <Muted>{`Charged to ${accounts.join(', ')}`}</Muted> : null}

              {payments.length > 0 ? <SectionHeader title="Payments" count={payments.length} icon="cash-outline" /> : null}
              {payments.map(({ id: paymentId, number, amount, date, method, reference, reversedAt }) => (
                <OpenCard
                  key={paymentId}
                  title={`${number} · ${money(amount)}`}
                  about={[formatDate(date), method ? methodLabel(method) : null, reference].filter(Boolean).join(' · ')}
                  statuses={reversedAt ? [documentStatus('supplier-payment', 'REVERSED')] : []}
                  hint="Opens the payment"
                  onPress={() => router.push(`/supplier-payments/${paymentId}` as Href)}
                />
              ))}
              {paymentsQuery.isError && !paymentsQuery.data ? <Muted>Could not load its payments. Pull down to try again.</Muted> : null}

              {one.supplier && now.sees('suppliers') ? (
                <OpenCard title={billSupplierName(one)} about={one.purchaseOrder?.oneTimeSupplierName ? 'One-time supplier' : (one.supplier.supplierCode ?? 'Supplier')} hint="Opens the supplier" onPress={() => router.push(`/suppliers/${one.supplier?.id}` as Href)} />
              ) : null}
              {one.goodsReceipt ? (
                now.sees('goods-receipts')
                  ? <OpenCard title={one.goodsReceipt.grNumber} about="The goods receipt it is for" hint="Opens the goods receipt" onPress={() => router.push(`/goods-receipts/${one.goodsReceipt?.id}` as Href)} />
                  : <Section><DetailField label="Goods receipt" value={one.goodsReceipt.grNumber} /></Section>
              ) : null}
            </>
          );
        }}
      </RecordPage>
      {bill && voiding ? (
        <StepSheet
          title={`Void ${bill.billNumber}?`}
          text="It stays in the list, marked void, and the books are corrected today. The supplier’s invoice number is free again, so the bill can be entered anew."
          warning={bill.goodsReceipt ? 'The goods stay in stock. Their receipt can be billed again.' : undefined}
          reason={{ hint: 'It is written on the bill.' }}
          isDanger
          confirmLabel="Void the bill"
          step={step}
          onConfirm={(reason) => step.take(bill, { id: 'void', rules: voiding, send: (headers) => voidSupplierBill(bill.id, reason, headers) })}
          onClose={() => setVoiding(null)}
        />
      ) : null}
    </PermissionGate>
  );
}
