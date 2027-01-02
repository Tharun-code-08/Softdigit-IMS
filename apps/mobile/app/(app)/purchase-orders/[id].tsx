import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { cancelPurchaseOrder, confirmPurchaseOrder, emailPurchaseOrder, readPurchaseOrder, usePurchaseOrder, useRefreshPurchaseOrders, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useStep } from '@/hooks/use-step';
import { isServiceLine, purchaseOrderEntry } from '@/lib/documents/purchase-order-edit';
import { formatDate, formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { changeHint, CONFIRM_ORDER, EMAIL_ORDER, isCommitted, PURCHASE_ORDER_ACTIONS, type PurchaseOrderAction } from '@/lib/kit/actions/purchase-order';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { parsePoRemarks } from '@/lib/po-document';
import { cameByProduct, deliveryTermsText, lineAmounts, savedOrderTotals } from '@/lib/po-form';
import { emailedWords, takeSending } from '@/lib/purchase-order-actions';
import { poKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** One purchase order: confirm it, send it to the supplier, receive goods against it, change it while it is a draft, or cancel it. */
export default function PurchaseOrderScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = usePurchaseOrder(id);
  const order = query.data;
  const company = useCompanyFields('purchase-orders');
  const refreshOrders = useRefreshPurchaseOrders();
  const step = useStep<PurchaseOrder>({ record: order, reread: () => rereadRecord(queryClient, poKeys.detail(id), () => readPurchaseOrder(id)), onChanged: refreshOrders });
  const can = useActions(PURCHASE_ORDER_ACTIONS, order);
  const [cancelling, setCancelling] = useState<OfferedAction<PurchaseOrder>['step'] | null>(null);

  const { take } = step;
  const confirm = (now: PurchaseOrder, rules: typeof CONFIRM_ORDER) => take(now, { id: 'confirm', rules, send: (headers) => confirmPurchaseOrder(now.id, headers) });
  const email = (now: PurchaseOrder, rules: typeof EMAIL_ORDER) => take(now, { id: 'email', rules, send: (headers) => emailPurchaseOrder(now.id, headers), said: emailedWords });

  // "Save and send" in the form of a new order, which has asked about both steps at once. What became of each stands here.
  const isToSend = useRef(false);
  useEffect(() => {
    if (takeSending(id)) isToSend.current = true;
  }, [id]);
  useEffect(() => {
    if (!order || !isToSend.current) return;
    isToSend.current = false;
    void confirm(order, { ...CONFIRM_ORDER, ask: undefined }).then(({ end }) => (end === 'done' ? email(order, { ...EMAIL_ORDER, ask: undefined }) : undefined));
    // Once, as soon as the order is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  function onAction({ id: action, step: rules }: OfferedAction<PurchaseOrder, PurchaseOrderAction>, now: PurchaseOrder) {
    if (action === 'change') return router.push(`/purchase-orders/edit?id=${now.id}` as Href);
    if (action === 'receive') return router.push(`/goods-receipts/new?poId=${now.id}` as Href);
    if (action === 'confirm') return void confirm(now, CONFIRM_ORDER);
    if (action === 'email') return void email(now, EMAIL_ORDER);
    step.clear();
    setCancelling(rules ?? null);
  }

  return (
    <PermissionGate permission="purchase_order:read">
      <RecordPage
        query={query}
        about="this purchase order"
        record={{ kind: 'purchase-order', id }}
        head={(po) => ({
          title: po.poNumber,
          statuses: [documentStatus('purchase-order', po.lifecycleStatus)],
          who: po.oneTimeSupplierName ?? po.supplier,
          amount: formatMoney(totalsOf(po).grossTotal, po.currency),
        })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={order && hasPermission(user, 'purchase_order:create') ? changeHint(order) : null}
        handOver={({ id: documentId, poNumber: number, status, updatedAt }) => ({ paper: paperOf('purchase-order', { id: documentId, number, status, version: updatedAt }, (permission) => hasPermission(user, permission)) })}
      >
        {(po) => (
          <>
            <Details po={po} />
            <Lines po={po} />
            <CompanyFieldValues own={company.own} stored={po.customFields} />
            <Received po={po} />
            <AuditInfo createdAt={po.createdAt} updatedAt={po.updatedAt} />
          </>
        )}
      </RecordPage>
      {order && cancelling ? (
        <StepSheet
          title={`Cancel ${order.poNumber}?`}
          text="No goods can be received against it then. This can’t be undone."
          warning={isCommitted(order) ? 'The supplier is not told: tell them yourself.' : undefined}
          reason={{ hint: 'It is kept with the order.' }}
          isDanger
          confirmLabel="Cancel purchase order"
          step={step}
          onConfirm={(reason) => take(order, { id: 'cancel', rules: { ...cancelling, isFresh: isCommitted(order) }, send: (headers) => cancelPurchaseOrder(order.id, reason, headers) })}
          onClose={() => setCancelling(null)}
        />
      ) : null}
    </PermissionGate>
  );
}

const totalsOf = ({ items, remarks, totalValue }: PurchaseOrder) => savedOrderTotals(items, parsePoRemarks(remarks).document, totalValue);

/** The web keeps payment terms, shipping and the like inside the remarks: they are shown, and not the raw text. */
function Details({ po }: { po: PurchaseOrder }) {
  const { humanRemarks, document } = parsePoRemarks(po.remarks);
  const facts: [string, string | null | undefined][] = [
    ['One-time supplier', po.oneTimeSupplierName ? [po.oneTimeSupplierPhone, po.oneTimeSupplierEmail].filter(Boolean).join(' · ') : null],
    ['Shop', po.shop?.shopName],
    ['Delivery address', document.shipToAddress],
    ['Order date', formatDate(po.poDate)],
    ['Payment terms', document.paymentTerms],
    ['Requested by', document.requisitioner],
    ['Department', document.department],
    ['Ship via', document.shipVia],
    ['Delivery terms', deliveryTermsText(document.fob)],
    ['Shipping terms', document.shippingTerms],
    ['Remarks', humanRemarks],
  ];
  return <Section>{facts.map(([label, value]) => (value ? <DetailField key={label} label={label} value={value} /> : null))}</Section>;
}

/** The lines as they were ordered, in their own unit, and the sums of the order. */
function Lines({ po }: { po: PurchaseOrder }) {
  const { subtotal, taxTotal, shippingAmount, grossTotal } = totalsOf(po);
  const { lines, pricesIncludeTax } = purchaseOrderEntry(po, {});
  const money = (value: number) => formatMoney(value, po.currency);
  return (
    <>
      <Section title={`Items (${lines.length})`}>
        {lines.map((line, index) => {
          const item = po.items[index];
          const code = isServiceLine(item) ? 'Service' : item.product?.productCode;
          return (
            <Item key={line.key} first={index === 0}>
              <Words tone="strong">{line.lineDescription || line.label}</Words>
              <Words tone="muted">{[code, `${line.orderQty}${line.uom ? ` ${line.uom}` : ''} × ${money(Number(line.rate))}`, `GST ${line.taxPercent || 0}%`].filter(Boolean).join(' · ')}</Words>
              <DetailField label="Line total" value={money(lineAmounts(line, pricesIncludeTax).lineTotal)} />
            </Item>
          );
        })}
      </Section>
      <Section>
        <DetailField label="Before GST" value={money(subtotal)} />
        <DetailField label="GST" value={money(taxTotal)} />
        {shippingAmount > 0 ? <DetailField label="Shipping" value={money(shippingAmount)} /> : null}
        <DetailField label="Total" value={money(grossTotal)} />
      </Section>
    </>
  );
}

/** How much of each product has come. */
function Received({ po: { receiptProgress = [], items } }: { po: PurchaseOrder }) {
  if (receiptProgress.length === 0) return null;
  const nameOf = (productId: string, code?: string) => {
    const item = items.find((one) => one.productId === productId);
    return item && isServiceLine(item) ? 'Service lines' : (item?.product?.description ?? code ?? 'Item');
  };
  return (
    <Section title="What has come">
      {cameByProduct(receiptProgress).map(({ productId, productCode, ordered, received, toCome }, index) => (
        <Item key={productId} first={index === 0}>
          <Words tone="strong">{nameOf(productId, productCode)}</Words>
          <Words tone="muted">{`${received} of ${ordered} received${toCome > 0 ? `, ${toCome} to come` : ''}`}</Words>
        </Item>
      ))}
    </Section>
  );
}
