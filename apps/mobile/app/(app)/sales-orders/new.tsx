import { useEffect } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerField } from '@/components/forms/CustomerField';
import { OrderFields } from '@/components/forms/OrderFields';
import { MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { EmptyState, Screen, Subtitle } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { useCustomer } from '@/hooks/use-customers';
import { useLinePrices } from '@/hooks/use-line-prices';
import { useSaleTotals } from '@/hooks/use-sale-totals';
import { postSalesOrder, useRefreshSalesOrders, type OrderPreview, type SalesOrder } from '@/hooks/use-sales-orders';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { pickedCustomer } from '@/lib/customer-choice';
import { emptyOrder, isEmptyOrder, orderCore, orderExtras, orderProblems, withCustomer, type OrderBody, type OrderForm } from '@/lib/documents/order-form';
import { SALE_LINE_MARKS } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { lineMarks } from '@/lib/kit/marks';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Sales › New sales order: products in, the server's prices, GST and totals out, saved once as a draft. */
export default function NewSalesOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const scope = useShopScope();
  const refreshOrders = useRefreshSalesOrders();
  const company = useCompanyFields('sales');

  const form = useCreateForm<OrderForm, OrderBody, SalesOrder>({
    form: 'sales-order-new',
    start: () => emptyOrder(scope.shopId, companyToday()),
    isEmpty: isEmptyOrder,
    send: postSalesOrder,
    route: (id) => `/sales-orders/${id}` as Href,
    what: 'order',
    saved: (order) => (order ? `Order ${order.soNumber} saved as a draft` : 'Order saved as a draft'),
    onSaved: refreshOrders,
    company,
    names: { items: 'lines', customerId: 'customer', customFields: 'own' },
    lines: { lines: SALE_LINE_MARKS },
    groups: ['own'],
  });
  const { shopId, customer, orderDate, lines, own } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked, isGiven: Boolean(customer?.shopId) }, (id) => form.fillOver({ shopId: id }));

  // Opened from a customer's page: that customer, unless something is in the form already.
  const { data: linked } = useCustomer(params.customerId ?? '');
  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && linked) fill(withCustomer(pickedCustomer(linked)));
  }, [isFresh, linked, fill]);

  // A line with no typed price is priced by the server for this customer (price lists).
  const priced = useLinePrices({ customerId: customer?.id, shopId: shopId || undefined, date: orderDate, lines });
  const extras = orderExtras(form.values);
  const wrong = { ...orderProblems({ ...form.values, lines: priced.ready ? priced.lines : lines }, priced.ready), ...companyProblems(company, 'sales', extras, { own }) };
  const isComplete = Object.keys(wrong).length === 0;
  const core = priced.ready ? orderCore({ ...form.values, lines: priced.lines }) : null;
  const totals = useSaleTotals<OrderPreview>('/sales-orders/preview', { body: core, isComplete, priced, offline: 'You’re offline. The order is kept on this phone until you’re connected.' });

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make sales orders in this workspace." />
      </Screen>
    );
  }

  async function save() {
    // What is missing is marked in the form, all of it at once.
    if (!isComplete) return form.mark(wrong);
    if (!core || !totals.isCurrent || !totals.data || !customer) return;
    const isSure = await confirmAction({ title: 'Save this order?', message: `${formatMoney(Number(totals.data.totals.totalValue))} for ${customer.customerName}, as a draft to confirm.`, confirmLabel: 'Save order' });
    if (isSure) await form.submit({ ...core, ...extras, ...ownBody(company.own, own) });
  }

  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} {...totals.foot} label="Save order" onSave={() => void save()} />}>
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          {/* The order is made in the shop of its customer. */}
          <ShopChips shops={scope.shops} value={shopId} onChange={form.field('shopId').onChange} disabled={form.locked || Boolean(customer?.shopId)} />
        </MarkedGroup>
      ) : null}

      <CustomerField what="order" customer={customer} shopId={shopId} disabled={form.locked} error={form.field('customer').error} onPick={(picked) => form.set(withCustomer(picked))} onClear={() => form.set({ customer: null })} />

      <OrderFields
        company={company}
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
        {totals.data ? (
          <>
            <Subtitle>Totals</Subtitle>
            <ServerTotalsCard {...totals.data} stale={!totals.isCurrent} />
          </>
        ) : null}
      </OrderFields>
    </FormPage>
  );
}
