import { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useSupplier } from '@/hooks/use-master-data';
import { postSupplier, useUpdateSupplier, type SavedSupplier } from '@/hooks/use-save-supplier';
import { useFieldErrors } from '@/hooks/use-field-errors';
import { useSaveOnce } from '@/hooks/use-save-once';
import { getApiErrorMessage } from '@/lib/api-error';
import { duplicateRecordId } from '@/lib/customer-form';
import { restoredValues } from '@/lib/kit/form-values';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { supplierKeys } from '@/lib/query-keys';
import { EMPTY_SUPPLIER, supplierBody, type SupplierForm } from '@/lib/supplier-form';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** Add a supplier, or change one (mobile 3.3, T3). Bank details and TDS stay on the website. */
export default function EditSupplierScreen() {
  const user = useAuthStore((s) => s.user);
  // Without `id`, what was typed of them elsewhere comes along (components/QuickParty).
  const params = useLocalSearchParams<{ id?: string } & Partial<SupplierForm>>();
  const id = params.id || undefined;
  const existing = useSupplier(id ?? '');
  const [form, setForm] = useState<SupplierForm>(() => (id ? EMPTY_SUPPLIER : restoredValues(EMPTY_SUPPLIER, params)));
  const [loaded, setLoaded] = useState(!id);
  const queryClient = useQueryClient();
  const update = useUpdateSupplier();
  const wrong = useFieldErrors();
  /** The supplier a refused add turned out to be. */
  const twin = useRef<{ id: string; message: string } | null>(null);

  const create = useSaveOnce<{ request: Record<string, string | null>; shown: SupplierForm }, SavedSupplier>({
    // A change needs no key: sending it again changes nothing more.
    form: id ? null : 'supplier-new',
    quiet: true,
    send: async (body, key) => {
      try {
        return await postSupplier(body.request, key);
      } catch (error) {
        wrong.show(error);
        const found = duplicateRecordId(error);
        twin.current = found ? { id: found, message: getApiErrorMessage(error) } : null;
        throw error;
      }
    },
    onSaved: (saved, screenOpen) => {
      void queryClient.invalidateQueries({ queryKey: supplierKeys.all });
      showToast(saved.via === 'send' ? `${saved.result.supplierName} added` : 'Supplier added');
      if (screenOpen()) router.replace(`/suppliers/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });
  const locked = !id && create.locked;
  const set = (patch: Partial<SupplierForm>) => {
    create.clearRefusal();
    setForm((f) => ({ ...f, ...patch }));
    wrong.clear(patch);
  };

  // An add from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (create.unknown) setForm(create.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [create.unknown?.firstSentAt]);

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

  function offerTwin(found: { id: string; message: string }) {
    Alert.alert('Already a supplier', found.message, [
      { text: 'Stay here', style: 'cancel' },
      { text: 'Open the supplier', onPress: () => router.replace(`/suppliers/${found.id}` as Href) },
    ]);
  }

  async function onSave() {
    if (!checked.body) return;
    if (!id) {
      twin.current = null;
      const end = await create.submit({ request: checked.body, shown: form });
      if (end.end === 'refused' && twin.current) offerTwin(twin.current);
      return;
    }
    if (!isOnline()) return void Alert.alert('You’re offline', 'Suppliers are saved only while connected.');
    try {
      const saved = await update.mutateAsync({ id, body: checked.body });
      showToast('Supplier saved');
      router.replace(`/suppliers/${saved.id}` as Href);
    } catch (error) {
      wrong.show(error);
      const found = duplicateRecordId(error);
      if (found) offerTwin({ id: found, message: getApiErrorMessage(error) });
      else Alert.alert('Not saved', getApiErrorMessage(error));
    }
  }

  const problem = checked.problem && form.supplierName ? checked.problem : null;

  return (
    <Screen
      footer={
        id ? (
          <>
            {problem ? <Muted style={styles.problem}>{problem}</Muted> : null}
            <Button label="Save changes" onPress={() => void onSave()} loading={update.isPending} disabled={!!checked.problem || update.isPending || !loaded} />
          </>
        ) : (
          <SaveFooter save={create} what="supplier" label="Add supplier" onSave={() => void onSave()} reason={problem} wrong disabled={!!checked.problem} onStartOver={() => setForm(EMPTY_SUPPLIER)} marked={Object.keys(EMPTY_SUPPLIER)} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        <Input editable={!locked} label="Name" error={wrong.fields.supplierName} value={form.supplierName} onChangeText={(supplierName) => set({ supplierName })} autoCapitalize="words" />
        <Input editable={!locked} label="Contact person" error={wrong.fields.contactPerson} value={form.contactPerson} onChangeText={(contactPerson) => set({ contactPerson })} autoCapitalize="words" />
        <Input editable={!locked} label="Phone" error={wrong.fields.phone} value={form.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" />
        <Input editable={!locked} label="Email" error={wrong.fields.email} value={form.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" hint="Purchase orders are emailed here" />
        <Subtitle>Tax</Subtitle>
        <Input editable={!locked} label="GSTIN" error={wrong.fields.taxId} value={form.taxId} onChangeText={(taxId) => set({ taxId })} autoCapitalize="characters" maxLength={15} hint="It decides the GST on their bills" />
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
        <Input editable={!locked} label="State" error={wrong.fields.state} value={form.state} onChangeText={(state) => set({ state })} />
        <Input editable={!locked} label="Payment terms" error={wrong.fields.paymentTerms} value={form.paymentTerms} onChangeText={(paymentTerms) => set({ paymentTerms })} placeholder="e.g. 30 days" />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  grow: { flex: 1 },
  problem: { color: colors.danger },
});
