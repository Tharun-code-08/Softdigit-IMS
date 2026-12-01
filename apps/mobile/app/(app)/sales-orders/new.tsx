import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DateField } from '@/components/DateField';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateSalesOrder, type OrderBody } from '@/hooks/use-sales-orders';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import { useCustomer } from '@/hooks/use-master-data';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { orderItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type OrderPreview = { lines: ServerLine[]; totals: ServerTotals; placeOfSupply: string | null; pricesIncludeTax: boolean };

type PickedCustomer = { id: string; customerName: string; customerCode?: string | null };

type Draft = {
  shopId: string;
  customer: PickedCustomer | null;
  orderDate: string;
  lines: SaleLineDraft[];
  /** One key per order, kept until the server answers a save. */
  key: string;
  /** A save got no answer: the order may exist. The form is held until saving again is answered. */
  unconfirmed: boolean;
};

const freshDraft = (shopId: string): Draft => ({ shopId, customer: null, orderDate: localDateString(), lines: [], key: newDocumentKey('so'), unconfirmed: false });

/** Sales › New sales order (mobile 3.2, R1): products in, the server's prices, GST and totals out, saved once as a draft. */
export default function NewSalesOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  useSoleShop(shops, draft.shopId, (shopId) => set({ shopId }));
  const lineSeq = useRef(0);
  const create = useCreateSalesOrder();

  const drafts = useFormDraft<Draft>({
    key: draftKey('sales-order-new', user?.id),
    value: draft,
    isEmpty: (d) => !d.customer && d.lines.length === 0,
    restore: (d) => setDraft(d),
  });

  // Opened from a customer's page: that customer, unless a draft was restored.
  const linked = useCustomer(params.customerId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.customer || !linked.data) return;
    const c = linked.data;
    set({ customer: { id: c.id, customerName: c.customerName, customerCode: c.customerCode }, ...(c.shop?.id && !isShopOnlyUser(user) ? { shopId: c.shop.id } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, linked.data]);

  const items = orderItems(draft.lines);
  const body: OrderBody | null =
    draft.shopId && draft.customer && items.items ? { shopId: draft.shopId, customerId: draft.customer.id, orderDate: draft.orderDate, items: items.items } : null;
  const preview = useDocumentPreview<OrderPreview>('/sales-orders/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !draft.unconfirmed && !create.isPending;

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make sales orders in this workspace." />
      </Screen>
    );
  }

  async function save() {
    if (!body || !preview.data) return;
    if (!online) {
      Alert.alert('You’re offline', 'Orders are saved only while connected, so the server can price them and work out the GST. Your order is kept on this phone.');
      return;
    }
    try {
      const order = await create.mutateAsync({ key: draft.key, body });
      await drafts.clear();
      setDraft(freshDraft(draft.shopId));
      showToast(`Order ${order.soNumber} saved as a draft`);
      router.replace(`/sales-orders/${order.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the order was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  function confirmSave() {
    if (!preview.data || !draft.customer) return;
    if (draft.unconfirmed) return void save();
    Alert.alert('Save order?', `${formatMoney(Number(preview.data.totals.totalValue))} for ${draft.customer.customerName}, as a draft to confirm.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save() },
    ]);
  }

  function startOver() {
    Alert.alert('Start a new order?', 'If the last save did reach the server, that order stays in Sales orders. Check there before making it again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Start over',
        style: 'destructive',
        onPress: () => {
          void drafts.clear();
          setDraft(freshDraft(draft.shopId));
        },
      },
    ]);
  }

  const reason = !online
    ? 'You’re offline. The order is kept on this phone until you’re connected.'
    : !draft.customer
      ? 'Choose the customer.'
      : items.problem
        ? items.problem
        : preview.isError
          ? getApiErrorMessage(preview.error)
          : !current
            ? 'Working out the totals…'
            : null;

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.warningTitle}>Save not confirmed</Text>
              <Muted>The last save got no answer, so the order may already exist. Save again to check: the server returns it instead of making a second one.</Muted>
              <Button label="Start a new order instead" variant="ghost" size="sm" onPress={startOver} />
            </Card>
          ) : null}

          {shops.length > 1 ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable} />
            </>
          ) : null}

          <Subtitle>Customer</Subtitle>
          {draft.customer ? (
            <Card>
              <Text style={styles.name}>{draft.customer.customerName}</Text>
              {draft.customer.customerCode ? <Muted>{draft.customer.customerCode}</Muted> : null}
              {editable ? <Button label="Change customer" variant="secondary" size="sm" onPress={() => set({ customer: null })} /> : null}
            </Card>
          ) : (
            <CustomerPicker
              onPick={(c) => set({ customer: { id: c.id, customerName: c.customerName, customerCode: c.customerCode }, ...(c.shop?.id && !isShopOnlyUser(user) ? { shopId: c.shop.id } : {}) })}
            />
          )}

          <DateField label="Order date" value={draft.orderDate} onChange={(orderDate) => editable && set({ orderDate })} />

          <SaleLinesEditor
            lines={draft.lines}
            onChange={(lines) => set({ lines })}
            shopId={draft.shopId || undefined}
            editable={editable}
            freeLines={false}
            newKey={() => `free-${Date.now()}-${(lineSeq.current += 1)}`}
          />

          {preview.data && body ? (
            <>
              <Subtitle>Totals</Subtitle>
              <ServerTotalsCard
                lines={preview.data.lines}
                totals={preview.data.totals}
                placeOfSupply={preview.data.placeOfSupply}
                pricesIncludeTax={preview.data.pricesIncludeTax}
                stale={!current}
              />
            </>
          ) : null}

          <View style={styles.save}>
            {reason ? <Muted style={preview.isError ? styles.problem : undefined}>{reason}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save order'} onPress={confirmSave} loading={create.isPending} disabled={!!reason || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  warningTitle: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.xs },
  problem: { color: colors.danger },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
