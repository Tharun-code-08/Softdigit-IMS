import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { showToast } from '@/components/Toast';
import { UnknownBarcodeSheet } from '@/components/UnknownBarcodeSheet';
import { Button, Card, colors, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateGoodsIssue, usePostGoodsIssue } from '@/hooks/use-goods-issues';
import { useProducts } from '@/hooks/use-products';
import { useSalesOrder, useSalesOrders } from '@/hooks/use-sales-orders';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { getApiErrorMessage } from '@/lib/api-error';
import { draftKey } from '@/lib/form-draft';
import {
  goodsIssueBody,
  goodsIssueProblem,
  ISSUE_TYPES,
  linesFromSalesOrder,
  manualLine,
  type GiFormValues,
  type GiLineDraft,
  type IssueType,
} from '@/lib/goods-issue-form';
import { newIdempotencyKey } from '@/lib/idempotency';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { serialProblem } from '@/lib/serials';
import { QueuedOfflineError } from '@/lib/warehouse-queue';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

type GoodsIssueDraft = Omit<GiFormValues, 'giDate'> & { giDate: string; idempotencyKey: string };

/**
 * New goods issue, laid out as on the web: Issue Details (type, reason, sales order, date, notes), Issue Location
 * (plant, storage location) and Items (SO Qty, Batch, Issue Qty, UOM, availability). Choosing a sales order fills the
 * lines with what is still unshipped. Scanning, serial numbers, the saved draft and the offline queue stay.
 */
