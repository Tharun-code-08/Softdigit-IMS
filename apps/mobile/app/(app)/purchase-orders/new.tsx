import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DateField } from '@/components/DateField';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { FormSection } from '@/components/FormSection';
import { PoLinesEditor } from '@/components/PoLinesEditor';
import { SelectField } from '@/components/SelectField';
import { ChoiceChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { RefusalText } from '@/components/RefusalText';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Card, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSupplier } from '@/hooks/use-master-data';
import { useConfirmPO, useCreatePO, useSendPO, type PurchaseOrder, type PurchaseOrderBody } from '@/hooks/use-purchase-orders';
import { emailedWords } from '@/lib/purchase-order-actions';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops } from '@/hooks/use-shops';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { getApiErrorMessage } from '@/lib/api-error';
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

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = PoFormValues & { key?: string; unconfirmed?: boolean };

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
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user), user?.name ?? '', ''));
  const lineSeq = useRef(0);
  const create = useCreatePO();
  const confirmPO = useConfirmPO();
  const sendPO = useSendPO();
  /** "Save & Send" was tapped here: the saved order is then confirmed and emailed. */
  const sendAfter = useRef(false);

  const save = useSaveOnce<{ request: PurchaseOrderBody; shown: Draft }, PurchaseOrder>({
    form: 'purchase-order-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      const sendNow = sendAfter.current;
      sendAfter.current = false;
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft(emptied);
      const id = saved.via === 'send' ? saved.result.id : saved.id;
      const number = saved.via === 'send' ? saved.result.poNumber : 'The purchase order';
      if (sendNow && saved.via === 'send') {
        let confirmed = false;
        try {
          // Confirm the draft first, then email it with its PDF.
          await confirmPO.mutateAsync(id);
          confirmed = true;
          showToast(`${number} confirmed. ${emailedWords(await sendPO.mutateAsync(id))}`);
        } catch (error) {
          Alert.alert(
            'Saved, not sent',
            `${number} is ${confirmed ? 'confirmed' : 'saved as a draft'}. ${getApiErrorMessage(error, confirmed ? 'It could not be emailed.' : 'It could not be confirmed and sent.')} Send it from the order.`,
          );
        }
      } else {
        showToast(sendNow ? `${number} is saved as a draft. Send it from the order.` : `${number} is saved as a draft`);
      }
      if (screenOpen()) router.replace(`/purchase-orders/${id}` as Href);
    },
  });
  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };
  /** A fresh form that keeps the plant. */
  const emptied = (d: Draft): Draft => freshDraft(d.shopId, user?.name ?? '', shops.find((s) => s.id === d.shopId)?.address?.trim() ?? '');

  const drafts = useFormDraft<Draft>({
    key: draftKey('purchase-order-new', user),
    value: draft,
    isEmpty: (d) => !d.supplier && !d.oneTime?.name && (d.lines?.length ?? 0) === 0,
    // A draft kept by an earlier version of the form has other fields and lines: lay it over a fresh one.
    restore: (d) => {
      setDraft((current) => ({ ...restorePoDraft(d, current), ...(typeof d.key === 'string' ? { key: d.key } : {}), ...(d.unconfirmed ? { unconfirmed: true } : {}) }));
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

  const chosenSupplier = useSupplier(draft.supplier?.id ?? '');
  const linked = useSupplier(params.supplierId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.supplier || save.locked || !linked.data) return;
    set({ supplier: { id: linked.data.id, supplierName: linked.data.supplierName } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, save.locked, linked.data]);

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

  const editable = !save.locked && !draft.unconfirmed;
  // Sending confirms the order, which needs approval permission (as on the web).
  const canSend = hasPermission(user, 'purchase_order:approve');
  const today = localDateString();
  const busy = save.busy || confirmPO.isPending || sendPO.isPending;
  const values: PoFormValues = { ...draft, pricesIncludeTax };
  const problem = !online ? 'You’re offline. The order is kept on this phone until you’re connected.' : purchaseOrderProblem(values, today);

  async function submit(sendNow: boolean) {
    if (problem) return;
    if (sendNow) {
      // The same checks as the web's Save & Send, before anything is saved.
      if (draft.poType === 'ONE_TIME' && !draft.oneTime.email.trim()) return void Alert.alert('Email needed', 'Add the one-time supplier’s email to send them the purchase order.');
      if (draft.poType !== 'ONE_TIME' && chosenSupplier.data && !chosenSupplier.data.email) return void Alert.alert('Email needed', 'Add an email address to the supplier before sending.');
    }
    sendAfter.current = sendNow;
    const request = purchaseOrderBody(values, plant ? { shopName: plant.shopName, address: plant.address, contactPerson: plant.contactPerson, mobile: plant.mobile, email: plant.email } : null);
    await save.submit({ request, shown: draft });
  }

  /** A save an earlier version sent turns out to be there: the form was it. */
  function earlierFound(id: string): void {
    void drafts.clear();
    setDraft(emptied);
    void queryClient.invalidateQueries();
    router.replace(`/purchase-orders/${id}` as Href);
  }

  const startOver = async () => {
    // With a used key, what is on screen was never saved: it stays to be saved.
    const keep = save.unknown?.why === 'key-used';
    await save.startNew();
    sendAfter.current = false;
    // The form stays, without a key an earlier version left in it: that one is not taken up again.
    if (keep) return setDraft((d) => ({ ...d, key: undefined }));
    await drafts.clear();
    setDraft(emptied);
  };

  return (
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="purchase order"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : save.unknown ? (
          <UnknownSavePanel save={{ ...save, startNew: startOver }} what="purchase order" />
        ) : (
          <>
            <RefusalText refusal={save.refusal} />
            {problem ? <Muted>{problem}</Muted> : null}
            {/* Side by side, so that the bar stays low on a small phone. */}
            <View style={styles.footerRow}>
              <View style={styles.footerButton}>
                <Button label="Save as Draft" variant={canSend ? 'secondary' : 'primary'} onPress={() => void submit(false)} loading={save.busy && !sendAfter.current} disabled={!!problem || busy || !save.ready || !drafts.ready} />
              </View>
              {canSend ? (
                <View style={styles.footerButton}>
                  <Button label="Save & Send" icon="send-outline" onPress={() => void submit(true)} loading={busy && sendAfter.current} disabled={!!problem || busy || !save.ready || !drafts.ready} />
                </View>
              ) : null}
            </View>
          </>
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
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
              ) : editable ? (
                <SupplierPicker excludeOneTime onPick={(s) => set({ supplier: { id: s.id, supplierName: s.supplierName } })} />
              ) : null}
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
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 },
  block: { marginBottom: 12 },
  footerRow: { flexDirection: 'row', gap: spacing.sm },
  footerButton: { flex: 1 },
});
