import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { InvoiceFieldsSheet } from '@/components/InvoiceFieldsSheet';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { RefusalText } from '@/components/RefusalText';
import { SectionHeader } from '@/components/SectionHeader';
import { SerialLineButton } from '@/components/SerialLineButton';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useMakeInvoice } from '@/hooks/use-invoice-from';
import { cancelSalesOrder, closeSalesOrderShort, confirmSalesOrder, deleteSalesOrder, fulfilSalesOrder, readSalesOrder, useRefreshSalesOrders, useSalesOrder, type SalesOrder, type SalesOrderItem } from '@/hooks/use-sales-orders';
import { useSerialsOn } from '@/hooks/use-serials';
import { useStep } from '@/hooks/use-step';
import { formatCurrency, formatDate } from '@/lib/format';
import { isOffered, withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { cancelHint, fulfilledWith, leftToShip, SALES_ORDER_ACTIONS, type SalesOrderAction } from '@/lib/kit/actions/sales-order';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf, whatsAppOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { soKeys } from '@/lib/query-keys';
import { serialProblem } from '@/lib/serials';
import { useAuthStore } from '@/store/authStore';

const nameOf = ({ product }: SalesOrderItem) => product?.description ?? 'Item';

const billText = ({ totalValue }: SalesOrder) => `The bill is made for ${formatCurrency(totalValue)}. Its lines, prices and GST are copied from the order.`;

/** One sales order: change or confirm it, deliver or fulfill it, bill it, or end it. */
export default function SalesOrderScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useSalesOrder(id);
  const order = query.data;
  const refreshOrders = useRefreshSalesOrders();
  const step = useStep<SalesOrder>({ record: order, reread: () => rereadRecord(queryClient, soKeys.detail(id), () => readSalesOrder(id)), onChanged: refreshOrders });
  const invoice = useMakeInvoice('so', id, order?.invoices?.length ?? 0);
  const can = useActions(SALES_ORDER_ACTIONS, order);
  const context = useActionContext();
  const { own } = useCompanyFields('sales');

  // Goods that leave from the order itself: serial-numbered ones are named as they go.
  const serialsOn = useSerialsOn();
  const [serials, setSerials] = useState<Record<string, string[]>>({});
  const toName = serialsOn && isOffered(can, 'fulfil') ? (order?.items ?? []).filter((item) => item.product?.isSerialised && leftToShip(item) > 0) : [];

  async function fulfil(now: SalesOrder, rules: NonNullable<OfferedAction<SalesOrder>['step']>) {
    // Every line is checked first: the server ships them one at a time.
    const problem = toName.map((item) => serialProblem(nameOf(item), leftToShip(item), serials[item.id] ?? [])).find(Boolean);
    if (problem) return step.refuse(problem);
    const named = toName.map((item) => ({ itemId: item.id, serialNumbers: serials[item.id] ?? [] }));
    const { end } = await step.take(now, { id: 'fulfil', rules: { ...rules, stands: fulfilledWith(named) }, send: (headers) => fulfilSalesOrder(now.id, named, headers) });
    if (end === 'done') setSerials({});
  }

  function leave(_result: unknown, isHere: boolean) {
    if (!isHere) return;
    if (router.canGoBack()) router.back();
    else router.replace('/sales-orders' as Href);
  }

  function onAction({ id: action, step: rules }: OfferedAction<SalesOrder, SalesOrderAction>, now: SalesOrder) {
    invoice.save.clearRefusal();
    if (action === 'change') return router.push(`/sales-orders/edit?id=${now.id}` as Href);
    if (action === 'deliver') return router.push(`/delivery-notes/new?orderId=${now.id}` as Href);
    if (action === 'invoice' && now.customerId) {
      step.clear();
      return void invoice.begin({ shopId: now.shopId, customerId: now.customerId, salesOrderId: now.id }, { title: `Make the bill for ${now.soNumber}?`, message: billText(now) });
    }
    if (!rules) return;
    if (action === 'fulfil') return void fulfil(now, rules);
    if (action === 'confirm') return void step.take(now, { id: action, rules, send: (headers) => confirmSalesOrder(now.id, headers) });
    if (action === 'cancel') return void step.take(now, { id: action, rules, send: (headers) => cancelSalesOrder(now.id, headers) });
    if (action === 'close-short') return void step.take(now, { id: action, rules, send: (headers) => closeSalesOrderShort(now.id, headers) });
    return void step.take(now, { id: action, rules, send: (headers) => deleteSalesOrder(now.id, headers), onDone: leave });
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this sales order"
        record={{ kind: 'sales-order', id }}
        head={({ soNumber, status, customer, totalValue }) => ({ title: soNumber, statuses: [documentStatus('sales-order', status)], who: customer?.customerName, amount: formatCurrency(totalValue) })}
        // While it is not known whether the bill was made, that is asked about in place of the button.
        actions={invoice.save.unknown ? withoutAction(can, 'invoice') : can}
        onAction={onAction}
        step={step}
        busyAction={invoice.save.busy ? 'invoice' : null}
        notes={invoice.save.unknown ? <UnknownSavePanel save={invoice.save} what="bill" /> : invoice.save.refusal ? <RefusalText refusal={invoice.save.refusal} /> : null}
        instead={order ? cancelHint(order, context) : null}
        handOver={({ id: documentId, soNumber: number, status, updatedAt, customerId, customer }) => {
          // The shared walk-in customer has no number of the buyer's to send to.
          const isNamed = customerId !== null && customer?.customerCode !== WALK_IN_CUSTOMER_CODE;
          return {
            paper: paperOf('sales-order', { id: documentId, number, status, version: updatedAt ?? status }, (permission) => hasPermission(user, permission)),
            whatsapp: { kind: 'sales-order', documentId, customerId: isNamed ? customerId : null, sendable: isNamed && whatsAppOf('sales-order', status) !== null },
          };
        }}
      >
        {({ orderDate, expectedDate, shop, remarks, items, shopId, customFields, deliveryNotes = [], invoices = [] }) => (
          <>
            <Section>
              <DetailField label="Order date" value={formatDate(orderDate)} />
              {expectedDate ? <DetailField label="Delivery date" value={formatDate(expectedDate)} /> : null}
              <DetailField label="Shop" value={shop?.shopName} />
              {remarks ? <DetailField label="Remarks" value={remarks} /> : null}
            </Section>
            <CompanyFieldValues own={own} stored={customFields} />

            <Section title={`Lines (${items.length})`}>
              {items.map((item, index) => (
                <Item key={item.id} first={index === 0}>
                  <Words tone="strong">{nameOf(item)}</Words>
                  <Words tone="muted">{[item.product?.productCode, `${item.quantity}${item.uom ? ` ${item.uom}` : ''} × ${formatCurrency(item.unitPrice)}`].filter(Boolean).join(' · ')}</Words>
                  <DetailField label="Value" value={formatCurrency(item.lineValue)} />
                  {item.shippedQty ? <DetailField label="Shipped" value={`${item.shippedQty} of ${item.quantity}`} /> : null}
                  {toName.includes(item) ? (
                    <SerialLineButton
                      label={nameOf(item)}
                      quantity={leftToShip(item)}
                      mode="out"
                      productId={item.productId}
                      shopId={shopId}
                      value={serials[item.id] ?? []}
                      disabled={step.busy !== null}
                      onChange={(value) => setSerials((all) => ({ ...all, [item.id]: value }))}
                    />
                  ) : null}
                </Item>
              ))}
            </Section>

            {deliveryNotes.length > 0 ? <SectionHeader title="Delivery notes" count={deliveryNotes.length} icon="cube-outline" /> : null}
            {deliveryNotes.map((note) => (
              <OpenCard key={note.id} title={note.dnNumber} statuses={[documentStatus('delivery-note', note.status)]} hint="Opens the delivery note" onPress={() => router.push(`/delivery-notes/${note.id}` as Href)} />
            ))}
            {invoices.length > 0 ? <SectionHeader title="Bills" count={invoices.length} icon="receipt-outline" /> : null}
            {invoices.map((one) => (
              <OpenCard key={one.id} title={one.invoiceNumber} statuses={[documentStatus('invoice', one.status)]} hint="Opens the bill" onPress={() => router.push(`/invoices/${one.id}` as Href)} />
            ))}
          </>
        )}
      </RecordPage>
      {invoice.isAsking && order?.customerId ? (
        <InvoiceFieldsSheet title={`Make the bill for ${order.soNumber}?`} text={billText(order)} from={{ shopId: order.shopId, customerId: order.customerId, salesOrderId: order.id }} invoice={invoice} />
      ) : null}
    </PermissionGate>
  );
}