export default function NewGoodsIssueScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const serialsOn = useSerialsOn();
  const [shopId, setShopId] = useState(lockedShopId);
  const [issueType, setIssueType] = useState<IssueType>('Sales Order');
  const [otherReason, setOtherReason] = useState('');
  const [salesOrder, setSalesOrder] = useState<GiFormValues['salesOrder']>(null);
  const [storageLocation, setStorageLocation] = useState<GiFormValues['storageLocation']>(null);
  const [giDate, setGiDate] = useState(localDateString);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<GiLineDraft[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannerStatus, setScannerStatus] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const scannerStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);
  // Set while a saved draft is put back, so its lines and storage location are not replaced.
  const restoringShop = useRef(false);
  const restoredSalesOrder = useRef<string | null>(null);
  // Stock of products added by scanning or search, for the availability check (the plant's full list may not hold them).
  const [addedStock, setAddedStock] = useState<Record<string, number>>({});

  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  useSoleShop(shops, shopId, setShopId);
  const locations = useStorageLocations(shopId || undefined).data ?? [];
  const salesOrders = (useSalesOrders({ shopId: shopId || undefined, status: 'CONFIRMED' }).data ?? []).filter((so) => !shopId || so.shopId === shopId);
  const orderQuery = useSalesOrder(issueType === 'Sales Order' && salesOrder ? salesOrder.id : '');
  // The plant's products, for what is available to issue (as the web loads them).
  const productsQuery = useProducts({ shopId: shopId || undefined, isActive: true, limit: 500, page: 1 });
  const stock = useMemo(() => {
    const map = new Map<string, number>();
    // Products saved on the device (offline) may not carry stock: then it is unknown, and the server decides.
    if (!productsQuery.data?.fromSaved) {
      for (const product of productsQuery.data?.items ?? []) {
        const known = shopId ? product.stockByShop?.[shopId] : (product.totalStock ?? product.currentStock);
        if (known !== undefined) map.set(product.id, known);
      }
      for (const [id, qty] of Object.entries(addedStock)) map.set(id, qty);
    }
    return map;
  }, [productsQuery.data, addedStock, shopId]);

  const createGi = useCreateGoodsIssue();
  const postGi = usePostGoodsIssue();
  const busy = createGi.isPending || postGi.isPending;
  // One key per issue being entered, reused if the save is retried.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  // Keep the issue on the device while it is being entered, so a killed app or a back press does not lose the lines.
  const draft = useFormDraft<GoodsIssueDraft>({
    key: draftKey('goods-issue', user?.id),
    value: { shopId, issueType, otherReason, salesOrder, storageLocation, giDate, notes, lines, idempotencyKey },
    isEmpty: (d) => d.lines.length === 0 && !d.notes.trim() && !d.otherReason.trim(),
    restore: useCallback((d: GoodsIssueDraft & { issueReason?: string; remarks?: string }) => {
      restoringShop.current = Boolean(d.shopId) && d.shopId !== lockedShopId;
      restoredSalesOrder.current = d.salesOrder?.id ?? null;
      if (d.shopId) setShopId(d.shopId);
      // A draft kept by an older version has `issueReason` and `remarks`.
      const type = (d.issueType ?? d.issueReason) as IssueType | undefined;
      setIssueType(type && (ISSUE_TYPES as readonly string[]).includes(type) ? type : 'Sales Order');
      setOtherReason(d.otherReason ?? '');
      setSalesOrder(d.salesOrder ?? null);
      setStorageLocation(d.storageLocation ?? null);
      setGiDate(d.giDate || localDateString());
      setNotes(d.notes ?? d.remarks ?? '');
      setLines(Array.isArray(d.lines) ? d.lines.map((l) => ({ ...l, soQty: l.soQty ?? 0, batch: l.batch ?? '', issueQty: l.issueQty ?? (l as unknown as { quantity?: string }).quantity ?? '1', serials: l.serials ?? [] })) : []);
      if (d.idempotencyKey) setIdempotencyKey(d.idempotencyKey);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  });

  async function resetForm() {
    await draft.clear();
    setLines([]);
    setNotes('');
    setOtherReason('');
    setSalesOrder(null);
    setStorageLocation(null);
    setGiDate(localDateString());
    setIdempotencyKey(newIdempotencyKey());
  }

  useEffect(() => {
    if (lockedShopId) setShopId(lockedShopId);
  }, [lockedShopId]);

  // A new plant has its own storage locations.
  useEffect(() => {
    if (restoringShop.current) {
      restoringShop.current = false;
      return;
    }
    setStorageLocation(null);
  }, [shopId]);

  // Only a sales order issue links an order.
  useEffect(() => {
    if (issueType !== 'Sales Order') setSalesOrder(null);
    if (issueType !== 'Others') setOtherReason('');
  }, [issueType]);

  // The chosen sales order fills the lines with what is still unshipped.
  useEffect(() => {
    const order = orderQuery.data;
    if (!order || issueType !== 'Sales Order') return;
    // A restored draft already has this order's lines, with the quantities typed into them.
    if (restoredSalesOrder.current === order.id) {
      restoredSalesOrder.current = null;
      return;
    }
    if (!shopId) setShopId(order.shopId);
    setLines(linesFromSalesOrder(order, serialsOn));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderQuery.data, issueType]);

  const values: GiFormValues = { issueType, otherReason, salesOrder, shopId, storageLocation, giDate, notes, lines };
  const problem = goodsIssueProblem(values, stock, localDateString());

  /** Adding a product already on the issue adds one to it (same as goods receipts). */
  function addProduct(product: { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean; stockByShop?: Record<string, number>; currentStock?: number }): 'added' | 'incremented' {
    const known = shopId ? product.stockByShop?.[shopId] : undefined;
    const available = known ?? product.currentStock;
    if (available !== undefined) setAddedStock((prev) => ({ ...prev, [product.id]: available }));
    const outcome = lines.some((l) => l.productId === product.id) ? 'incremented' : 'added';
    setLines((prev) =>
      prev.some((l) => l.productId === product.id)
        ? prev.map((l) => (l.productId === product.id ? { ...l, issueQty: String((parseQuantity(l.issueQty) || 0) + 1) } : l))
        : [...prev, manualLine(product, serialsOn)],
    );
    return outcome;
  }

  function flashScannerStatus(message: string, tone: 'success' | 'error' | 'info') {
    if (scannerStatusTimer.current) clearTimeout(scannerStatusTimer.current);
    setScannerStatus({ message, tone });
    scannerStatusTimer.current = setTimeout(() => setScannerStatus(null), 2500);
  }

  async function handleScanned(code: string) {
    try {
      const result = await lookupBarcode(code, shopId || undefined);
      // The server flags double-fired scans; skip the second add.
      if (result.duplicate) return;
      if (!result.found) {
        setScannerOpen(false);
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy ?? 'ASK');
        return;
      }
      const outcome = addProduct(result.product);
      flashScannerStatus(outcome === 'incremented' ? `✓ ${result.product.productCode} quantity +1` : `✓ ${result.product.productCode} added`, 'success');
    } catch (e) {
      // Close the scanner so the error is visible in the form.
      setScannerOpen(false);
      setScanError(getApiErrorMessage(e, 'Could not look up the scanned barcode.'));
    }
  }

  const updateLine = (productId: string, patch: Partial<GiLineDraft>) => setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));

  async function onSave(mode: 'draft' | 'post') {
    if (problem) {
      Alert.alert('Not saved', problem);
      return;
    }
    // Serial-numbered lines must name the serials that leave.
    const serialIssue = lines
      .filter((l) => parseQuantity(l.issueQty) > 0)
      .map((l) => (l.serialised ? serialProblem(l.label, l.issueQty, l.serials ?? []) : null))
      .find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    let gi;
    try {
      gi = await createGi.mutateAsync({ ...goodsIssueBody(values), idempotencyKey });
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        // Stored in the device queue: the form is done, the document is not lost.
        await resetForm();
        showToast('Saved on this device. It will be sent when you are back online.', 'info', 4500);
        router.replace('/sync-status');
        return;
      }
      Alert.alert('Failed', getApiErrorMessage(err));
      return;
    }
    await resetForm();
    if (mode === 'post') {
      try {
        await postGi.mutateAsync(gi.id);
        showToast(`${gi.giNumber ?? 'Goods issue'} created and posted`);
      } catch (postErr) {
        Alert.alert('Posting failed', `${getApiErrorMessage(postErr, 'Posting failed')} — saved as draft ${gi.giNumber ?? ''}; post it from the list.`);
      }
    } else {
      showToast(`${gi.giNumber ?? 'Goods issue'} saved as draft`);
    }
    router.replace(`/goods-issues/${gi.id}`);
  }

  const soHint = issueType === 'Sales Order' ? (salesOrders.length === 0 ? 'No confirmed sales orders for this plant.' : undefined) : undefined;

  return (
    <PermissionGate permission="goods_issue:create">
      <Screen>
        <KeyboardAvoider resetKey={scannerOpen}>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {draft.restored ? (
              <Card>
                <Muted>Restored the issue you were entering.</Muted>
                <Button label="Discard and start again" variant="secondary" size="sm" onPress={() => void resetForm()} />
              </Card>
            ) : null}

            <FormSection title="Issue Details">
              <SelectField label="Issue Type" value={issueType} options={ISSUE_TYPES.map((t) => ({ value: t, label: t }))} onChange={(t) => setIssueType(t as IssueType)} />
              {issueType === 'Others' ? (
                <Input label="Other Reason *" value={otherReason} placeholder="Describe why this issue is being raised" onChangeText={setOtherReason} />
              ) : null}
              {issueType === 'Sales Order' ? (
                <>
                  <SelectField
                    label="Sales Order"
                    placeholder="Select sales order"
                    value={salesOrder?.id ?? ''}
                    options={salesOrders.map((so) => ({ value: so.id, label: so.soNumber, description: so.customer?.customerName }))}
                    onChange={(id) => {
                      const so = salesOrders.find((s) => s.id === id);
                      setSalesOrder(so ? { id: so.id, soNumber: so.soNumber } : null);
                    }}
                  />
                  {soHint ? <Muted style={styles.hint}>{soHint}</Muted> : null}
                </>
              ) : null}
              <DateField label="Issue Date" value={giDate} onChange={setGiDate} error={giDate > localDateString() ? 'Issue date cannot be in the future' : null} />
              <Input label="Notes" value={notes} placeholder="Optional notes for this issue" multiline onChangeText={setNotes} />
            </FormSection>

            <FormSection title="Issue Location">
              <SelectField
                label="Plant (Issue From)"
                required
                placeholder="Select plant"
                value={shopId}
                options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
                disabled={isShopOnlyUser(user)}
                onChange={setShopId}
              />
              <SelectField
                label="Storage Location"
                placeholder={shopId ? 'Select location (optional)' : 'Select a plant first'}
                value={storageLocation?.id ?? ''}
                disabled={!shopId}
                options={[{ value: '', label: 'None' }, ...locations.map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))]}
                onChange={(id) => {
                  const loc = locations.find((l) => l.id === id);
                  setStorageLocation(loc ? { id: loc.id, name: loc.name } : null);
                }}
              />
            </FormSection>

            <FormSection title="Items" hint={lines.length ? undefined : issueType === 'Sales Order' ? 'Choose a sales order above to fill the items, or add products below.' : undefined}>
              {lines.map((line) => {
                const available = stock.get(line.productId);
                const over = available !== undefined && parseQuantity(line.issueQty) > available;
                return (
                  <Card key={line.productId}>
                    <LineHeader
                      title={line.label}
                      detail={[line.soQty > 0 ? `SO Qty ${line.soQty}` : null, available !== undefined ? `Avail: ${available}` : null].filter(Boolean).join(' · ') || null}
                      onRemove={() => setLines((prev) => prev.filter((l) => l.productId !== line.productId))}
                    />
                    <View style={styles.row}>
                      <View style={styles.field}>
                        <Input
                          label="Issue Qty"
                          keyboardType="decimal-pad"
                          value={line.issueQty}
                          onChangeText={(issueQty) => updateLine(line.productId, { issueQty })}
                          accessibilityLabel={`Issue quantity for ${line.label}`}
                        />
                      </View>
                      <View style={styles.field}>
                        <Input label="UOM" value={line.uom} editable={false} accessibilityLabel={`Unit for ${line.label}`} />
                      </View>
                    </View>
                    {over ? <Muted style={styles.over}>{`Only ${available} available at this plant.`}</Muted> : null}
                    <Input label="Batch" value={line.batch} placeholder="Optional" onChangeText={(batch) => updateLine(line.productId, { batch })} accessibilityLabel={`Batch for ${line.label}`} />
                    {line.serialised ? (
                      <SerialLineButton
                        label={line.label}
                        quantity={line.issueQty}
                        mode="out"
                        productId={line.productId}
                        shopId={shopId || undefined}
                        value={line.serials ?? []}
                        onChange={(serials) => updateLine(line.productId, { serials })}
                      />
                    ) : null}
                  </Card>
                );
              })}

              {scanError ? <Muted style={styles.over}>{scanError}</Muted> : null}
              <Button
                label="Scan barcode"
                variant="secondary"
                onPress={() => {
                  if (!shopId) {
                    Alert.alert('Plant required', 'Select a plant first.');
                    return;
                  }
                  setScanError(null);
                  setScannerStatus(null);
                  setScannerOpen(true);
                }}
              />
              <ProductPicker shopId={shopId || undefined} placeholder="Type to add a product…" onPick={(product) => void addProduct(product)} />
            </FormSection>

            <View style={styles.save}>
              {problem ? <Muted>{problem}</Muted> : null}
              <Button label="Save as draft" variant="secondary" onPress={() => void onSave('draft')} loading={createGi.isPending && !postGi.isPending} disabled={busy} />
              <Button label="Create and post" onPress={() => void onSave('post')} loading={busy} disabled={busy} />
            </View>
          </ScrollView>
        </KeyboardAvoider>

        <BarcodeScanner
          visible={scannerOpen}
          continuous
          title="Scan items to issue"
          statusMessage={scannerStatus?.message}
          statusTone={scannerStatus?.tone}
          onClose={() => setScannerOpen(false)}
          onScanned={async (code) => {
            await handleScanned(code);
            return false;
          }}
        />

        <UnknownBarcodeSheet
          barcode={unknownBarcode}
          policy={unknownBarcodePolicy}
          shopId={shopId}
          onClose={() => {
            setUnknownBarcode(null);
            setUnknownBarcodePolicy(null);
          }}
          onResolved={(product) => {
            setUnknownBarcode(null);
            setUnknownBarcodePolicy(null);
            addProduct(product);
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  hint: { marginTop: -4, marginBottom: spacing.sm },
  over: { color: colors.danger, marginBottom: spacing.sm },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
