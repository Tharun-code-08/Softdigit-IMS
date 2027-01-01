import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { SaveFooter } from '@/components/SaveFooter';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useCustomer } from '@/hooks/use-master-data';
import { postCustomer, useUpdateCustomer, type SavedCustomer } from '@/hooks/use-save-customer';
import { useFieldErrors } from '@/hooks/use-field-errors';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { customerBody, duplicateCustomerId, EMPTY_CUSTOMER, type CustomerForm } from '@/lib/customer-form';
import { restoredValues } from '@/lib/kit/form-values';
import { isOnline } from '@/lib/network';
import { customerKeys } from '@/lib/query-keys';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** Add a customer, or change one (mobile 3.2, R4). Credit limits stay on the website (they need a credit controller). */
export default function EditCustomerScreen() {
  const user = useAuthStore((s) => s.user);
  // Without `id`, what was typed of them elsewhere comes along (components/QuickParty).
  const params = useLocalSearchParams<{ id?: string; shopId?: string } & Partial<CustomerForm>>();
  const id = params.id || undefined;
  const existing = useCustomer(id ?? '');
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(defaultShopId(user) || (params.shopId ?? ''));
  useSoleShop(id ? [] : shops, shopId, setShopId);
  const [form, setForm] = useState<CustomerForm>(() => (id ? EMPTY_CUSTOMER : restoredValues(EMPTY_CUSTOMER, params)));
  const [loaded, setLoaded] = useState(!id);
  const queryClient = useQueryClient();
  const update = useUpdateCustomer();
  const wrong = useFieldErrors();
  /** The customer a refused add turned out to be. */
  const twin = useRef<{ id: string; message: string } | null>(null);

  const create = useSaveOnce<Record<string, string | null>, SavedCustomer>({
    // A change needs no key: sending it again changes nothing more.
    form: id ? null : 'customer-new',
    quiet: true,
    send: async (body, key) => {
      try {
        return await postCustomer(body, key);
      } catch (error) {
        wrong.show(error);
        const found = duplicateCustomerId(error);
        twin.current = found ? { id: found, message: getApiErrorMessage(error) } : null;
        throw error;
      }
    },
    onSaved: (saved, screenOpen) => {
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
      showToast(saved.via === 'send' ? `${saved.result.customerName} added` : 'Customer added');
      if (screenOpen()) router.replace(`/customers/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });
  const locked = !id && create.locked;
  const set = (patch: Partial<CustomerForm>) => {
    create.clearRefusal();
    setForm((f) => ({ ...f, ...patch }));
    wrong.clear(patch);
  };

  // An add from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!create.unknown) return;
    const sent = create.unknown.body;
    setForm((f) => Object.fromEntries(Object.keys(f).map((field) => [field, sent[field] ?? ''])) as CustomerForm);
    if (sent.shopId) setShopId(sent.shopId);
  }, [create.unknown]);

  useEffect(() => {
    if (!id || loaded || !existing.data) return;
    const c = existing.data;
    setForm({ customerName: c.customerName, phone: c.phone ?? '', email: c.email ?? '', taxId: c.taxId ?? '', pan: c.pan ?? '', street: c.street ?? '', city: c.city ?? '', state: c.state ?? '', postalCode: c.postalCode ?? '' });
    setLoaded(true);
  }, [id, loaded, existing.data]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add or change customers." />
      </Screen>
    );
  }

  const checked = customerBody(form, Boolean(id));

  function offerTwin(found: { id: string; message: string }) {
    Alert.alert('Already a customer', found.message, [
      { text: 'Stay here', style: 'cancel' },
      { text: 'Open the customer', onPress: () => router.replace(`/customers/${found.id}` as Href) },
    ]);
  }

  async function onSave() {
    if (!checked.body) return;
    if (!id) {
      if (!shopId) return void Alert.alert('Choose the shop', 'Pick the shop this customer buys from.');
      twin.current = null;
      const end = await create.submit({ ...checked.body, shopId });
      if (end.end === 'refused' && twin.current) offerTwin(twin.current);
      return;
    }
    if (!isOnline()) return void Alert.alert('You’re offline', 'Customers are saved only while connected.');
    try {
      const saved = await update.mutateAsync({ id, body: checked.body });
      showToast('Customer saved');
      router.replace(`/customers/${saved.id}` as Href);
    } catch (error) {
      wrong.show(error);
      const found = duplicateCustomerId(error);
      if (found) offerTwin({ id: found, message: getApiErrorMessage(error) });
      else Alert.alert('Not saved', getApiErrorMessage(error));
    }
  }

  const problem = checked.problem && form.customerName ? checked.problem : null;

  return (
    <Screen
      footer={
        id ? (
          <>
            {problem ? <Muted style={styles.problem}>{problem}</Muted> : null}
            <Button label="Save changes" onPress={() => void onSave()} loading={update.isPending} disabled={!!checked.problem || update.isPending || !loaded} />
          </>
        ) : (
          <SaveFooter save={create} what="customer" label="Add customer" onSave={() => void onSave()} reason={problem} wrong disabled={!!checked.problem} onStartOver={() => setForm(EMPTY_CUSTOMER)} marked={Object.keys(EMPTY_CUSTOMER)} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        {!id && shops.length > 1 ? (
          <>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={shops} value={shopId} onChange={setShopId} disabled={isShopOnlyUser(user) || locked} />
          </>
        ) : null}
        <Input editable={!locked} label="Name" error={wrong.fields.customerName} value={form.customerName} onChangeText={(customerName) => set({ customerName })} autoCapitalize="words" />
        <Input editable={!locked} label="Phone" error={wrong.fields.phone} value={form.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" />
        <Input editable={!locked} label="Email" error={wrong.fields.email} value={form.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" />
        <Subtitle>Tax</Subtitle>
        <Input editable={!locked} label="GSTIN" error={wrong.fields.taxId} value={form.taxId} onChangeText={(taxId) => set({ taxId })} autoCapitalize="characters" maxLength={15} hint="For a registered business; it decides CGST + SGST or IGST" />
        <Input editable={!locked} label="PAN" error={wrong.fields.pan} value={form.pan} onChangeText={(pan) => set({ pan })} autoCapitalize="characters" maxLength={10} />
        <Subtitle>Address</Subtitle>
        <Input editable={!locked} label="Street" error={wrong.fields.street} value={form.street} onChangeText={(street) => set({ street })} />
        <View style={styles.row}>
          <View style={styles.grow}>
            <Input editable={!locked} label="City" error={wrong.fields.city} value={form.city} onChangeText={(city) => set({ city })} />
          </View>
          <View style={styles.grow}>
            <Input editable={!locked} label="PIN code" error={wrong.fields.postalCode} value={form.postalCode} onChangeText={(postalCode) => set({ postalCode })} keyboardType="number-pad" maxLength={6} />
          </View>
        </View>
        <Input editable={!locked} label="State" error={wrong.fields.state} value={form.state} onChangeText={(state) => set({ state })} hint="Without a GSTIN, the state decides where goods are supplied" />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  grow: { flex: 1 },
  problem: { color: colors.danger },
});
