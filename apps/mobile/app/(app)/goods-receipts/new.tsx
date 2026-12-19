import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductImage } from '@/components/ProductImage';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { UnknownBarcodeSheet } from '@/components/UnknownBarcodeSheet';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { useCreateGoodsReceipt, usePostGoodsReceipt } from '@/hooks/use-goods-receipts';
import { newIdempotencyKey } from '@/lib/idempotency';
import { usePurchaseOrder, usePurchaseOrders } from '@/hooks/use-purchase-orders';
import { useProducts, type Product } from '@/hooks/use-products';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { useDebounce } from '@/hooks/use-debounce';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle, Title, colors, KeyboardAvoider } from '@/components/ui';
import { spacing } from '@/theme';
import { isValidDateString, localDateString } from '@/lib/local-date';
import { draftKey } from '@/lib/form-draft';
import { useFormDraft } from '@/hooks/use-form-draft';
import { QueuedOfflineError } from '@/lib/warehouse-queue';
import { parseQuantity } from '@/lib/quantity';
import { showToast } from '@/components/Toast';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { SelectField } from '@/components/SelectField';
import { formatMoney, humanizeCode } from '@/lib/format';
import { orderPricesIncludeTax, receiptRate } from '@/lib/po-form';
import { LineHeader } from '@/components/LineHeader';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';

type LineDraft = {
  productId: string;
  label: string;
  quantity: string;
  uom: string;
  purchaseRate: string;
  storageLocationId: string;
  /** YYYY-MM-DD. The API refuses to post a receipt whose lines have no expiry date. */
  expiryDate: string;
  batchNumber: string;
  /** PO mode: how much is still receivable. Receiving more is blocked. */
  remainingQty?: number;
  /** Mobile 3.4: a serial-numbered product brings in one new serial per unit. */
  serialised?: boolean;
  serials?: string[];
};

type GoodsReceiptDraft = {
  shopId: string;
  grDate?: string;
  receiptType?: 'FULL' | 'PARTIAL' | null;
  inwardShift?: 'DAY_SHIFT' | 'NIGHT_SHIFT' | '';
  supplierName: string;
  supplierRef: string;
  remarks: string;
  lines: LineDraft[];
  idempotencyKey: string;
};

