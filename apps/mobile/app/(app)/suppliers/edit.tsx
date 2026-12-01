import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useSupplier } from '@/hooks/use-master-data';
import { useSaveSupplier } from '@/hooks/use-save-supplier';
import { getApiErrorMessage } from '@/lib/api-error';
import { duplicateRecordId } from '@/lib/customer-form';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { EMPTY_SUPPLIER, supplierBody, type SupplierForm } from '@/lib/supplier-form';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** Add a supplier, or change one (mobile 3.3, T3). Bank details and TDS stay on the website. */
export default function EditSupplierScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id || undefined;
  const existing = useSupplier(id ?? '');
  const [form, setForm] = useState<SupplierForm>(EMPTY_SUPPLIER);
  const [loaded, setLoaded] = useState(!id);
  // One key per new supplier, kept until the server answers (a lost answer, then Save again, returns the same one).
  const [key, setKey] = useState(() => newDocumentKey('sup'));
  const save = useSaveSupplier();
  const set = (patch: Partial<SupplierForm>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!id || loaded || !existing.data) return;
    const s = existing.data;
    setForm({ supplierName: s.supplierName, contactPerson: s.contactPerson ?? '', phone: s.phone ?? '', email: s.email ?? '', taxId: s.taxId ?? '', street: s.street ?? '', city: s.city ?? '', state: s.state ?? '', postalCode: s.postalCode ?? '', paymentTerms: s.paymentTerms ?? '' });
    setLoaded(true);
  }, [id, loaded, existing.data]);

  if (!hasPermission(user, 'supplier:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add or change suppliers." />
      </Screen>
    );
  }

  const checked = supplierBody(form, Boolean(id));

  async function onSave() {
    if (!checked.body) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Suppliers are saved only while connected.');
    try {
      const saved = await save.mutateAsync({ id, key: id ? undefined : key, body: checked.body });
      showToast(id ? 'Supplier saved' : `${saved.supplierName} added`);
      router.replace(`/suppliers/${saved.id}` as Href);
    } catch (error) {
      const twin = duplicateRecordId(error);
      if (twin) {
        Alert.alert('Already a supplier', getApiErrorMessage(error), [
          { text: 'Stay here', style: 'cancel' },
          { text: 'Open the supplier', onPress: () => router.replace(`/suppliers/${twin}` as Href) },
        ]);
      } else if (saveOutcome(error) === 'refused') {
        // Refused: nothing was saved; a changed form gets a fresh key (the server refuses a key reused for another request).
        setKey(newDocumentKey('sup'));
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        Alert.alert('Not confirmed', 'We couldn’t confirm the supplier was saved. Tap Save again to check: it won’t be added twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Input label="Name" value={form.supplierName} onChangeText={(supplierName) => set({ supplierName })} autoCapitalize="words" />
          <Input label="Contact person" value={form.contactPerson} onChangeText={(contactPerson) => set({ contactPerson })} autoCapitalize="words" />
          <Input label="Phone" value={form.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" />
          <Input label="Email" value={form.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" hint="Purchase orders are emailed here" />
          <Subtitle>Tax</Subtitle>
          <Input label="GSTIN" value={form.taxId} onChangeText={(taxId) => set({ taxId })} autoCapitalize="characters" maxLength={15} hint="It decides the GST on their bills" />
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
          <Input label="State" value={form.state} onChangeText={(state) => set({ state })} />
          <Input label="Payment terms" value={form.paymentTerms} onChangeText={(paymentTerms) => set({ paymentTerms })} placeholder="e.g. 30 days" />
          <View style={styles.save}>
            {checked.problem && form.supplierName ? <Muted style={styles.problem}>{checked.problem}</Muted> : null}
            <Button label={id ? 'Save changes' : 'Add supplier'} onPress={onSave} loading={save.isPending} disabled={!!checked.problem || save.isPending || (Boolean(id) && !loaded)} />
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
