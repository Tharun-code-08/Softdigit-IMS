import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { LineHeader } from '@/components/LineHeader';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { showToast } from '@/components/Toast';
import { Button, Card, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import type { Product } from '@/hooks/use-products';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useCreateStockTransfer } from '@/hooks/use-stock-movements';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { getApiErrorMessage } from '@/lib/api-error';
import { newIdempotencyKey } from '@/lib/idempotency';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { serialProblem } from '@/lib/serials';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { swapped, transferBody, transferProblem, type TransferFormValues, type TransferLineDraft } from '@/lib/stock-transfer-form';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/**
 * New stock transfer, laid out as on the web: Transfer details (from plant and storage, to plant and storage, swap,
 * transfer date, notes) and the Lines (Product, Qty, UOM). Saved as a draft to post from its page.
 */
export default function NewStockTransferScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [form, setForm] = useState<Omit<TransferFormValues, 'lines'>>({
    fromShopId: lockedShopId,
    toShopId: '',
    fromStorageLocationId: '',
    toStorageLocationId: '',
    transferDate: localDateString(),
    notes: '',
  });
  const [lines, setLines] = useState<TransferLineDraft[]>([]);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  useSoleShop(shops, form.fromShopId, (fromShopId) => set({ fromShopId }));
  const fromLocations = (useStorageLocations(form.fromShopId || undefined).data ?? []).filter((l) => l.isActive);
  const toLocations = (useStorageLocations(form.toShopId || undefined).data ?? []).filter((l) => l.isActive);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const create = useCreateStockTransfer();
  // Mobile 3.4: serial-numbered products send the serials that leave.
  const serialsOn = useSerialsOn();

  const values: TransferFormValues = { ...form, lines };
  const problem = transferProblem(values, localDateString());

  const plantOptions = (exclude?: string) => shops.filter((s) => s.id !== exclude).map((s) => ({ value: s.id, label: s.shopName }));
  const locationOptions = (list: typeof fromLocations) => [{ value: '', label: 'Default' }, ...list.map((l) => ({ value: l.id, label: l.name || l.code }))];

  function changeFrom(fromShopId: string) {
    if (fromShopId === form.fromShopId) return;
    // The storage location and the lines were chosen from the previous plant.
    set({ fromShopId, fromStorageLocationId: '', toShopId: form.toShopId === fromShopId ? '' : form.toShopId });
    setLines([]);
  }

  function addProduct(product: Product) {
    setLines((prev) => {
      if (prev.some((l) => l.productId === product.id)) {
        return prev.map((l) => (l.productId === product.id ? { ...l, quantity: String((parseQuantity(l.quantity) || 0) + 1) } : l));
      }
      return [
        ...prev,
        {
          productId: product.id,
          label: `${product.productCode} — ${product.description}`,
          uom: product.uom,
          quantity: '1',
          available: (form.fromShopId ? product.stockByShop?.[form.fromShopId] : undefined) ?? product.currentStock ?? product.totalStock ?? 0,
          serialised: serialsOn && Boolean(product.isSerialised),
          serials: [],
        },
      ];
    });
  }

  async function onSave() {
    if (problem) {
      Alert.alert('Not saved', problem);
      return;
    }
    const serialIssue = lines.map((l) => (l.serialised ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    try {
      const transfer = await create.mutateAsync({ ...transferBody(values), idempotencyKey });
      showToast('Stock transfer saved as draft');
      router.replace(`/stock-transfers/${transfer.id}` as Href);
    } catch (err) {
      Alert.alert('Could not save', getApiErrorMessage(err, 'Failed to create transfer'));
    }
  }

  return (
    <PermissionGate permission="stock_transfer:create">
      <Screen>
        <KeyboardAvoider>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <FormSection title="Transfer details" hint="Move stock between plants and storage locations.">
              <SelectField label="From plant" placeholder="Select plant" value={form.fromShopId} options={plantOptions()} disabled={isShopOnlyUser(user)} onChange={changeFrom} />
              <SelectField label="From storage (optional)" placeholder="Any / default" value={form.fromStorageLocationId} options={locationOptions(fromLocations)} disabled={!form.fromShopId} onChange={(fromStorageLocationId) => set({ fromStorageLocationId })} />
              <Button
                label="Swap from / to"
                variant="secondary"
                icon="swap-vertical"
                disabled={isShopOnlyUser(user)}
                onPress={() => {
                  const next = swapped({ ...form, lines });
                  const { lines: _cleared, ...rest } = next;
                  setForm(rest);
                  setLines([]);
                }}
              />
              <View style={styles.gap} />
              <SelectField label="To plant" placeholder="Select plant" value={form.toShopId} options={plantOptions(form.fromShopId)} onChange={(toShopId) => set({ toShopId, toStorageLocationId: '' })} />
              <SelectField label="To storage (optional)" placeholder="Any / default" value={form.toStorageLocationId} options={locationOptions(toLocations)} disabled={!form.toShopId} onChange={(toStorageLocationId) => set({ toStorageLocationId })} />
              <DateField label="Transfer date" value={form.transferDate} onChange={(transferDate) => set({ transferDate })} error={form.transferDate > localDateString() ? 'Transfer date cannot be in the future' : null} />
              <Input label="Notes" value={form.notes} multiline onChangeText={(notes) => set({ notes })} />
            </FormSection>

            <FormSection title="Lines" hint={form.fromShopId ? undefined : 'Choose the from plant to add products.'}>
              {lines.map((line) => (
                <Card key={line.productId}>
                  <LineHeader title={line.label} detail={`Available: ${line.available} ${line.uom}`} onRemove={() => setLines((prev) => prev.filter((l) => l.productId !== line.productId))} />
                  <View style={styles.row}>
                    <View style={styles.field}>
                      <Input
                        label="Qty"
                        keyboardType="decimal-pad"
                        value={line.quantity}
                        onChangeText={(q) => setLines((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, quantity: q } : l)))}
                        accessibilityLabel={`Quantity for ${line.label}`}
                      />
                    </View>
                    <View style={styles.field}>
                      <Input label="UOM" value={line.uom} editable={false} accessibilityLabel={`Unit for ${line.label}`} />
                    </View>
                  </View>
                  {line.serialised ? (
                    <SerialLineButton
                      label={line.label}
                      quantity={line.quantity}
                      mode="out"
                      productId={line.productId}
                      shopId={form.fromShopId || undefined}
                      value={line.serials ?? []}
                      onChange={(serials) => setLines((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, serials } : l)))}
                    />
                  ) : null}
                </Card>
              ))}
              <ProductPicker shopId={form.fromShopId || undefined} placeholder="Add a product: search by code or name" onPick={addProduct} />
            </FormSection>

            <View style={styles.save}>
              {problem ? <Muted>{problem}</Muted> : null}
              <Button label="Save draft transfer" onPress={onSave} loading={create.isPending} disabled={create.isPending} />
            </View>
          </ScrollView>
        </KeyboardAvoider>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  gap: { height: spacing.md },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
