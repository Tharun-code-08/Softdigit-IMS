import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { LineHeader } from '@/components/LineHeader';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { showToast } from '@/components/Toast';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Card, Input, Muted, Screen } from '@/components/ui';
import type { Product } from '@/hooks/use-products';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { transferKeys, useCreateStockTransfer, type StockTransfer } from '@/hooks/use-stock-movements';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { draftKey } from '@/lib/form-draft';
import { haptics } from '@/lib/haptics';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { serialProblem } from '@/lib/serials';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { swapped, transferBody, transferProblem, transferWarning, type StockTransferBody, type TransferFormValues } from '@/lib/stock-transfer-form';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** What is sent, with the form it came from so that a held save can be shown again. */
type Body = { request: StockTransferBody; shown: TransferFormValues };

const emptyTransfer = (fromShopId: string): TransferFormValues => ({
  fromShopId,
  toShopId: '',
  fromStorageLocationId: '',
  toStorageLocationId: '',
  transferDate: localDateString(),
  notes: '',
  lines: [],
});

/**
 * New stock transfer, laid out as on the web: Transfer details (from plant and storage, to plant and storage, swap,
 * transfer date, notes) and the Lines (Product, Qty, UOM). Saved as a draft to post from its page.
 */
export default function NewStockTransferScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const qc = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [form, setForm] = useState<TransferFormValues>(() => emptyTransfer(lockedShopId));
  const [problem, setProblem] = useState<string | null>(null);
  const create = useCreateStockTransfer();
  // Mobile 3.4: serial-numbered products send the serials that leave.
  const serialsOn = useSerialsOn();

  const save = useSaveOnce<Body, StockTransfer>({
    form: 'stock-transfer-new',
    send: (body, key) => create.mutateAsync({ ...body.request, idempotencyKey: key }),
    onSaved: async (saved, screenOpen) => {
      await draft.clear();
      void qc.invalidateQueries({ queryKey: transferKeys.all });
      showToast('Stock transfer saved as draft');
      if (screenOpen()) router.replace(`/stock-transfers/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const draft = useFormDraft<TransferFormValues>({
    key: draftKey('stock-transfer-new', user),
    value: form,
    isEmpty: (f) => f.lines.length === 0 && !f.notes.trim(),
    restore: useCallback((f: TransferFormValues) => setForm({ ...emptyTransfer(lockedShopId), ...f }), [lockedShopId]),
  });

  // While the end of a save is not known, the form shows exactly what was sent.
  const shown = save.unknown?.body.shown ?? form;
  useEffect(() => {
    if (save.unknown) setForm(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  function change(next: (f: TransferFormValues) => TransferFormValues) {
    if (save.locked) return;
    setForm(next);
    setProblem(null);
    save.clearRefusal();
  }
  const set = (patch: Partial<TransferFormValues>) => change((f) => ({ ...f, ...patch }));
  // Not through `set`: the shop can be known before an unfinished save has been looked for.
  useSoleShop(shops, form.fromShopId, (fromShopId) => setForm((f) => ({ ...f, fromShopId })));
  const fromLocations = (useStorageLocations(shown.fromShopId || undefined).data ?? []).filter((l) => l.isActive);
  const toLocations = (useStorageLocations(shown.toShopId || undefined).data ?? []).filter((l) => l.isActive);

  const plantOptions = (exclude?: string) => shops.filter((s) => s.id !== exclude).map((s) => ({ value: s.id, label: s.shopName }));
  const locationOptions = (list: typeof fromLocations) => [{ value: '', label: 'Default' }, ...list.map((l) => ({ value: l.id, label: l.name || l.code }))];

  function changeFrom(fromShopId: string) {
    if (fromShopId === shown.fromShopId) return;
    // The storage location and the lines were chosen from the previous plant.
    change((f) => ({ ...f, fromShopId, fromStorageLocationId: '', toShopId: f.toShopId === fromShopId ? '' : f.toShopId, lines: [] }));
  }

  function addProduct(product: Product) {
    change((f) => ({
      ...f,
      lines: f.lines.some((l) => l.productId === product.id)
        ? f.lines.map((l) => (l.productId === product.id ? { ...l, quantity: String((parseQuantity(l.quantity) || 0) + 1) } : l))
        : [
            ...f.lines,
            {
              productId: product.id,
              label: `${product.productCode} — ${product.description}`,
              uom: product.uom,
              quantity: '1',
              available: (f.fromShopId ? product.stockByShop?.[f.fromShopId] : undefined) ?? product.currentStock ?? product.totalStock ?? 0,
              serialised: serialsOn && Boolean(product.isSerialised),
              serials: [],
            },
          ],
    }));
  }

  const setLine = (productId: string, patch: { quantity?: string; serials?: string[] }) =>
    change((f) => ({ ...f, lines: f.lines.map((l) => (l.productId === productId ? { ...l, ...patch } : l)) }));

  async function onSave() {
    const found =
      transferProblem(form, localDateString()) ??
      form.lines.map((l) => (l.serialised ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean) ??
      null;
    setProblem(found);
    if (found) return haptics.error();
    await save.submit({ request: transferBody(form), shown: form });
  }

  const startOver = async () => {
    await draft.clear();
    setProblem(null);
    setForm((f) => emptyTransfer(f.fromShopId));
  };

  const live = transferProblem(shown, localDateString()) ?? transferWarning(shown);
  const message = save.refusal?.message ?? problem;
  const wrong = save.refusal?.fields ?? {};

  return (
    <PermissionGate permission="stock_transfer:create">
      <Screen
        footer={
          <>
            {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : live ? <Muted>{live}</Muted> : null}
            {save.unknown ? (
              <UnknownSavePanel save={save} what="transfer" onStartOver={startOver} />
            ) : (
              <Button label="Save draft transfer" onPress={() => void onSave()} loading={save.busy} disabled={!save.ready || !draft.ready || save.locked} />
            )}
          </>
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <FormSection title="Transfer details" hint="Move stock between plants and storage locations.">
            <SelectField label="From plant" placeholder="Select plant" value={shown.fromShopId} options={plantOptions()} disabled={isShopOnlyUser(user) || save.locked} onChange={changeFrom} error={wrong.fromShopId} />
            <SelectField label="From storage (optional)" placeholder="Any / default" value={shown.fromStorageLocationId} options={locationOptions(fromLocations)} disabled={!shown.fromShopId || save.locked} onChange={(fromStorageLocationId) => set({ fromStorageLocationId })} />
            <Button label="Swap from / to" variant="secondary" icon="swap-vertical" disabled={isShopOnlyUser(user) || save.locked} onPress={() => change(swapped)} />
            <View style={styles.gap} />
            <SelectField label="To plant" placeholder="Select plant" value={shown.toShopId} options={plantOptions(shown.fromShopId)} disabled={save.locked} onChange={(toShopId) => set({ toShopId, toStorageLocationId: '' })} error={wrong.toShopId} />
            <SelectField label="To storage (optional)" placeholder="Any / default" value={shown.toStorageLocationId} options={locationOptions(toLocations)} disabled={!shown.toShopId || save.locked} onChange={(toStorageLocationId) => set({ toStorageLocationId })} />
            <DateField label="Transfer date" value={shown.transferDate} onChange={(transferDate) => set({ transferDate })} error={shown.transferDate > localDateString() ? 'Transfer date cannot be in the future' : wrong.transferDate} />
            <Input label="Notes" value={shown.notes} multiline editable={!save.locked} onChangeText={(notes) => set({ notes })} error={wrong.notes} />
          </FormSection>

          <FormSection title="Lines" hint={shown.fromShopId ? undefined : 'Choose the from plant to add products.'}>
            {shown.lines.map((line, index) => (
              <Card key={line.productId}>
                <LineHeader title={line.label} detail={`Available: ${line.available} ${line.uom}`} onRemove={save.locked ? undefined : () => change((f) => ({ ...f, lines: f.lines.filter((l) => l.productId !== line.productId) }))} />
                <View style={styles.row}>
                  <View style={styles.field}>
                    <Input
                      label="Qty"
                      keyboardType="decimal-pad"
                      value={line.quantity}
                      editable={!save.locked}
                      error={wrong[`items.${index}.quantity`]}
                      onChangeText={(quantity) => setLine(line.productId, { quantity })}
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
                    shopId={shown.fromShopId || undefined}
                    value={line.serials ?? []}
                    onChange={(serials) => setLine(line.productId, { serials })}
                    disabled={save.locked}
                  />
                ) : null}
              </Card>
            ))}
            {save.locked ? null : <ProductPicker shopId={shown.fromShopId || undefined} placeholder="Add a product: search by code or name" onPick={addProduct} />}
          </FormSection>
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  gap: { height: spacing.md },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
