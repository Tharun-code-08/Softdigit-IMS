import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { PoLinesEditor } from '@/components/PoLinesEditor';
import { SelectField } from '@/components/SelectField';
import { ChoiceChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSupplier } from '@/hooks/use-master-data';
import { useConfirmPO, useCreatePO, useSendPO } from '@/hooks/use-purchase-orders';
import { useShops } from '@/hooks/use-shops';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import {
  DEFAULT_PAYMENT_TERMS,
  DEPARTMENT_OPTIONS,
  FOB_OPTIONS,
  PAYMENT_TERMS,
  PO_TYPES,
  poDateProblem,
  purchaseOrderBody,
  purchaseOrderProblem,
  restorePoDraft,
  SHIP_VIA_OPTIONS,
  SHIPPING_TERMS_OPTIONS,
  type PoFormValues,
  type PoType,
} from '@/lib/po-form';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Draft = PoFormValues & { key: string; unconfirmed: boolean };

const freshDraft = (shopId: string, requisitioner: string, deliveryAddress: string): Draft => ({
  shopId,
  poDate: localDateString(),
  poType: 'DIRECT',
  supplier: null,
  oneTime: { name: '', phone: '', email: '' },
  deliveryAddress,
  paymentTerms: DEFAULT_PAYMENT_TERMS,
  requisitioner,
  department: '',
  shipVia: '',
  fob: '',
  shippingTerms: '',
  useManualPoNumber: false,
  poNumber: '',
  remarks: '',
  lines: [],
  key: newDocumentKey('po'),
  unconfirmed: false,
});

const optionList = (items: readonly string[]) => items.map((value) => ({ value, label: value }));
/** Optional pickers get a way back to "nothing chosen", as the web's clearable selects do. */
const withNone = (items: readonly { value: string; label: string }[]) => [{ value: '', label: 'None' }, ...items];

/**
 * New purchase order, laid out as on the web: Order Details & Delivery, Shipping, Remarks, then the Line Items with
 * their Stock, Order Qty, UOM, Rate and GST %, and the order's Subtotal (Excl. GST), GST / Tax and Gross Amount.
 * Saved once as a draft. The fields the printed order needs are stored the way the web stores them, so an order made
 * here reads the same there. (PO Priority is on the web form but is never saved there, so it is not here.)
 */
