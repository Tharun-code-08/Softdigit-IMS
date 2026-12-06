import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { ShopChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSupplier } from '@/hooks/use-master-data';
import { useCreatePO, type PurchaseOrderBody } from '@/hooks/use-purchase-orders';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { purchaseItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Draft = {
  shopId: string;
  supplier: { id: string; supplierName: string } | null;
  poDate: string;
  remarks: string;
  lines: SaleLineDraft[];
  key: string;
  unconfirmed: boolean;
};

const freshDraft = (shopId: string): Draft => ({ shopId, supplier: null, poDate: localDateString(), remarks: '', lines: [], key: newDocumentKey('po'), unconfirmed: false });

/**
 * New purchase order (mobile 3.3, T1): supplier, products with quantity and rate (the purchase price unless typed),
 * saved once as a draft to confirm. A purchase order carries no GST: the supplier's bill does.
 */
export default function NewPurchaseOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const lineSeq = useRef(0);
  const create = useCreatePO();

  const drafts = useFormDraft<Draft>({
    key: draftKey('purchase-order-new', user?.id),
    value: draft,
    isEmpty: (d) => !d.supplier && d.lines.length === 0,
    restore: (d) => setDraft(d),
  });

  const linked = useSupplier(params.supplierId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.supplier || !linked.data) return;
    set({ supplier: { id: linked.data.id, supplierName: linked.data.supplierName } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, linked.data]);
  useEffect(() => {
    if (!draft.shopId && shops.length) set({ shopId: shops[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops.length]);

  if (!hasPermission(user, 'purchase_order:create')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make purchase orders." />
      </Screen>
    );
  }

  const items = purchaseItems(draft.lines);
  const editable = !draft.unconfirmed && !create.isPending;
  const body: PurchaseOrderBody | null =
    draft.shopId && draft.supplier && items.items
      ? { shopId: draft.shopId, poDate: draft.poDate, supplierId: draft.supplier.id, supplier: draft.supplier.supplierName, ...(draft.remarks.trim() ? { remarks: draft.remarks.trim() } : {}), items: items.items }
      : null;

  async function save() {
    if (!body) return;
    if (!online) return void Alert.alert('You’re offline', 'Purchase orders are saved only while connected. This one is kept on your phone.');
    try {
      const po = await create.mutateAsync({ key: draft.key, body });
      await drafts.clear();
      setDraft(freshDraft(draft.shopId));
      showToast(`Purchase order ${po.poNumber} saved as a draft`);
      router.replace(`/purchase-orders/${po.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the purchase order was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  const problem = !online ? 'You’re offline. The order is kept on this phone until you’re connected.' : !draft.supplier ? 'Choose the supplier.' : items.problem;

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.strong}>Save not confirmed</Text>
              <Muted>The last save got no answer, so the order may already exist. Save again to check: the server returns it instead of making a second one.</Muted>
            </Card>
          ) : null}
          {shops.length > 1 ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable} />
            </>
          ) : null}
          <Subtitle>Supplier</Subtitle>
          {draft.supplier ? (
            <Card>
              <Text style={styles.strong}>{draft.supplier.supplierName}</Text>
              {editable ? <Button label="Change supplier" variant="secondary" size="sm" onPress={() => set({ supplier: null })} /> : null}
            </Card>
          ) : (
            <SupplierPicker excludeOneTime onPick={(s) => set({ supplier: { id: s.id, supplierName: s.supplierName } })} />
          )}
          <DateField label="Order date" value={draft.poDate} onChange={(poDate) => editable && set({ poDate })} />
          <SaleLinesEditor
            title="Lines"
            lines={draft.lines}
            onChange={(lines) => set({ lines })}
            shopId={draft.shopId || undefined}
            editable={editable}
            freeLines={false}
            discounts={false}
            priceKind="purchase"
            newKey={() => `po-${Date.now()}-${(lineSeq.current += 1)}`}
          />
          <Input label="Remarks (optional)" value={draft.remarks} editable={editable} onChangeText={(remarks) => set({ remarks })} maxLength={500} />
          {items.items ? (
            <Card>
              <Text style={styles.strong}>{`About ${formatMoney(items.estimate)} before GST`}</Text>
              <Muted>Quantity × rate. The saved order shows the exact total; GST comes on the supplier’s bill.</Muted>
            </Card>
          ) : null}
          <View style={styles.save}>
            {problem ? <Muted>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save purchase order'} onPress={save} loading={create.isPending} disabled={!!problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
