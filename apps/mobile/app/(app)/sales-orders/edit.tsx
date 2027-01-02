import { useRef } from 'react';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { EditGate } from '@/components/forms/EditGate';
import { OrderFields } from '@/components/forms/OrderFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { Subtitle } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useEditForm } from '@/hooks/use-edit-form';
import { useLinePrices } from '@/hooks/use-line-prices';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useSaleTotals } from '@/hooks/use-sale-totals';
import { patchSalesOrder, readSalesOrder, useRefreshSalesOrders, useSalesOrder, type OrderPreview, type SalesOrder } from '@/hooks/use-sales-orders';
import { useShopScope } from '@/hooks/use-shop-scope';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { changedLineProblems, orderEdit, orderIsOver, orderPatch, previewOfChange, sameOrderLines, withSentPrices, type OrderEdit } from '@/lib/documents/edit-draft';
import { SALE_LINE_MARKS, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { formatCurrency } from '@/lib/format';
import { isOffered } from '@/lib/kit/actions';
import { SALES_ORDER_ACTIONS } from '@/lib/kit/actions/sales-order';
import { sendOver, type EditChange, type Opened } from '@/lib/kit/edit-rules';
import { lineMarks } from '@/lib/kit/marks';
import { joinedAnswers, sameAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { rereadRecord } from '@/lib/kit/reread';
import { isGuestHouse } from '@/lib/pos/till';
import { soKeys } from '@/lib/query-keys';

const formOf = (id: string) => `sales-order-edit:${id}`;
const openedOrder = (order: SalesOrder): Opened<OrderEdit> => ({ version: order.updatedAt ?? '', values: orderEdit(order) });
const LABELS = { orderDate: 'Order date', expectedDate: 'Delivery date', remarks: 'Remarks', lines: 'Items', own: 'Additional fields' };

/** Changes a draft order. What is not on the form, such as the GST of a line, stays as it was saved. */
export default function ChangeSalesOrderScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useSalesOrder(id, { isAnew: true });
  const can = useActions(SALES_ORDER_ACTIONS, query.data);
  return (
    <PermissionGate permission="shop:write">
      <EditGate query={query} about="this sales order" form={formOf(id)} whyOver={orderIsOver} isOffered={isOffered(can, 'change')}>
        {(order) => <ChangeOrder order={order} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeOrder({ order }: { order: SalesOrder }) {
  const { id, soNumber, shopId, shop, customerId, customer, totalValue, customFields = null } = order;
  const queryClient = useQueryClient();
  const refreshOrders = useRefreshSalesOrders();
  const company = useCompanyFields('sales');
  const { shops } = useShopScope();
  const isFine = isGuestHouse(useMobileConfig({ passive: true }).data);
  /** The lines as they were sent last, with the prices that the server had given them. */
  const sent = useRef<SaleLineDraft[]>([]);

  async function read(): Promise<Opened<OrderEdit>> {
    const now = await rereadRecord(queryClient, soKeys.detail(id), () => readSalesOrder(id));
    if (!now) throw new Error('This order is no longer there.');
    return openedOrder(now);
  }

  const form = useEditForm<OrderEdit>({
    form: formOf(id),
    opened: openedOrder(order),
    read,
    send: (change) => sendOver(change, { read, patch: (headers) => patchSalesOrder(id, bodyOf(change, withSentPrices(change.values.lines, sent.current)), headers) }),
    what: 'order',
    saved: 'Order changed',
    onSaved: () => {
      refreshOrders();
      void queryClient.invalidateQueries({ queryKey: soKeys.detail(id) });
    },
    route: `/sales-orders/${id}` as Href,
    labels: LABELS,
    company,
    names: { items: 'lines', customFields: 'own' },
    lines: { lines: SALE_LINE_MARKS },
    groups: ['own'],
    same: { own: sameAnswers },
    joins: { own: joinedAnswers },
    stands: { own: sameAnswers, lines: (typed, now) => sameOrderLines(withSentPrices(typed, sent.current), now, isFine) },
  });
  const { values, typed, opened } = form;

  /** Only what was changed. */
  function bodyOf({ typed: changed, values: all, opened: before }: EditChange<OrderEdit>, lines: SaleLineDraft[]) {
    return { ...orderPatch({ ...changed, ...(changed.lines ? { lines } : {}) }), ...ownBody(company.own, touchedAnswers(before.values.own, all.own), customFields) };
  }

  const priced = useLinePrices({ customerId: customerId ?? undefined, shopId, date: values.orderDate, lines: values.lines });
  const lines = priced.ready ? priced.lines : values.lines;
  const body = bodyOf(form, lines);
  const wrongLines = changedLineProblems(typed.lines && lines, priced.ready);
  const wrong = {
    ...(values.orderDate ? {} : { orderDate: 'Choose a date' }),
    ...wrongLines,
    // The server asks for every field of the company's own at each save.
    ...companyProblems(company, 'sales', body, { own: touchedAnswers(opened.values.own, values.own), stored: customFields }),
  };
  const isComplete = Object.keys(wrong).length === 0;
  const canPreview = priced.ready && Object.keys(wrongLines).length === 0;
  const totals = useSaleTotals<OrderPreview>(`/sales-orders/${id}/preview`, { body: canPreview ? previewOfChange(body) : null, isComplete, priced, offline: 'You’re offline. Your changes are kept on this phone.' });

  async function save() {
    if (!isComplete) return form.mark(wrong);
    sent.current = lines;
    await form.submit();
  }

  return (
    <>
      <Stack.Screen options={{ title: `Change ${soNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} {...totals.foot} label="Save changes" onSave={() => void save()} />}>
        <Section title={customer?.customerName ?? 'Customer'}>
          {shops.length > 1 ? <DetailField label="Shop" value={shop?.shopName} /> : null}
          <Words tone="muted">To bill somebody else, delete this draft and make a new one.</Words>
        </Section>
        <OrderFields
          company={company}
          stored={customFields}
          shopId={shopId}
          rates={priced.rates}
          orderDate={form.field('orderDate')}
          expectedDate={form.field('expectedDate')}
          lines={form.field('lines')}
          lineErrors={(index) => ({ ...lineMarks(totals.marks, 'lines', index), ...form.lineErrors('lines')(index) })}
          remarks={form.field('remarks')}
          own={form.field('own')}
          ownErrors={form.groupErrors('own')}
        >
          <Subtitle>Totals</Subtitle>
          {totals.data ? <ServerTotalsCard {...totals.data} stale={!totals.isCurrent} /> : <Section><DetailField label={typed.lines ? 'Total before this change' : 'Total'} value={formatCurrency(totalValue)} /></Section>}
        </OrderFields>
      </FormPage>
    </>
  );
}
