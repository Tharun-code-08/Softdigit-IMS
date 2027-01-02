import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { HandBackSheet } from '@/components/HandBackSheet';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { Muted } from '@/components/ui';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { cancelCustomerReturn, customerReturnKeys, postCustomerReturn, readCustomerReturn, useCustomerReturn, useRefreshCustomerReturns, type CustomerReturn } from '@/hooks/use-customer-returns';
import { useHandBack } from '@/hooks/use-hand-back';
import { useShops } from '@/hooks/use-shops';
import { useStep } from '@/hooks/use-step';
import { RETURN_CONDITIONS } from '@/lib/bill-return';
import { formatCurrency, formatDate, instantText } from '@/lib/format';
import { withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { CUSTOMER_RETURN_ACTIONS, type CustomerReturnAction } from '@/lib/kit/actions/customer-return';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';
import { methodLabel } from '@/lib/pos/till';

const conditionOf = (condition: string) => RETURN_CONDITIONS.find(({ value }) => value === condition)?.label ?? condition;

/** One customer return: what came back, the credit it gave, and the money handed back out of it. A draft is posted or given up. */
export default function CustomerReturnScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useCustomerReturn(id);
  const record = query.data;
  const shops = useShops();
  const refreshReturns = useRefreshCustomerReturns();
  const reread = () => rereadRecord(queryClient, customerReturnKeys.detail(id), () => readCustomerReturn(id));
  const step = useStep<CustomerReturn>({ record, reread, onChanged: refreshReturns });
  const can = useActions(CUSTOMER_RETURN_ACTIONS, record);
  const now = useActionContext();
  const handBack = useHandBack(id, () => {
    refreshReturns();
    void reread().catch(() => null);
  });
  const { unknown } = handBack.save;

  function onAction({ id: action, step: rules }: OfferedAction<CustomerReturn, CustomerReturnAction>, one: CustomerReturn) {
    if (action === 'hand-back') {
      step.clear();
      return handBack.open();
    }
    if (rules) void step.take(one, { id: action, rules, send: (headers) => (action === 'post' ? postCustomerReturn : cancelCustomerReturn)(one.id, headers) });
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this return"
        record={{ kind: 'customer-return', id }}
        head={({ returnNumber, status, customer, totalValue }) => ({ title: returnNumber, statuses: [documentStatus('customer-return', status)], who: customer?.customerName, amount: formatCurrency(totalValue) })}
        // While it is not known whether money was recorded, that is asked about in place of the button.
        actions={unknown ? withoutAction(can, 'hand-back') : can}
        onAction={onAction}
        step={step}
        notes={
          unknown && !handBack.isOpen ? (
            <>
              <Muted>{`Money handed back: ${formatCurrency(unknown.body.amount)} · ${methodLabel(unknown.body.method)}`}</Muted>
              <UnknownSavePanel save={handBack.save} what="refund" />
            </>
          ) : null
        }
      >
        {(one) => {
          const { invoice, customer, creditNote, refunds } = one;
          return (
            <>
              <Section>
                <DetailField label="Date" value={formatDate(one.returnDate)} />
                <DetailField label="Shop" value={shops.data?.find((shop) => shop.id === one.shopId)?.shopName ?? '—'} />
                {one.reason ? <DetailField label="Reason" value={one.reason} /> : null}
                {one.remarks ? <DetailField label="Remarks" value={one.remarks} /> : null}
                {one.postedAt ? <DetailField label="Posted" value={instantText(one.postedAt)} /> : null}
                {one.noGstReversed ? <Words tone="muted">No GST is reversed on this return.</Words> : null}
              </Section>

              <Section title={`Items (${one.items.length})`}>
                {one.items.map((item, index) => (
                  <Item key={item.id} first={index === 0}>
                    <Words tone="strong">{[item.productCode, item.description].filter(Boolean).join(' — ') || 'Item'}</Words>
                    <Words tone="muted">{`${item.quantity} ${item.uom} × ${formatCurrency(item.unitPrice)} · ${conditionOf(item.condition)}`}</Words>
                    <DetailField label="Value" value={formatCurrency(item.lineValue)} />
                  </Item>
                ))}
              </Section>

              {creditNote ? (
                <Section title="Credit">
                  <DetailField label="Settled on invoices" value={formatCurrency(one.setAgainstBills)} />
                  {one.handedBack > 0 ? <DetailField label="Handed back" value={formatCurrency(one.handedBack)} /> : null}
                  <DetailField label="Still to use" value={formatCurrency(Math.max(0, creditNote.amount - creditNote.appliedAmt))} />
                </Section>
              ) : null}
              {refunds.length > 0 ? (
                <Section title="Money handed back">
                  {refunds.map((refund) => <DetailField key={refund.id} label={`${formatDate(refund.refundDate)} · ${methodLabel(refund.method)}`} value={formatCurrency(refund.amount)} />)}
                </Section>
              ) : null}

              {creditNote ? <OpenCard title={`${creditNote.creditNumber} · ${formatCurrency(creditNote.amount)}`} about="The credit it gave" statuses={[documentStatus('credit-note', creditNote.status)]} hint="Opens the credit note" onPress={() => router.push(`/credit-notes/${creditNote.id}` as Href)} /> : null}
              {invoice ? <OpenCard title={invoice.invoiceNumber} about="The bill these goods were sold on" hint="Opens the bill" onPress={() => router.push(`/invoices/${invoice.id}` as Href)} /> : null}
              {customer && now.sees('customers') ? <OpenCard title={customer.customerName} about={customer.customerCode ?? 'Customer'} hint="Opens the customer" onPress={() => router.push(`/customers/${customer.id}` as Href)} /> : null}
            </>
          );
        }}
      </RecordPage>
      {record && handBack.isOpen ? <HandBackSheet returnNumber={record.returnNumber} shopId={record.shopId} most={record.canHandBack} handBack={handBack} /> : null}
    </PermissionGate>
  );
}
