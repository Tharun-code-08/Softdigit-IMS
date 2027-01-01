import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DateField } from '@/components/DateField';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useLinePrices } from '@/hooks/use-line-prices';
import { useCreateSalesOrder, type OrderBody, type SalesOrder } from '@/hooks/use-sales-orders';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import { useCustomer } from '@/hooks/use-master-data';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { pickedCustomer, type PickedCustomer } from '@/lib/customer-choice';
import { orderItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

type OrderPreview = { lines: ServerLine[]; totals: ServerTotals; placeOfSupply: string | null; pricesIncludeTax: boolean };

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = {
  key?: string;
  unconfirmed?: boolean;
  shopId: string;
  customer: PickedCustomer | null;
  orderDate: string;
  lines: SaleLineDraft[];
};

const freshDraft = (shopId: string): Draft => ({ shopId, customer: null, orderDate: localDateString(), lines: [] });

/** Sales › New sales order: products in, the server's prices, GST and totals out, saved once as a draft. */
export default function NewSalesOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const online = useIsOnline();
  const queryClient = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const lineSeq = useRef(0);
  const create = useCreateSalesOrder();

  const save = useSaveOnce<{ request: OrderBody; shown: Draft }, SalesOrder>({
    form: 'sales-order-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft((d) => freshDraft(d.shopId));
      showToast(saved.via === 'send' ? `Order ${saved.result.soNumber} saved as a draft` : 'Order saved as a draft');
      if (screenOpen()) router.replace(`/sales-orders/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };
  useSoleShop(shops, draft.shopId, (shopId) => set({ shopId }));

  const drafts = useFormDraft<Draft>({
    key: draftKey('sales-order-new', user),
    value: draft,
    isEmpty: (d) => !d.customer && d.lines.length === 0,
    restore: (d) => {
      setDraft(d);
      // A key that may hold an earlier version's save is only asked about, never sent again.
      if (!d.unconfirmed) save.adoptKey(d.key);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (save.unknown) setDraft(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  // Opened from a customer's page: that customer, unless a draft was restored.
  const linked = useCustomer(params.customerId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.customer || save.locked || !linked.data) return;
    const customer = pickedCustomer(linked.data);
    set({ customer, ...(customer.shopId && !isShopOnlyUser(user) ? { shopId: customer.shopId } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, save.locked, linked.data]);

  // A line with no typed price is priced by the server for this customer (price lists).
  const priced = useLinePrices({ customerId: draft.customer?.id, shopId: draft.shopId || undefined, date: draft.orderDate, lines: draft.lines });
  const items = orderItems(priced.lines);
  const body: OrderBody | null =
    priced.ready && draft.shopId && draft.customer && items.items ? { shopId: draft.shopId, customerId: draft.customer.id, orderDate: draft.orderDate, items: items.items } : null;
  const preview = useDocumentPreview<OrderPreview>('/sales-orders/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !save.locked && !draft.unconfirmed;

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make sales orders in this workspace." />
      </Screen>
    );
  }

  function confirmSave() {
    if (!body || !preview.data || !draft.customer) return;
    Alert.alert('Save order?', `${formatMoney(Number(preview.data.totals.totalValue))} for ${draft.customer.customerName}, as a draft to confirm.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save.submit({ request: body, shown: draft }) },
    ]);
  }

  const startOver = async () => {
    await drafts.clear();
    setDraft((d) => freshDraft(d.shopId));
  };

  /** A save an earlier version sent turns out to be there: the form was it. */
  function earlierFound(id: string): void {
    void drafts.clear();
    setDraft((d) => freshDraft(d.shopId));
    void queryClient.invalidateQueries();
    router.replace(`/sales-orders/${id}` as Href);
  }

  const reason = !online
    ? 'You’re offline. The order is kept on this phone until you’re connected.'
    : !draft.customer
      ? 'Choose the customer.'
      : !priced.ready
        ? (priced.problem ?? 'Getting the prices…')
        : items.problem
          ? items.problem
          : preview.isError
            ? getApiErrorMessage(preview.error)
            : !current
              ? 'Working out the totals…'
              : null;

  return (
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="order"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : (
          <SaveFooter save={save} what="order" label="Save order" onSave={confirmSave} reason={reason} wrong={Boolean(preview.isError || priced.problem)} disabled={!drafts.ready} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {shops.length > 1 ? (
          <>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable || Boolean(draft.customer?.shopId)} />
          </>
        ) : null}

        <Subtitle>Customer</Subtitle>
        {draft.customer ? (
          <Card>
            <Text style={styles.name}>{draft.customer.customerName}</Text>
            <Muted>{[draft.customer.customerCode, draft.customer.shopName].filter(Boolean).join(' · ')}</Muted>
            {editable ? <Button label="Change customer" variant="secondary" size="sm" onPress={() => set({ customer: null })} /> : null}
          </Card>
        ) : editable ? (
          <CustomerPicker
            onPick={(c) => {
              const customer = pickedCustomer(c);
              set({ customer, ...(customer.shopId && !isShopOnlyUser(user) ? { shopId: customer.shopId } : {}) });
            }}
          />
        ) : null}

        <DateField label="Order date" value={draft.orderDate} onChange={(orderDate) => editable && set({ orderDate })} />

        <SaleLinesEditor
          lines={draft.lines}
          onChange={(lines) => set({ lines })}
          shopId={draft.shopId || undefined}
          editable={editable}
          freeLines={false}
          rates={priced.rates}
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
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
