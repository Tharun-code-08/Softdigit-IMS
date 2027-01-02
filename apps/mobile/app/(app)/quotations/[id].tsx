import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { deleteQuotation, readQuotation, stepQuotation, useQuotation, useRefreshQuotations, type Quotation, type QuotationItem, type QuotationReply, type QuotationStepPath } from '@/hooks/use-quotations';
import { useStep } from '@/hooks/use-step';
import { wishText } from '@/lib/documents/quote-form';
import { formatDate, formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { isUnreachable, QUOTATION_ACTIONS, type QuotationAction } from '@/lib/kit/actions/sales-quotation';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf, whatsAppOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { quoteKeys } from '@/lib/query-keys';
import { sentWords } from '@/lib/quotation-actions';
import { useAuthStore } from '@/store/authStore';

/** How the server calls the steps. What is not here opens a page, or has a route of its own. */
const PATHS: Partial<Record<QuotationAction, QuotationStepPath>> = { send: 'send', resend: 'resend', agree: 'accept', 'agree-in-person': 'accept', cancel: 'cancel', convert: 'convert-to-sales-order' };

/** "2 BOX × ₹600.00": as it was entered. */
const quantityOf = ({ quantity, uom, unitPrice, entry }: QuotationItem) => (entry ? `${entry.quantity} ${entry.uom} × ${formatMoney(entry.rate)}` : `${quantity} ${uom} × ${formatMoney(unitPrice)}`);

/** One price quote: change it, send it to the customer, record that they agreed, turn it into an order, or end it. */
export default function QuotationScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const isReadOnly = useReadOnlyPlan();
  const query = useQuotation(id);
  const quote = query.data;
  const refreshQuotes = useRefreshQuotations();
  const step = useStep<Quotation>({ record: quote, reread: () => rereadRecord(queryClient, quoteKeys.detail(id), () => readQuotation(id)), onChanged: refreshQuotes });
  const can = useActions(QUOTATION_ACTIONS, quote);
  const canWrite = !isReadOnly && hasPermission(user, 'shop:write');

  function leave(_result: unknown, isHere: boolean) {
    if (!isHere) return;
    if (router.canGoBack()) router.back();
    else router.replace('/quotations' as Href);
  }

  /** Also when the answer got lost: then the quote, which was read again, names its order. */
  function openOrder(reply: QuotationReply | null, isHere: boolean) {
    const orderId = reply?.salesOrderId ?? queryClient.getQueryData<Quotation>(quoteKeys.detail(id))?.salesOrderId;
    if (isHere && orderId) router.push(`/sales-orders/${orderId}` as Href);
  }

  function onAction({ id: action, step: rules }: OfferedAction<Quotation, QuotationAction>, now: Quotation) {
    if (action === 'change' || action === 'reprice') return router.push(`/quotations/edit?id=${now.id}` as Href);
    if (!rules) return;
    if (action === 'delete') return void step.take(now, { id: action, rules, send: (headers) => deleteQuotation(now.id, headers), onDone: leave });
    const path = PATHS[action];
    if (!path) return;
    const isSending = action === 'send' || action === 'resend';
    void step.take<QuotationReply>(now, {
      id: action,
      rules,
      send: (headers) => stepQuotation(now.id, path, headers, action === 'agree-in-person' ? { agreedInPerson: true } : undefined),
      ...(isSending ? { said: (reply: QuotationReply) => sentWords(now.sendBy, reply) } : {}),
      ...(action === 'convert' ? { onDone: openOrder } : {}),
    });
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this price quote"
        record={{ kind: 'sales-quotation', id }}
        head={({ quoteNumber, status, customer, totalValue }) => ({ title: quoteNumber, statuses: [documentStatus('sales-quotation', status)], who: customer?.customerName, amount: formatMoney(totalValue) })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={quote && canWrite && isUnreachable(quote) ? 'Add the customer’s email or mobile number to send this quote.' : null}
        handOver={({ id: documentId, quoteNumber: number, status, updatedAt, customer }) => {
          // The shared walk-in customer has no number of the buyer's to send to.
          const isNamed = customer !== null && customer.customerCode !== WALK_IN_CUSTOMER_CODE;
          return {
            paper: paperOf('sales-quotation', { id: documentId, number, status, version: updatedAt ?? status }, (permission) => hasPermission(user, permission)),
            whatsapp: whatsAppOf('sales-quotation', status) ? { kind: 'sales-quotation', documentId, customerId: isNamed ? (customer?.id ?? null) : null, sendable: isNamed } : null,
          };
        }}
      >
        {(now) => {
          const wish = wishText(now, formatMoney);
          return (
            <>
              {wish ? (
                <Section warning>
                  <Words tone="strong">{wish}</Words>
                  {now.customerRequestNote ? <Words>{now.customerRequestNote}</Words> : null}
                </Section>
              ) : null}
              <Section>
                <DetailField label="Date" value={formatDate(now.quoteDate)} />
                {now.validUntil ? <DetailField label="Valid until" value={formatDate(now.validUntil)} /> : null}
                <DetailField label="Total (before GST)" value={formatMoney(now.totalValue)} />
                {now.remarks ? <DetailField label="Remarks" value={now.remarks} /> : null}
              </Section>

              <Section title={`Lines (${now.items.length})`}>
                {now.items.map((item, index) => (
                  <Item key={item.id} first={index === 0}>
                    <Words tone="strong">{item.product?.description ?? 'Item'}</Words>
                    <Words tone="muted">{[item.product?.productCode, quantityOf(item)].filter(Boolean).join(' · ')}</Words>
                    <DetailField label="Value" value={formatMoney(item.lineValue)} />
                  </Item>
                ))}
              </Section>

              {now.salesOrderId ? <OpenCard title="Its sales order" about="Made from this quote" hint="Opens the order" onPress={() => router.push(`/sales-orders/${now.salesOrderId}` as Href)} /> : null}
            </>
          );
        }}
      </RecordPage>
    </PermissionGate>
  );
}
