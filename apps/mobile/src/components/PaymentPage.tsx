import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { emailPayment, readPayment, reversePayment, usePayment } from '@/hooks/use-payments';
import { useRefreshMoney } from '@/hooks/use-record-payment';
import { useStep } from '@/hooks/use-step';
import { formatDate, formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { PAYMENT_ACTIONS, receiptHint, reversedAs, type PaymentAction } from '@/lib/kit/actions/payment';
import { SUPPLIER_PAYMENT_ACTIONS, supplierPaymentHint } from '@/lib/kit/actions/supplier-payment';
import { clockOf } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf, whatsAppOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import type { PaymentSide } from '@/lib/payment-form';
import type { PaymentRecord } from '@/lib/payment-record';
import { methodLabel } from '@/lib/pos/till';
import { paymentKeys } from '@/lib/query-keys';

/** What differs between a receipt of a customer and a payment to a supplier. */
const SIDES = {
  customer: {
    kind: 'payment', actions: PAYMENT_ACTIONS, hint: receiptHint,
    party: { path: '/customers', link: 'customers', label: 'Customer', hint: 'Opens the customer' },
    bill: { path: '/invoices', link: 'invoices', label: 'Invoice', about: 'The bill it pays', hint: 'Opens the bill' },
    reverse: { owed: 'is owed again', warning: 'The customer is not told.', confirm: 'Reverse receipt', reason: 'It stays with the receipt.' },
  },
  supplier: {
    kind: 'supplier-payment', actions: SUPPLIER_PAYMENT_ACTIONS, hint: supplierPaymentHint,
    party: { path: '/suppliers', link: 'suppliers', label: 'Supplier', hint: 'Opens the supplier' },
    bill: { path: '/supplier-bills', link: 'supplier-bills', label: 'Bill', about: 'The supplier bill it pays', hint: 'Opens the supplier bill' },
    reverse: { owed: 'is to be paid again', warning: 'The supplier is not told.', confirm: 'Reverse payment', reason: 'It stays with the payment.' },
  },
} as const;

/** One payment: who paid or was paid, for which bill, and how. It is sent and printed, or taken back with a reason. */
export function PaymentPage({ side }: { side: PaymentSide }) {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { kind, actions, hint, party: partyWords, bill: billWords, reverse } = SIDES[side];
  const queryClient = useQueryClient();
  const query = usePayment(side, id);
  const payment = query.data;
  const refreshMoney = useRefreshMoney();
  const step = useStep<PaymentRecord>({ record: payment, reread: () => rereadRecord(queryClient, paymentKeys.detail(side, id), () => readPayment(side, id)), onChanged: refreshMoney });
  const can = useActions(actions, payment);
  const now = useActionContext();
  const [reversing, setReversing] = useState<OfferedAction<PaymentRecord>['step'] | null>(null);

  function onAction({ id: action, step: rules }: OfferedAction<PaymentRecord, PaymentAction>, one: PaymentRecord) {
    if (!rules) return;
    if (action === 'email') return void step.take(one, { id: action, rules, send: (headers) => emailPayment(side, one.id, headers) });
    step.clear();
    setReversing(rules);
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this payment"
        head={({ number, reversedAt, party, amount, currency }) => ({ title: number, statuses: reversedAt ? [documentStatus(kind, 'REVERSED')] : [], who: party?.name, amount: formatMoney(amount, currency) })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={payment ? hint(payment, now) : null}
        handOver={({ id: documentId, number, reversedAt, updatedAt, party, isWalkIn, walkInPhone }) => {
          const status = reversedAt ? 'REVERSED' : 'RECORDED';
          return {
            paper: paperOf(kind, { id: documentId, number, status, version: updatedAt ?? status }, now.can),
            // A walk-in buyer who left no number cannot be reached.
            whatsapp: side === 'customer' && whatsAppOf('payment', status) ? { kind: 'payment', documentId, customerId: isWalkIn ? null : (party?.id ?? null), walkIn: isWalkIn, sendable: !isWalkIn || walkInPhone !== null } : null,
          };
        }}
      >
        {({ date, method, reference, shopName, remarks, reversedAt, reversalReason, party, bill }) => (
          <>
            <Section>
              <DetailField label="Date" value={formatDate(date)} />
              <DetailField label="Method" value={method ? methodLabel(method) : '—'} />
              {reference ? <DetailField label="Reference" value={reference} /> : null}
              {shopName ? <DetailField label="Shop" value={shopName} /> : null}
              {remarks ? <DetailField label="Note" value={remarks} /> : null}
              {bill && !now.sees(billWords.link) ? <DetailField label={billWords.label} value={bill.number} /> : null}
            </Section>

            {reversedAt ? (
              <Section title="Reversed" warning>
                <DetailField label="Reversed on" value={formatDate(clockOf(reversedAt).date)} />
                {reversalReason ? <DetailField label="Reversal reason" value={reversalReason} /> : null}
              </Section>
            ) : null}

            {party && now.sees(partyWords.link) ? <OpenCard title={party.name || partyWords.label} about={partyWords.label} hint={partyWords.hint} onPress={() => router.push(`${partyWords.path}/${party.id}` as Href)} /> : null}
            {bill && now.sees(billWords.link) ? <OpenCard title={bill.number} about={billWords.about} hint={billWords.hint} onPress={() => router.push(`${billWords.path}/${bill.id}` as Href)} /> : null}
          </>
        )}
      </RecordPage>
      {payment && reversing ? (
        <StepSheet
          title={`Reverse ${payment.number}?`}
          text={`${payment.number} stays in the list, marked reversed. ${payment.bill?.number ?? 'Its bill'} ${reverse.owed}: ${formatMoney(payment.amount, payment.currency)}. The books are corrected today.`}
          warning={reverse.warning}
          reason={{ hint: reverse.reason }}
          isDanger
          confirmLabel={reverse.confirm}
          step={step}
          onConfirm={(reason) => step.take(payment, { id: 'reverse', rules: { ...reversing, stands: reversedAs(reason, now.me.id) }, send: (headers) => reversePayment(side, payment.id, reason, headers) })}
          onClose={() => setReversing(null)}
        />
      ) : null}
    </PermissionGate>
  );
}
