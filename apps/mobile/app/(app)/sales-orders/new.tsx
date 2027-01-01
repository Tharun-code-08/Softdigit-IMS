import { useEffect } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DayField, MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useCustomer } from '@/hooks/use-customers';
import { useDocumentPreview, type ServerLine, type ServerTotals } from '@/hooks/use-document-preview';
import { useLinePrices } from '@/hooks/use-line-prices';
import { postSalesOrder, useRefreshSalesOrders, type SalesOrder } from '@/hooks/use-sales-orders';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { pickedCustomer } from '@/lib/customer-choice';
import { emptyOrder, isEmptyOrder, orderBody, orderProblems, withCustomer, type OrderBody, type OrderForm } from '@/lib/documents/order-form';
import { SALE_LINE_MARKS } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

type OrderPreview = { lines: ServerLine[]; totals: ServerTotals; placeOfSupply: string | null; pricesIncludeTax: boolean };

/** Sales › New sales order: products in, the server's prices, GST and totals out, saved once as a draft. */
export default function NewSalesOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const refreshOrders = useRefreshSalesOrders();

  const form = useCreateForm<OrderForm, OrderBody, SalesOrder>({
    form: 'sales-order-new',
    start: () => emptyOrder(scope.shopId, companyToday()),
    isEmpty: isEmptyOrder,
    send: postSalesOrder,
    route: (id) => `/sales-orders/${id}` as Href,
    what: 'order',
    saved: (order) => (order ? `Order ${order.soNumber} saved as a draft` : 'Order saved as a draft'),
    onSaved: refreshOrders,
    names: { items: 'lines', customerId: 'customer' },
    lines: { lines: SALE_LINE_MARKS },
  });
  const { shopId, customer, orderDate, lines } = form.values;
  useSoleShop(scope.shops, shopId, (only) => form.fillOver({ shopId: only }));

  // Opened from a customer's page: that customer, unless something is in the form already.
  const { data: linked } = useCustomer(params.customerId ?? '');
  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && linked) fill(withCustomer(pickedCustomer(linked)));
  }, [isFresh, linked, fill]);

  // A line with no typed price is priced by the server for this customer (price lists).
  const priced = useLinePrices({ customerId: customer?.id, shopId: shopId || undefined, date: orderDate, lines });
  const wrong = orderProblems({ ...form.values, lines: priced.ready ? priced.lines : lines }, priced.ready);
  const isComplete = Object.keys(wrong).length === 0;
  const body = priced.ready ? orderBody({ ...form.values, lines: priced.lines }) : null;
  const preview = useDocumentPreview<OrderPreview>('/sales-orders/preview', body);
  const isCurrent = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const isRefused = preview.isError && preview.isOfNow;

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
    if (!body || !isCurrent || !preview.data || !customer) return;
    const isSure = await confirmAction({ title: 'Save this order?', message: `${formatMoney(Number(preview.data.totals.totalValue))} for ${customer.customerName}, as a draft to confirm.`, confirmLabel: 'Save order' });
    if (isSure) await form.submit(body);
  }

  /** What has to come first. What the person has to put right is no reason here: the button then shows it. */
  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. The order is kept on this phone until you’re connected.';
    if (!isComplete) return null;
    if (!priced.ready) return priced.problem ?? 'Getting the prices…';
    if (isRefused) return getApiErrorMessage(preview.error);
    return isCurrent ? null : 'Working out the totals…';
  }

  return (
    <FormPage
      form={form}
      hidesKeyboard
      foot={<SaveFooter {...form.foot} label="Save order" onSave={() => void save()} reason={waitsFor()} wrong={isComplete && Boolean(isRefused || priced.problem)} />}
    >
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          {/* The order is made in the shop of its customer. */}
          <ShopChips shops={scope.shops} value={shopId} onChange={form.field('shopId').onChange} disabled={form.locked || Boolean(customer?.shopId)} />
        </MarkedGroup>
      ) : null}

      <MarkedGroup error={form.field('customer').error}>
        <Subtitle>Customer</Subtitle>
        {customer ? (
          <Card>
            <Text style={styles.name}>{customer.customerName}</Text>
            <Muted>{[customer.customerCode, customer.shopName].filter(Boolean).join(' · ')}</Muted>
            {form.locked ? null : <Button label="Change customer" variant="secondary" size="sm" onPress={() => form.set({ customer: null })} />}
          </Card>
        ) : form.locked ? null : <CustomerPicker adds={{ shopId }} onPick={(picked) => form.set(withCustomer(pickedCustomer(picked)))} />}
      </MarkedGroup>

      <DayField label="Order date" {...form.field('orderDate')} />

      <MarkedGroup error={form.field('lines').error}>
        <SaleLinesEditor lines={lines} onChange={form.field('lines').onChange} shopId={shopId || undefined} editable={!form.locked} freeLines={false} rates={priced.rates} errors={form.lineErrors('lines')} />
      </MarkedGroup>

      {preview.data && body ? (
        <>
          <Subtitle>Totals</Subtitle>
          <ServerTotalsCard lines={preview.data.lines} totals={preview.data.totals} placeOfSupply={preview.data.placeOfSupply} pricesIncludeTax={preview.data.pricesIncludeTax} stale={!isCurrent} />
        </>
      ) : null}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