export default function NewGoodsReceiptScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const { poId } = useLocalSearchParams<{ poId?: string }>();
  const poQuery = usePurchaseOrder(poId ?? '');
  const po = poId ? poQuery.data : undefined;
  const [shopId, setShopId] = useState(lockedShopId);
  const [supplierName, setSupplierName] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [grDate, setGrDate] = useState(localDateString);
  // Chosen by the person; until then the type follows the quantities against the purchase order.
  const [receiptTypeChoice, setReceiptTypeChoice] = useState<'FULL' | 'PARTIAL' | null>(null);
  const [inwardShift, setInwardShift] = useState<'DAY_SHIFT' | 'NIGHT_SHIFT' | ''>('');
  const serialsOn = useSerialsOn();
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  // Mark missing fields on the lines once the user has tried to save.
  const [showErrors, setShowErrors] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const scannerStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);

  const debouncedProductSearch = useDebounce(productSearch, 350);
  const shopsQuery = useShops();
  const shops = useMemo(
    () => (shopsQuery.data ?? []).filter((s) => s.isActive),
    [shopsQuery.data],
  );
  useSoleShop(shops, shopId, setShopId);
  const locationsQuery = useStorageLocations(shopId || undefined);
  const locations = useMemo(
    () => (locationsQuery.data ?? []).filter((l) => l.isActive),
    [locationsQuery.data],
  );
  const defaultLocationId = locations[0]?.id ?? '';

  const productsQuery = useProducts({
    shopId: shopId || undefined,
    isActive: true,
    search: debouncedProductSearch.trim() || undefined,
    limit: 30,
    page: 1,
  });
  const createGr = useCreateGoodsReceipt();
  const postGr = usePostGoodsReceipt();
  const busy = createGr.isPending || postGr.isPending;
  // One key per receipt being entered, reused if the save is retried.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  // Standalone receipts are kept on the device while being entered. Receipts
  // against a purchase order are rebuilt from the order's open lines instead.
  const draft = useFormDraft<GoodsReceiptDraft>({
    key: poId ? null : draftKey('goods-receipt', user?.id),
    value: { shopId, grDate, receiptType: receiptTypeChoice, inwardShift, supplierName, supplierRef, remarks, lines, idempotencyKey },
    isEmpty: (d) => d.lines.length === 0 && !d.supplierName.trim() && !d.remarks.trim() && !d.supplierRef.trim(),
    restore: useCallback((d: GoodsReceiptDraft) => {
      if (d.shopId) setShopId(d.shopId);
      if (d.grDate) setGrDate(d.grDate);
      setReceiptTypeChoice(d.receiptType ?? null);
      setInwardShift(d.inwardShift ?? '');
      setSupplierName(d.supplierName ?? '');
      setSupplierRef(d.supplierRef ?? '');
      setRemarks(d.remarks ?? '');
      setLines(Array.isArray(d.lines) ? d.lines : []);
      if (d.idempotencyKey) setIdempotencyKey(d.idempotencyKey);
    }, []),
  });

  async function resetForm() {
    await draft.clear();
    setLines([]);
    setSupplierName('');
    setSupplierRef('');
    setRemarks('');
    setGrDate(localDateString());
    setReceiptTypeChoice(null);
    setInwardShift('');
    setIdempotencyKey(newIdempotencyKey());
  }

  // Eligible POs for "receive against a purchase order" (blank mode only).
  const eligiblePosQuery = usePurchaseOrders(
    !poId && shopId ? { shopId, status: 'CONFIRMED', limit: 20 } : {},
  );
  const eligiblePos = useMemo(
    () =>
      poId || !shopId
        ? []
        : (eligiblePosQuery.data?.items ?? []).filter(
            (p) => p.lifecycleStatus === 'CONFIRMED' || p.lifecycleStatus === 'PARTIALLY_RECEIVED',
          ),
    [poId, shopId, eligiblePosQuery.data],
  );

  useEffect(() => {
    if (lockedShopId) setShopId(lockedShopId);
  }, [lockedShopId]);

  // PO mode: lock shop + supplier to the PO and prefill all open lines with
  // their pending quantities. Re-runs only when a different PO loads.
  useEffect(() => {
    if (!po) return;
    setShopId(po.shopId);
    setSupplierName(po.supplier);
    const progressByProduct = new Map(
      (po.receiptProgress ?? []).map((rp) => [rp.productId, rp]),
    );
    setLines(
      po.items
        .map((item): LineDraft | null => {
          const progress = progressByProduct.get(item.productId);
          const remaining = progress ? progress.remainingQty : item.orderQty;
          if (remaining <= 0) return null;
          return {
            productId: item.productId,
            label: `${item.product?.productCode ?? ''} — ${item.product?.description ?? item.lineDescription ?? ''}`,
            quantity: String(remaining),
            uom: (item.product as { uom?: string } | undefined)?.uom ?? 'UNIT',
            // MRP pricing: the order's rate includes GST, which is not part of stock value, so the receipt starts without it (as on the web).
            purchaseRate: String(receiptRate(po.remarks, item.productId, Number(item.rate ?? 0))),
            storageLocationId: '',
            // Chosen per line: defaulting to today would record goods as expiring now.
            expiryDate: '',
            batchNumber: '',
            remainingQty: remaining,
            serialised: serialsOn && Boolean((item.product as { isSerialised?: boolean } | undefined)?.isSerialised),
            serials: [],
          };
        })
        .filter((l): l is LineDraft => l !== null),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [po?.id]);

  const poReceivable =
    !po || po.lifecycleStatus === 'CONFIRMED' || po.lifecycleStatus === 'PARTIALLY_RECEIVED';

  /** Reports what actually happened so callers never claim a line was added when it was not. */
  function addLine(
    product: Pick<Product, 'id' | 'productCode' | 'description' | 'uom' | 'purchasePrice' | 'isSerialised'>,
  ): 'added' | 'incremented' | 'at-limit' | 'not-on-po' {
    const current = lines.find((l) => l.productId === product.id);
    if (po && !current) {
      setScanError(`${product.productCode} is not on purchase order ${po.poNumber}.`);
      return 'not-on-po';
    }
    const atLimit =
      current?.remainingQty != null && (Number(current.quantity) || 0) >= current.remainingQty;
    const outcome = !current ? 'added' : atLimit ? 'at-limit' : 'incremented';
    setScanError(null);
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        // Scanning the same product again bumps the quantity (capped at the
        // PO's pending quantity when receiving against a PO).
        return prev.map((l) => {
          if (l.productId !== product.id) return l;
          const next = (Number(l.quantity) || 0) + 1;
          const capped = l.remainingQty != null ? Math.min(next, l.remainingQty) : next;
          return { ...l, quantity: String(capped) };
        });
      }
      return [
        ...prev,
        {
          productId: product.id,
          label: `${product.productCode} — ${product.description}`,
          quantity: '1',
          uom: product.uom,
          purchaseRate: String(product.purchasePrice ?? 0),
          serialised: serialsOn && Boolean(product.isSerialised),
          serials: [],
          storageLocationId: defaultLocationId,
          // Chosen per line from the calendar (the API requires one).
          expiryDate: '',
          batchNumber: '',
        },
      ];
    });
    setProductSearch('');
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
      // Server flags double-fired scans (same user + code in a short window):
      // the product still resolves, but we skip the quantity bump.
      if (result.duplicate) return;
      if (!result.found) {
        if (po) {
          // Show the error inside the scanner so it's visible while it stays open.
          flashScannerStatus(`Not on PO: "${result.barcode}"`, 'error');
          return;
        }
        // Hand off to the recovery sheet: create or link, then add the line.
        setScannerOpen(false);
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy ?? 'ASK');
        return;
      }
      const productCode = result.product.productCode;
      switch (addLine(result.product)) {
        case 'not-on-po':
          flashScannerStatus(`Not on PO: ${productCode}`, 'error');
          break;
        case 'at-limit':
          flashScannerStatus(`${productCode}: full PO quantity already entered`, 'info');
          break;
        case 'incremented':
          flashScannerStatus(`✓ ${productCode} quantity +1`, 'success');
          break;
        default:
          flashScannerStatus(`✓ ${productCode} added`, 'success');
      }
    } catch (e) {
      // Close scanner so error is visible in the form.
      setScannerOpen(false);
      setScanError(getApiErrorMessage(e, 'Could not look up the scanned barcode.'));
    }
  }

  function removeLine(productId: string) {
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  }

  function updateLine(productId: string, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));
  }

  async function onSave(mode: 'draft' | 'post' = 'draft') {
    if (!shopId) {
      Alert.alert('Shop required', 'Select a shop.');
      return;
    }
    if (!grDate || grDate > localDateString()) {
      Alert.alert('Date needed', !grDate ? 'Date is required' : 'The receipt date cannot be in the future.');
      return;
    }
    if (!supplierName.trim()) {
      Alert.alert('Supplier required', 'Supplier name is required');
      return;
    }
    if (locations.length === 0) {
      Alert.alert('No storage locations', 'This shop has no active storage locations. Create one on the web app first.');
      return;
    }
    // Over-receive guard (PO mode). The server re-validates inside the
    // transaction; this just fails fast with a line-level message.
    const overLine = lines.find(
      (l) => l.remainingQty != null && parseQuantity(String(l.quantity)) > l.remainingQty,
    );
    if (overLine) {
      Alert.alert(
        'Over-receiving blocked',
        `${overLine.label}: only ${overLine.remainingQty} pending on this purchase order.`,
      );
      return;
    }
    // Tell the user about a bad quantity instead of silently dropping the line.
    const badLine = lines.find((l) => !(parseQuantity(String(l.quantity)) > 0));
    if (badLine) {
      Alert.alert('Check quantity', `${badLine.label}: enter a quantity greater than 0.`);
      return;
    }
    const badExpiry = lines.find((l) => !isValidDateString(l.expiryDate));
    if (badExpiry) {
      setShowErrors(true);
      Alert.alert('Expiry date needed', `${badExpiry.label}: choose the expiry date.`);
      return;
    }
    const serialIssue = lines.map((l) => (l.serialised ? serialProblem(l.label, String(l.quantity), l.serials ?? []) : null)).find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    const items = lines.map((l) => ({
      productId: l.productId,
      quantity: parseQuantity(String(l.quantity)),
      uom: l.uom,
      purchaseRate: Number(l.purchaseRate),
      storageLocationId: l.storageLocationId || defaultLocationId,
      expiryDate: l.expiryDate.trim(),
      batchNumber: l.batchNumber.trim() || undefined,
      ...(l.serialised ? { serialNumbers: l.serials ?? [] } : {}),
    }));
    if (items.length === 0) {
      Alert.alert('Lines required', 'Add at least one product line.');
      return;
    }
    if (items.some((l) => !Number.isFinite(l.purchaseRate) || l.purchaseRate < 0)) {
      Alert.alert('Invalid rate', 'Each line needs a purchase rate of 0 or more.');
      return;
    }
    // FULL only when every open PO line is received in full by this receipt.
    const derivedType: 'FULL' | 'PARTIAL' = !po
      ? 'FULL'
      : lines.every((l) => l.remainingQty == null || Number(l.quantity) === l.remainingQty)
        ? 'FULL'
        : 'PARTIAL';
    const receiptType = receiptTypeChoice ?? derivedType;
    try {
      const gr = await createGr.mutateAsync({
        grDate,
        shopId,
        receiptType,
        ...(!po && inwardShift ? { inwardShift } : {}),
        receiptSource: po ? 'PURCHASE_ORDER' : 'OUTSIDE',
        purchaseOrderId: po?.id,
        supplierName: supplierName.trim(),
        supplierRef: supplierRef.trim() || undefined,
        remarks: remarks.trim() || undefined,
        items,
        idempotencyKey,
      });
      await resetForm();
      if (mode === 'post') {
        try {
          await postGr.mutateAsync(gr.id);
          showToast(`${gr.grNumber ?? 'Goods receipt'} saved and posted. Stock updated.`);
        } catch (postErr) {
          Alert.alert('Posting failed', `${getApiErrorMessage(postErr, 'Posting failed')} — saved as draft ${gr.grNumber ?? ''}; post it from the receipt.`);
        }
      } else {
        showToast('Goods receipt saved as draft');
      }
      router.replace(`/goods-receipts/${gr.id}`);
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        // Stored in the device queue: the form is done, the document is not lost.
        await resetForm();
        showToast('Saved on this device. It will be sent when you are back online.', 'info', 4500);
        router.replace('/sync-status');
        return;
      }
      Alert.alert('Failed', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="goods_receipt:create">
      <Screen>
        <KeyboardAvoider resetKey={scannerOpen}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {po ? <Title>{`Receive against ${po.poNumber}`}</Title> : null}
          {po && orderPricesIncludeTax(po.remarks) ? <Muted>The order’s rates include GST. Each purchase rate below is without it, because GST is not part of what the stock costs.</Muted> : null}
          {draft.restored ? (
            <Card>
              <Muted>Restored the receipt you were entering.</Muted>
              <Button label="Discard and start again" variant="secondary" size="sm" onPress={() => void resetForm()} />
            </Card>
          ) : null}

          {poId && poQuery.isLoading ? <Muted>Loading purchase order…</Muted> : null}
          {poId && poQuery.isError ? (
            <Muted style={styles.error}>
              {getApiErrorMessage(poQuery.error, 'Could not load the purchase order.')}
            </Muted>
          ) : null}
          {po && !poReceivable ? (
            <Muted style={styles.error}>
              {`This purchase order is ${humanizeCode(po.lifecycleStatus).toLowerCase()}. Goods can only be received against confirmed or partly received orders.`}
            </Muted>
          ) : null}
          <FormSection title="Receipt Details">
            {!poId ? (
              <SelectField
                label="Purchase Order"
                placeholder="Select PO (Confirmed / Partially Received)"
                value=""
                options={eligiblePos.map((p) => ({ value: p.id, label: p.poNumber, description: `${p.supplier} · ${humanizeCode(p.lifecycleStatus)}` }))}
                onChange={(id) => router.setParams({ poId: id })}
              />
            ) : (
              <SelectField
                label="Purchase Order"
                value={po?.id ?? poId}
                options={[{ value: po?.id ?? poId, label: po ? `${po.poNumber} · ${po.supplier}` : 'Loading…' }, { value: '', label: 'None: goods bought outside a purchase order' }]}
                onChange={(id) => {
                  // Leaving the order starts a plain receipt again.
                  if (!id) {
                    router.setParams({ poId: undefined });
                    setLines([]);
                    setSupplierName('');
                  }
                }}
              />
            )}
            {!poId && eligiblePosQuery.isSuccess && eligiblePos.length === 0 ? <Muted>No confirmed purchase orders to receive against for this plant.</Muted> : null}
            <Input label="Supplier Name *" placeholder="Supplier name" value={supplierName} editable={!po} onChangeText={setSupplierName} />
            {shops.length > 0 ? (
              <SelectField
                label="Receiving plant"
                required
                placeholder="Select plant"
                value={shopId}
                options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
                disabled={Boolean(po) || isShopOnlyUser(user)}
                onChange={setShopId}
              />
            ) : null}
            <Input label="Supplier reference" placeholder="Invoice/PO reference" value={supplierRef} onChangeText={setSupplierRef} />
            <DateField label="GR Date *" value={grDate} onChange={setGrDate} error={grDate > localDateString() ? 'The receipt date cannot be in the future' : null} />
            <SelectField
              label="Receipt Type"
              required
              placeholder="Select receipt type"
              value={receiptTypeChoice ?? (!po || lines.every((l) => l.remainingQty == null || parseQuantity(String(l.quantity)) === l.remainingQty) ? 'FULL' : 'PARTIAL')}
              options={[
                { value: 'FULL', label: 'Full Receipt' },
                { value: 'PARTIAL', label: 'Partial Receipt' },
              ]}
              onChange={(t) => setReceiptTypeChoice(t as 'FULL' | 'PARTIAL')}
            />
            {!po ? (
              <SelectField
                label="Inward Shift"
                placeholder="Select inward shift"
                value={inwardShift}
                options={[
                  { value: '', label: 'None' },
                  { value: 'DAY_SHIFT', label: 'Day Shift' },
                  { value: 'NIGHT_SHIFT', label: 'Night Shift' },
                ]}
                onChange={(v) => setInwardShift(v as 'DAY_SHIFT' | 'NIGHT_SHIFT' | '')}
              />
            ) : null}
            <Input label="Remarks" placeholder="Optional notes" value={remarks} multiline onChangeText={setRemarks} />
          </FormSection>

          <FormSection title={`Items (${lines.length})`}>
          {scanError ? <Muted style={styles.error}>{scanError}</Muted> : null}
          {lines.map((line) => (
            <Card key={line.productId}>
              <LineHeader
                title={line.label}
                detail={line.remainingQty != null ? `Pending on PO: ${line.remainingQty} ${line.uom}` : null}
                onRemove={() => removeLine(line.productId)}
              />
              <View style={styles.lineRow}>
                <View style={styles.lineField}>
                  <Input
                    label="Received quantity"
                    keyboardType="decimal-pad"
                    value={line.quantity}
                    onChangeText={(q) => updateLine(line.productId, { quantity: q })}
                  />
                </View>
                <View style={styles.lineField}>
                  <Input label="UOM" value={line.uom} editable={false} accessibilityLabel={`Unit for ${line.label}`} />
                </View>
              </View>
              <View style={styles.lineRow}>
                <View style={styles.lineField}>
                  <Input
                    label="Purchase rate"
                    keyboardType="decimal-pad"
                    value={line.purchaseRate}
                    onChangeText={(r) => updateLine(line.productId, { purchaseRate: r })}
                  />
                </View>
              </View>
              <View style={styles.lineRow}>
                <View style={styles.lineField}>
                  <DateField
                    label="Expiry date"
                    value={line.expiryDate}
                    onChange={(d) => updateLine(line.productId, { expiryDate: d })}
                    minimumDate={new Date()}
                    error={showErrors && !isValidDateString(line.expiryDate) ? 'Required' : null}
                  />
                </View>
                <View style={styles.lineField}>
                  <Input
                    label="Batch number"
                    placeholder="Batch no."
                    autoCapitalize="characters"
                    value={line.batchNumber}
                    onChangeText={(b) => updateLine(line.productId, { batchNumber: b })}
                  />
                </View>
              </View>
              <SelectField
                label="Storage location"
                required
                placeholder="Location"
                value={line.storageLocationId || defaultLocationId}
                options={locations.map((loc) => ({ value: loc.id, label: loc.name || loc.code }))}
                onChange={(storageLocationId) => updateLine(line.productId, { storageLocationId })}
              />
              <View style={styles.lineTotal}>
                <Muted>Total value</Muted>
                <Text style={styles.productCode}>{formatMoney((parseQuantity(String(line.quantity)) || 0) * (Number(line.purchaseRate) || 0))}</Text>
              </View>
              {line.serialised ? (
                <SerialLineButton
                  label={line.label}
                  quantity={String(line.quantity)}
                  mode="in"
                  productId={line.productId}
                  shopId={shopId || undefined}
                  value={line.serials ?? []}
                  onChange={(serials) => updateLine(line.productId, { serials })}
                />
              ) : null}
            </Card>
          ))}

          <View style={styles.scanRow}>
            <Button
              label="Scan barcode"
              variant="secondary"
              onPress={() => {
                if (!shopId) {
                  Alert.alert('Shop required', 'Select a shop first.');
                  return;
                }
                setScanError(null);
                setScannerStatus(null);
                setScannerOpen(true);
              }}
            />
          </View>

          {!po ? (
            <>
              <Subtitle>Add product manually</Subtitle>
              <Input
                placeholder="Search products"
                value={productSearch}
                onChangeText={setProductSearch}
              />
              {!shopId ? (
                <EmptyState message="Select a shop first." />
              ) : productSearch.trim().length === 0 ? null : (productsQuery.data?.items ?? []).length === 0 ? (
                <EmptyState
                  message={
                    productsQuery.isLoading
                      ? 'Loading…'
                      : productsQuery.data?.fromSaved
                        ? 'Offline — no product saved on this device matches.'
                        : productsQuery.isError
                          ? 'Could not search products.'
                          : 'No products.'
                  }
                />
              ) : (
                <View>
                  {productsQuery.data?.fromSaved ? (
                    <Muted style={{ marginBottom: 8 }}>Offline — showing products saved on this device.</Muted>
                  ) : null}
                  {(productsQuery.data?.items ?? []).map((item) => (
                    <Pressable key={item.id} onPress={() => addLine(item)} style={styles.productPick}>
                      <ProductImage uri={item.thumbnailUrl} category={item.category} size={36} />
                      <View style={styles.productPickText}>
                        <Text style={styles.productCode}>{item.productCode}</Text>
                        <Muted>{item.description}</Muted>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          ) : null}
          </FormSection>

          <Muted style={styles.postNote}>Draft receipts do not update warehouse stock. Use Save & Post to increase on-hand quantity at the receiving plant.</Muted>
          <View style={styles.saveRow}>
            <Button label="Save as Draft" variant="secondary" onPress={() => void onSave('draft')} loading={createGr.isPending && !postGr.isPending} disabled={!poReceivable || busy} />
            <Button label="Save & Post" onPress={() => void onSave('post')} loading={busy} disabled={!poReceivable || busy} />
          </View>
        </ScrollView>
        </KeyboardAvoider>

        <BarcodeScanner
          visible={scannerOpen}
          continuous
          title="Scan items to receive"
          statusMessage={scannerStatus?.message}
          statusTone={scannerStatus?.tone}
          onClose={() => setScannerOpen(false)}
          onScanned={async (code) => {
            await handleScanned(code);
            return false; // stay open; scanner lock + cooldown prevent double-adds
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
            addLine(product);
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
    marginBottom: 8,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { fontSize: 14, color: colors.text },
  error: { color: colors.danger, marginBottom: spacing.md },
  lineRow: { flexDirection: 'row', gap: spacing.md },
  lineField: { flex: 1 },
  postNote: { marginBottom: spacing.sm },
  saveRow: { gap: spacing.sm, marginBottom: spacing.xl },
  lineTotal: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  scanRow: { marginBottom: spacing.md },
  productPick: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  productPickText: { flex: 1, marginLeft: spacing.md },
  productCode: { color: colors.text, fontWeight: '600' },
});
