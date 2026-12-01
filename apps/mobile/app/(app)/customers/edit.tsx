import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useCustomer } from '@/hooks/use-master-data';
import { useSaveCustomer } from '@/hooks/use-save-customer';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { customerBody, duplicateCustomerId, EMPTY_CUSTOMER, type CustomerForm } from '@/lib/customer-form';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** Add a customer, or change one (mobile 3.2, R4). Credit limits stay on the website (they need a credit controller). */
export default function EditCustomerScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id || undefined;
  const existing = useCustomer(id ?? '');
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(defaultShopId(user));
  useSoleShop(shops, id ? 'editing' : shopId, setShopId);
  const [form, setForm] = useState<CustomerForm>(EMPTY_CUSTOMER);
  const [loaded, setLoaded] = useState(!id);
  const save = useSaveCustomer();
  const set = (patch: Partial<CustomerForm>) => setForm((f) => ({ ...f, ...patch }));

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

  async function onSave() {
    if (!checked.body) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Customers are saved only while connected.');
    if (!id && !shopId) return void Alert.alert('Choose the shop', 'Pick the shop this customer buys from.');
    try {
      const saved = await save.mutateAsync({ id, shopId: id ? undefined : shopId, body: checked.body });
      showToast(id ? 'Customer saved' : `${saved.customerName} added`);
      router.replace(`/customers/${saved.id}` as Href);
    } catch (error) {
      const twin = duplicateCustomerId(error);
      if (twin) {
        Alert.alert('Already a customer', getApiErrorMessage(error), [
          { text: 'Stay here', style: 'cancel' },
          { text: 'Open the customer', onPress: () => router.replace(`/customers/${twin}` as Href) },
        ]);
      } else {
        Alert.alert('Not saved', getApiErrorMessage(error));
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled">
          {!id && shops.length > 1 ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={shopId} onChange={setShopId} disabled={isShopOnlyUser(user)} />
            </>
          ) : null}
          <Input label="Name" value={form.customerName} onChangeText={(customerName) => set({ customerName })} autoCapitalize="words" />
          <Input label="Phone" value={form.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" />
          <Input label="Email" value={form.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" />
          <Subtitle>Tax</Subtitle>
          <Input label="GSTIN" value={form.taxId} onChangeText={(taxId) => set({ taxId })} autoCapitalize="characters" maxLength={15} hint="For a registered business; it decides CGST + SGST or IGST" />
          <Input label="PAN" value={form.pan} onChangeText={(pan) => set({ pan })} autoCapitalize="characters" maxLength={10} />
          <Subtitle>Address</Subtitle>
          <Input label="Street" value={form.street} onChangeText={(street) => set({ street })} />
          <View style={styles.row}>
            <View style={styles.grow}>
              <Input label="City" value={form.city} onChangeText={(city) => set({ city })} />
            </View>
            <View style={styles.grow}>
              <Input label="PIN code" value={form.postalCode} onChangeText={(postalCode) => set({ postalCode })} keyboardType="number-pad" maxLength={6} />
            </View>
          </View>
          <Input label="State" value={form.state} onChangeText={(state) => set({ state })} hint="Without a GSTIN, the state decides where goods are supplied" />
          <View style={styles.save}>
            {checked.problem && form.customerName ? <Muted style={styles.problem}>{checked.problem}</Muted> : null}
            <Button label={id ? 'Save changes' : 'Add customer'} onPress={onSave} loading={save.isPending} disabled={!!checked.problem || save.isPending || (Boolean(id) && !loaded)} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  grow: { flex: 1 },
  problem: { color: colors.danger },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