export default function NewPurchaseOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const pricesIncludeTax = usePricesIncludeTax();
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user), user?.name ?? '', ''));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const lineSeq = useRef(0);
  const create = useCreatePO();
  const confirmPO = useConfirmPO();
  const sendPO = useSendPO();

  const drafts = useFormDraft<Draft>({
    key: draftKey('purchase-order-new', user?.id),
    value: draft,
    isEmpty: (d) => !d.supplier && !d.oneTime?.name && (d.lines?.length ?? 0) === 0,
    // A draft kept by an earlier version of the form has other fields and lines: lay it over a fresh one.
    restore: (d) => setDraft((current) => ({ ...restorePoDraft(d, current), key: typeof d.key === 'string' && d.key ? d.key : current.key, unconfirmed: Boolean(d.unconfirmed) })),
  });

  const chosenSupplier = useSupplier(draft.supplier?.id ?? '');
  const linked = useSupplier(params.supplierId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.supplier || !linked.data) return;
    set({ supplier: { id: linked.data.id, supplierName: linked.data.supplierName } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, linked.data]);

  // With a plant chosen and no address typed yet, the plant's address is the delivery address (as on the web).
  const plant = shops.find((s) => s.id === draft.shopId);
  useEffect(() => {
    if (!draft.shopId && shops.length) set({ shopId: shops[0].id, deliveryAddress: shops[0].address?.trim() ?? '' });
    else if (plant && !draft.deliveryAddress.trim() && plant.address?.trim()) set({ deliveryAddress: plant.address.trim() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops.length, plant?.id]);

  if (!hasPermission(user, 'purchase_order:create')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make purchase orders." />
      </Screen>
    );
  }

  const editable = !draft.unconfirmed && !create.isPending && !sendPO.isPending && !confirmPO.isPending;
  // Sending confirms the order, which needs approval permission (as on the web).
  const canSend = hasPermission(user, 'purchase_order:approve');
  const today = localDateString();
  const busy = create.isPending || confirmPO.isPending || sendPO.isPending;
  const values: PoFormValues = { ...draft, pricesIncludeTax };
  const problem = !online ? 'You’re offline. The order is kept on this phone until you’re connected.' : purchaseOrderProblem(values, today);

  async function save(sendNow = false) {
    if (problem) return;
    if (!online) return void Alert.alert('You’re offline', 'Purchase orders are saved only while connected. This one is kept on your phone.');
    if (sendNow) {
      // The same checks as the web's Save & Send, before anything is saved.
      if (draft.poType === 'ONE_TIME' && !draft.oneTime.email.trim()) return void Alert.alert('Email needed', 'Add the one-time supplier’s email to send them the purchase order.');
      if (draft.poType !== 'ONE_TIME' && chosenSupplier.data && !chosenSupplier.data.email) return void Alert.alert('Email needed', 'Add an email address to the supplier before sending.');
    }
    let po;
    try {
      const body = purchaseOrderBody(values, plant ? { shopName: plant.shopName, address: plant.address, contactPerson: plant.contactPerson, mobile: plant.mobile, email: plant.email } : null);
      po = await create.mutateAsync({ key: draft.key, body });
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the purchase order was saved. Tap Save again to check: it won’t be saved twice.');
      }
      return;
    }
    await drafts.clear();
    setDraft(freshDraft(draft.shopId, user?.name ?? '', plant?.address?.trim() ?? ''));
    if (sendNow) {
      try {
        // Confirm the draft first, then email it with its PDF.
        await confirmPO.mutateAsync(po.id);
        await sendPO.mutateAsync(po.id);
        showToast(`Purchase order ${po.poNumber} confirmed and emailed`);
      } catch (error) {
        Alert.alert('Saved, not sent', `${po.poNumber} is saved as a draft. ${getApiErrorMessage(error, 'It could not be confirmed and sent.')} Send it from the order.`);
      }
    } else {
      showToast(`Purchase order ${po.poNumber} saved as a draft`);
    }
    router.replace(`/purchase-orders/${po.id}` as Href);
  }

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

          <FormSection title="Order Details & Delivery">
            <SelectField
              label="PO Type"
              value={draft.poType}
              options={PO_TYPES.map((t) => ({ value: t.value, label: t.label }))}
              disabled={!editable}
              onChange={(poType) => set({ poType: poType as PoType, supplier: poType === 'ONE_TIME' ? null : draft.supplier })}
            />

            {draft.poType === 'ONE_TIME' ? (
              <>
                <Input label="Supplier name *" value={draft.oneTime.name} editable={editable} maxLength={120} onChangeText={(name) => set({ oneTime: { ...draft.oneTime, name } })} />
                <Input label="Mobile number *" value={draft.oneTime.phone} editable={editable} keyboardType="phone-pad" onChangeText={(phone) => set({ oneTime: { ...draft.oneTime, phone } })} />
                <Input label="Email (optional)" value={draft.oneTime.email} editable={editable} keyboardType="email-address" autoCapitalize="none" onChangeText={(email) => set({ oneTime: { ...draft.oneTime, email } })} />
              </>
            ) : (
              <View style={styles.block}>
                <Text style={styles.label}>Supplier *</Text>
                {draft.supplier ? (
                  <Card>
                    <Text style={styles.strong}>{draft.supplier.supplierName}</Text>
                    {editable ? <Button label="Change supplier" variant="secondary" size="sm" onPress={() => set({ supplier: null })} /> : null}
                  </Card>
                ) : (
                  <SupplierPicker excludeOneTime onPick={(s) => set({ supplier: { id: s.id, supplierName: s.supplierName } })} />
                )}
              </View>
            )}

            {shops.length > 0 ? (
              <SelectField
                label="Delivery Plant"
                required
                placeholder="Select plant"
                value={draft.shopId}
                options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
                disabled={isShopOnlyUser(user) || !editable}
                onChange={(shopId) => set({ shopId, deliveryAddress: shops.find((s) => s.id === shopId)?.address?.trim() ?? '' })}
              />
            ) : null}
            <Input label="Delivery address" value={draft.deliveryAddress} editable={editable} multiline onChangeText={(deliveryAddress) => set({ deliveryAddress })} />
            <DateField label="PO Date" value={draft.poDate} onChange={(poDate) => editable && set({ poDate })} error={draft.poDate ? poDateProblem(draft.poDate, today) : null} />
            <SelectField label="Payment Terms" placeholder="Payment terms" value={draft.paymentTerms} options={optionList(PAYMENT_TERMS)} disabled={!editable} onChange={(paymentTerms) => set({ paymentTerms })} />
            <Input label="Requested By" value={draft.requisitioner} editable={editable} placeholder="Name" onChangeText={(requisitioner) => set({ requisitioner })} />
            <SelectField label="Department" placeholder="Department" value={draft.department} options={withNone(optionList(DEPARTMENT_OPTIONS))} disabled={!editable} onChange={(department) => set({ department })} />

            <View style={styles.block}>
              <Text style={styles.label}>PO number</Text>
              <ChoiceChips
                options={[
                  { value: 'auto', label: 'Automatic' },
                  { value: 'manual', label: 'Type my own' },
                ]}
                value={draft.useManualPoNumber ? 'manual' : 'auto'}
                disabled={!editable}
                onChange={(mode) => set({ useManualPoNumber: mode === 'manual' })}
              />
              {draft.useManualPoNumber ? <Input value={draft.poNumber} editable={editable} placeholder="PO-0001" autoCapitalize="characters" onChangeText={(poNumber) => set({ poNumber })} accessibilityLabel="PO number" /> : null}
            </View>
          </FormSection>

          <FormSection title="Shipping (PDF)">
            <SelectField label="Ship via" placeholder="Select carrier" value={draft.shipVia} options={withNone(SHIP_VIA_OPTIONS)} disabled={!editable} onChange={(shipVia) => set({ shipVia })} />
            <SelectField label="F.O.B." placeholder="Select F.O.B." value={draft.fob} options={withNone(FOB_OPTIONS)} disabled={!editable} onChange={(fob) => set({ fob })} />
            <SelectField label="Shipping terms" placeholder="Select terms" value={draft.shippingTerms} options={withNone(SHIPPING_TERMS_OPTIONS)} disabled={!editable} onChange={(shippingTerms) => set({ shippingTerms })} />
          </FormSection>

          <FormSection title="Remarks">
            <Input value={draft.remarks} editable={editable} multiline placeholder="Optional notes…" maxLength={500} onChangeText={(remarks) => set({ remarks })} accessibilityLabel="Remarks" />
          </FormSection>

          <FormSection title="Line Items">
            <PoLinesEditor
              lines={draft.lines}
              onChange={(lines) => set({ lines })}
              plantId={draft.shopId}
              pricesIncludeTax={pricesIncludeTax}
              editable={editable}
              newKey={() => `po-${Date.now()}-${(lineSeq.current += 1)}`}
            />
          </FormSection>

          <View style={styles.save}>
            {problem ? <Muted>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save as Draft'} variant={canSend ? 'secondary' : 'primary'} onPress={() => void save(false)} loading={create.isPending && !sendPO.isPending} disabled={!!problem || busy} />
            {canSend && !draft.unconfirmed ? <Button label="Save & Send" icon="send-outline" onPress={() => void save(true)} loading={busy} disabled={!!problem || busy} /> : null}
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 },
  block: { marginBottom: 12 },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
