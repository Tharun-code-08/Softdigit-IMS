import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductImage } from '@/components/ProductImage';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { UnknownBarcodeSheet } from '@/components/UnknownBarcodeSheet';
import { OrderToReceiveSheet } from '@/components/OrderToReceiveSheet';
import { SupplierPicker } from '@/components/SupplierPicker';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useCreateGoodsReceipt } from '@/hooks/use-goods-receipts';
import { usePurchaseOrder } from '@/hooks/use-purchase-orders';
import { useProducts, type Product } from '@/hooks/use-products';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { useDebounce } from '@/hooks/use-debounce';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle, Title, colors } from '@/components/ui';
import { spacing } from '@/theme';
import { localDateString } from '@/lib/local-date';
import { draftKey } from '@/lib/form-draft';
import { useFormDraft } from '@/hooks/use-form-draft';
import { AlreadyQueuedError, DocumentRefusedError, queuedDocument, QueuedOfflineError } from '@/lib/warehouse-queue';
import type { OfflineOperation } from '@/lib/offline-queue';
import { newIdempotencyKey } from '@/lib/idempotency';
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
import { useScreenOpen } from '@/hooks/use-screen-open';
import {
  addToReceipt,
  enteredOf,
  keepsEnteredLines,
  lineErrors,
  receiptBody,
  receiptFormFromPayload,
  receiptProblem,
  splitLine,
  typeFromLines,
  withLineIds,
  type ReceiptForm,
  type ReceiptLine,
  type ReceiptProblem,
} from '@/lib/receipt-form';

type ReceiptDraft = ReceiptForm & { idempotencyKey: string };
type ServerError = { message: string; fields: Record<string, string>; lines: Record<string, Record<string, string>> };
/** A line not yet named: a queued document kept by an earlier build has only product ids. */
const UNNAMED = 'Product';

const emptyReceipt = (shopId: string): ReceiptForm => ({
  shopId,
  grDate: localDateString(),
  receiptType: null,
  inwardShift: '',
  supplierName: '',
  supplierRef: '',
  remarks: '',
  lines: [],
});

/** What a kept or queued entry holds, made whole: earlier builds left some of it out. */
function formFrom(kept: Partial<ReceiptForm>, shopId: string): ReceiptForm {
  const base = emptyReceipt(shopId);
  return {
    shopId: kept.shopId || base.shopId,
    grDate: kept.grDate || base.grDate,
    receiptType: kept.receiptType ?? null,
    inwardShift: kept.inwardShift ?? '',
    supplierName: kept.supplierName ?? '',
    supplierRef: kept.supplierRef ?? '',
    remarks: kept.remarks ?? '',
    lines: Array.isArray(kept.lines) ? withLineIds(kept.lines) : [],
    orderId: kept.orderId,
  };
}

/** What a person can change on a receipt against an order, to tell a touched entry from a filled-in one. */
function typedSignature(d: ReceiptForm): string {
  return JSON.stringify([
    d.grDate,
    d.receiptType,
    d.supplierRef,
    d.remarks,
    d.lines.map((l) => [l.productId, l.quantity, l.purchaseRate, l.storageLocationId, l.expiryDate, l.batchNumber, l.serials ?? []]),
  ]);
}

export default function NewGoodsReceiptScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  // `queued`: the refused document being corrected (from Sync status).
  const { poId, queued } = useLocalSearchParams<{ poId?: string; queued?: string }>();
  const poQuery = usePurchaseOrder(poId ?? '');
  const po = poId ? poQuery.data : undefined;
  const serialsOn = useSerialsOn();

  const [form, setForm] = useState<ReceiptForm>(() => emptyReceipt(lockedShopId));
  const set = (patch: Partial<ReceiptForm>) => setForm((f) => ({ ...f, ...patch }));
  const { shopId, lines } = form;
  // The lines as they are right now, for scans that arrive between two renders.
  const linesRef = useRef<ReceiptLine[]>(lines);
  linesRef.current = lines;

  // One key per receipt being entered, reused if the save is retried.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [replaces, setReplaces] = useState(queued);
  const [stuck, setStuck] = useState<OfflineOperation | null | undefined>(undefined);
  const [seeded, setSeeded] = useState(false);
  const [problem, setProblem] = useState<ReceiptProblem | null>(null);
  const [serverError, setServerError] = useState<ServerError | null>(null);
  const [saving, setSaving] = useState<'draft' | 'post' | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [pickingSupplier, setPickingSupplier] = useState(false);
  const [orderSheet, setOrderSheet] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannerStatus, setScannerStatus] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const scannerStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);

  const debouncedProductSearch = useDebounce(productSearch, 350);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  // Against an order the shop is the order's own.
  useSoleShop(poId ? [] : shops, shopId, (id) => set({ shopId: id }));
  const locationsQuery = useStorageLocations(shopId || undefined);
  const locations = useMemo(() => (locationsQuery.data ?? []).filter((l) => l.isActive), [locationsQuery.data]);
  const defaultLocationId = locations[0]?.id ?? '';

  const productsQuery = useProducts({
    shopId: shopId || undefined,
    isActive: true,
    search: debouncedProductSearch.trim() || undefined,
    limit: 30,
    page: 1,
  });
  const createGr = useCreateGoodsReceipt();
  const busy = saving !== null;

  // What the order's lines looked like as filled in: until something differs there is nothing to keep.
  const untouchedOrder = useRef('');
  // Raised when a kept entry is thrown away, so that the order's lines are filled in again.
  const [refill, setRefill] = useState(0);
  const prefilled = useRef('');
  const screenOpen = useScreenOpen();

  // What is being entered is kept on the device: one for receipts without an order, one per order, one per correction.
  const draftName = queued ? `goods-receipt:queued:${queued}` : !poId ? 'goods-receipt' : po ? `goods-receipt:order:${poId}` : null;
  const draft = useFormDraft<ReceiptDraft>({
    key: draftName ? draftKey(draftName, user) : null,
    value: { ...form, idempotencyKey },
    isEmpty: (d) =>
      queued
        ? d.lines.length === 0
        : poId
          ? d.lines.length === 0 || typedSignature(d) === untouchedOrder.current
          : d.lines.length === 0 && !d.supplierName.trim() && !d.remarks.trim() && !d.supplierRef.trim(),
    restore: useCallback(
      (d: ReceiptDraft) => {
        setForm(formFrom(d, lockedShopId));
        if (d.idempotencyKey) setIdempotencyKey(d.idempotencyKey);
      },
      [lockedShopId],
    ),
  });

  // The refused document: its reason is shown, and its form filled in unless a correction is already half typed.
  useEffect(() => {
    if (!queued) return;
    let cancelled = false;
    void queuedDocument(queued)
      .catch(() => null)
      .then((row) => {
        if (!cancelled) setStuck(row);
      });
    return () => {
      cancelled = true;
    };
  }, [queued]);

  useEffect(() => {
    // Once it is finished there is nothing to correct, and what was sent is not kept.
    if (!queued || stuck?.state !== 'conflict' || !draft.ready || seeded) return;
    // A half-typed correction can be for another order than the link names, or for none: the link follows it first.
    if (draft.restored && form.orderId !== undefined && form.orderId !== (poId ?? '')) {
      router.setParams({ poId: form.orderId || undefined });
      return;
    }
    const kept = (stuck.form as ReceiptForm | undefined) ?? receiptFormFromPayload(stuck.payload);
    const restored = formFrom(kept, lockedShopId);
    if (!draft.restored) setForm(restored);
    if (stuck.refusal) {
      setServerError({ message: stuck.refusal.message, fields: stuck.refusal.fields, lines: lineErrors(stuck.refusal.fields, restored.lines) });
    }
    setSeeded(true);
  }, [queued, stuck, draft.ready, draft.restored, seeded, lockedShopId, form.orderId, poId]);

  async function resetForm() {
    await draft.clear();
    setForm(emptyReceipt(lockedShopId || shopId));
    setIdempotencyKey(newIdempotencyKey());
    setProblem(null);
    setServerError(null);
  }

  useEffect(() => {
    if (lockedShopId) setForm((f) => ({ ...f, shopId: lockedShopId }));
  }, [lockedShopId]);

  // Against an order: the shop and supplier are the order's, and its open lines are filled in, once per order.
  // A kept or refused entry is laid over them.
  useEffect(() => {
    if (!po) {
      // Left the order: coming back to it fills it in again.
      prefilled.current = '';
      return;
    }
    if (!draft.ready || (queued && !seeded) || prefilled.current === `${po.id}:${refill}`) return;
    prefilled.current = `${po.id}:${refill}`;
    // A correction's lines are for the order it was made against, until the form says otherwise.
    const linesOrderId = form.orderId ?? (stuck?.payload as { purchaseOrderId?: string } | undefined)?.purchaseOrderId;
    const keep = keepsEnteredLines(lines.length, draft.restored, queued ? { linesOrderId, orderId: po.id } : null);
    // Nothing was kept, so this is a new receipt with a key of its own.
    if (!keep) setIdempotencyKey(newIdempotencyKey());

    const remaining = new Map<string, number>();
    const progress = new Map((po.receiptProgress ?? []).map((rp) => [rp.productId, rp.remainingQty]));
    for (const item of po.items) {
      remaining.set(item.productId, progress.get(item.productId) ?? (remaining.get(item.productId) ?? 0) + item.orderQty);
    }
    const open: ReceiptLine[] = [];
    for (const item of po.items) {
      const left = remaining.get(item.productId) ?? 0;
      if (left <= 0 || open.some((l) => l.productId === item.productId)) continue;
      open.push({
        lineId: `po-${item.productId}`,
        productId: item.productId,
        label: `${item.product?.productCode ?? ''} — ${item.product?.description ?? item.lineDescription ?? ''}`,
        quantity: String(left),
        // The product's own unit. 'UNIT' only where an answer has none: it is then read from the product below.
        uom: item.product?.uom || 'UNIT',
        // MRP pricing: the order's rate includes GST, which is not part of stock value, so the receipt starts without it (as on the web).
        purchaseRate: String(receiptRate(po.remarks, item.productId, Number(item.rate ?? 0))),
        storageLocationId: '',
        expiryDate: '',
        batchNumber: '',
        remainingQty: left,
        serials: [],
      });
    }
    untouchedOrder.current = typedSignature({ ...emptyReceipt(po.shopId), supplierName: po.supplier, lines: open });
    setForm((f) => ({
      ...f,
      shopId: po.shopId,
      supplierName: po.supplier,
      orderId: po.id,
      // What was entered stays, held against what the order still waits for now.
      lines: keep ? f.lines.map((line) => ({ ...line, remainingQty: remaining.get(line.productId) ?? 0 })) : open,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [po?.id, draft.ready, refill, seeded]);

  // Unit, serial numbers and the expiry rule of lines that came without them.
  const unread = [...new Set(lines.filter((l) => l.expiry === undefined).map((l) => l.productId))].sort().join(',');
  useEffect(() => {
    if (!unread) return;
    let cancelled = false;
    void fetchProductFacts(unread.split(',')).then((facts) => {
      if (cancelled || facts.size === 0) return;
      setForm((f) => ({
        ...f,
        lines: f.lines.map((line) => {
          const product = facts.get(line.productId);
          if (!product || line.expiry !== undefined) return line;
          return {
            ...line,
            expiry: product.expiryTracking ?? 'OPTIONAL',
            uom: (!line.uom || line.uom === 'UNIT') && product.uom ? product.uom : line.uom,
            serialised: serialsOn && Boolean(product.isSerialised),
            label: line.label === UNNAMED ? `${product.productCode} — ${product.description}` : line.label,
          };
        }),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [unread, serialsOn]);

  const poReceivable = !po || po.lifecycleStatus === 'CONFIRMED' || po.lifecycleStatus === 'PARTIALLY_RECEIVED';
  const stillOpen = useMemo(() => {
    if (!po) return null;
    const rows = po.receiptProgress?.length
      ? po.receiptProgress.map((r) => [r.productId, r.remainingQty] as const)
      : po.items.map((i) => [i.productId, i.orderQty] as const);
    return new Map(rows.filter(([, left]) => left > 0));
  }, [po]);

  const correctionGone = !!queued && stuck !== undefined && (!stuck || stuck.state !== 'conflict');
  // Against an order the order must be read first: without it the receipt would be saved as bought outside one.
  const cannotSave = busy || !draft.ready || !poReceivable || (!!poId && !po) || (!!queued && !seeded) || correctionGone;

  function flashScannerStatus(message: string, tone: 'success' | 'error' | 'info') {
    if (scannerStatusTimer.current) clearTimeout(scannerStatusTimer.current);
    setScannerStatus({ message, tone });
    scannerStatusTimer.current = setTimeout(() => setScannerStatus(null), 2500);
  }

  /** Adds a scanned or picked product, and says what happened. */
  function add(
    product: Pick<Product, 'id' | 'productCode' | 'description' | 'uom' | 'purchasePrice' | 'isSerialised'> & Partial<Pick<Product, 'expiryTracking'>>,
    quantity: number,
    said: string,
  ) {
    const outcome = addToReceipt(
      linesRef.current,
      {
        productId: product.id,
        label: `${product.productCode} — ${product.description}`,
        uom: product.uom,
        purchaseRate: String(product.purchasePrice ?? 0),
        serialised: serialsOn && Boolean(product.isSerialised),
        expiry: product.expiryTracking,
      },
      quantity,
      { order: !!poId, storageLocationId: defaultLocationId },
    );
    const code = product.productCode;
    let message = `✓ ${said}`;
    let tone: 'success' | 'error' | 'info' = 'success';
    if (outcome.kind === 'not-on-order') {
      message = `Not on this order: ${code}`;
      tone = 'error';
    } else if (outcome.kind === 'full') {
      message = `${code}: all that was ordered is already entered`;
      tone = 'info';
    } else if (outcome.kind === 'too-many') {
      message = `${code}: only ${outcome.left} still to come, and this pack holds ${quantity}. Type the quantity.`;
      tone = 'error';
    } else {
      linesRef.current = outcome.lines;
      set({ lines: outcome.lines });
      setProblem(null);
    }
    setScanError(tone === 'error' ? message : null);
    flashScannerStatus(message, tone);
    setProductSearch('');
  }

  async function handleScanned(code: string) {
    try {
      const result = await scanForDocument(code, shopId || undefined);
      if (result.kind === 'repeat') return;
      if (result.kind === 'refused') return flashScannerStatus(result.message, 'error');
      if (result.kind === 'unknown') {
        // Show it inside the scanner, so it is seen while the scanner stays open.
        if (poId) return flashScannerStatus(`Not on this order: "${result.barcode}"`, 'error');
        setScannerOpen(false);
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy);
        return;
      }
      add(result.product, result.quantity, result.message);
    } catch (e) {
      // Close scanner so error is visible in the form.
      setScannerOpen(false);
      setScanError(getApiErrorMessage(e, 'Could not look up the scanned barcode.'));
    }
  }

  function updateLine(lineId: string, patch: Partial<ReceiptLine>) {
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.lineId === lineId ? { ...l, ...patch } : l)) }));
    setProblem((p) => (p?.lineId === lineId ? null : p));
  }

  async function onSave(mode: 'draft' | 'post') {
    if (cannotSave) return;
    if (locations.length === 0 && lines.some((l) => !l.storageLocationId)) {
      Alert.alert('No storage locations', 'This shop has no active storage locations, or they could not be loaded. Create one on the web app first.');
      return;
    }
    const found = receiptProblem(form, localDateString(), { post: mode === 'post' });
    setProblem(found);
    if (found) {
      Alert.alert('Not saved', found.message);
      return;
    }
    const body = receiptBody(form, { purchaseOrderId: po?.id, receiptType: form.receiptType ?? typeFromLines(lines, stillOpen), defaultLocationId });
    setSaving(mode);
    setServerError(null);
    try {
      const saved = await createGr.mutateAsync({ ...body, idempotencyKey, post: mode === 'post', form, replaces });
      await resetForm();
      const name = saved.documentNumber ?? 'Goods receipt';
      // The phone cannot change a saved draft: a missing date is added on the website.
      const dateHint = /expiry date is required/i.test(saved.postError ?? '') ? ' Add the date to this draft on the website.' : '';
      if (mode === 'post' && !saved.posted) Alert.alert('Saved as a draft', `${name} was not posted: ${saved.postError ?? 'open it and post it.'}${dateHint}`);
      // Saved as a draft after "Save & Post" was already on its way: what really became of it is said.
      else showToast(saved.posted ? `${name} saved and posted. Stock updated.` : saved.postError ? `${name} saved. ${saved.postError}` : `${name} saved as draft`);
      // Nobody who has left this screen meanwhile is moved.
      if (screenOpen()) router.replace(`/goods-receipts/${saved.documentId}` as Href);
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        // Stored in the device queue: the form is done, the document is not lost.
        await resetForm();
        showToast(err.message, 'info', 4500);
        if (screenOpen()) router.replace('/sync-status' as Href);
        return;
      }
      if (err instanceof AlreadyQueuedError) {
        // The form stays as it is: it takes a new key only when the person says so.
        Alert.alert('Already on this phone', err.message, [
          { text: 'Stay here', style: 'cancel' },
          { text: 'Open Sync status', onPress: () => router.push('/sync-status' as Href) },
          { text: 'Save this one too', onPress: () => setIdempotencyKey(newIdempotencyKey()) },
        ]);
        return;
      }
      const refusal = describeError(err);
      if (err instanceof DocumentRefusedError) {
        if (err.keptRowId) setReplaces(err.keptRowId);
        setIdempotencyKey(newIdempotencyKey());
      }
      setServerError({ message: refusal.message, fields: refusal.fields, lines: lineErrors(refusal.fields, lines) });
      Alert.alert('Not saved', refusal.message);
    } finally {
      setSaving(null);
    }
  }

  const derivedType = typeFromLines(lines, stillOpen);
  const lineProblem = (lineId: string, field: ReceiptProblem['field']) => (problem?.lineId === lineId && problem.field === field ? problem.message : null);
  const lineError = (lineId: string, field: string, own?: ReceiptProblem['field']) => serverError?.lines[lineId]?.[field] ?? (own ? lineProblem(lineId, own) : null);

  return (
    <PermissionGate permission="goods_receipt:create">
      <Screen
        resetKey={`${scannerOpen}:${unknownBarcode ?? ''}:${orderSheet}`}
        footer={
          <>
            {serverError || problem ? (
              <Text style={styles.error} accessibilityRole="alert">
                {serverError?.message ?? problem?.message}
              </Text>
            ) : null}
            <View style={styles.saveRow}>
              <View style={styles.saveButton}>
                <Button label="Save as Draft" variant="secondary" onPress={() => void onSave('draft')} loading={saving === 'draft'} disabled={cannotSave} />
              </View>
              <View style={styles.saveButton}>
                <Button label="Save & Post" onPress={() => void onSave('post')} loading={saving === 'post'} disabled={cannotSave} />
              </View>
            </View>
          </>
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {po ? <Title>{`Receive against ${po.poNumber}`}</Title> : null}
          {po && orderPricesIncludeTax(po.remarks) ? <Muted>The order’s rates include GST. Each purchase rate below is without it, because GST is not part of what the stock costs.</Muted> : null}
          {queued ? (
            <Card>
              <Muted>{correctionGone ? 'This document is no longer waiting to be corrected. Look in Sync status.' : 'Correct what was refused, then save. It replaces the document waiting on this phone.'}</Muted>
            </Card>
          ) : draft.restored ? (
            <Card>
              <Muted>Restored the receipt you were entering.</Muted>
              <Button label="Discard and start again" variant="secondary" size="sm" onPress={() => void resetForm().then(() => setRefill((n) => n + 1))} />
            </Card>
          ) : null}

          {poId && poQuery.isLoading ? <Muted>Loading purchase order…</Muted> : null}
          {poId && poQuery.isError ? <Muted style={styles.error}>{getApiErrorMessage(poQuery.error, 'Could not load the purchase order.')}</Muted> : null}
          {po && !poReceivable ? (
            <Muted style={styles.error}>
              {`This purchase order is ${humanizeCode(po.lifecycleStatus).toLowerCase()}. Goods can only be received against confirmed or partly received orders.`}
            </Muted>
          ) : null}

          <FormSection title="Receipt Details">
            {!poId ? (
              <View style={styles.block}>
                <Button label="Receive against a purchase order" icon="document-text-outline" variant="secondary" disabled={!shopId} onPress={() => setOrderSheet(true)} />
              </View>
            ) : (
              <View style={styles.block}>
                <Muted>{po ? `Against ${po.poNumber} · ${po.supplier}` : 'Against a purchase order'}</Muted>
                <Button
                  label="Not against a purchase order"
                  variant="ghost"
                  size="sm"
                  onPress={() => {
                    // Leaving the order starts a plain receipt again: what is typed from here on is for no order.
                    router.setParams({ poId: undefined });
                    set({ lines: [], supplierName: '', orderId: '' });
                  }}
                />
              </View>
            )}
            {shops.length > 0 ? (
              <SelectField
                label="Receiving plant"
                required
                placeholder="Select plant"
                value={shopId}
                options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
                disabled={Boolean(poId) || isShopOnlyUser(user)}
                onChange={(id) => set({ shopId: id })}
                error={serverError?.fields.shopId}
              />
            ) : null}
            <Input label="Supplier Name *" placeholder="Supplier name" value={form.supplierName} editable={!poId} onChangeText={(supplierName) => set({ supplierName })} error={serverError?.fields.supplierName} />
            {!poId ? (
              pickingSupplier ? (
                <View style={styles.block}>
                  <SupplierPicker
                    onPick={(supplier) => {
                      set({ supplierName: supplier.supplierName });
                      setPickingSupplier(false);
                    }}
                  />
                </View>
              ) : (
                <View style={styles.block}>
                  <Button label="Choose from your suppliers" variant="ghost" size="sm" onPress={() => setPickingSupplier(true)} />
                </View>
              )
            ) : null}
            <Input label="Supplier reference" placeholder="Invoice/PO reference" value={form.supplierRef} onChangeText={(supplierRef) => set({ supplierRef })} error={serverError?.fields.supplierRef} />
            <DateField label="GR Date *" value={form.grDate} onChange={(grDate) => set({ grDate })} error={form.grDate > localDateString() ? 'The receipt date cannot be in the future' : serverError?.fields.grDate} />
            <SelectField
              label="Receipt Type"
              required
              placeholder="Select receipt type"
              value={form.receiptType ?? derivedType}
              options={[
                { value: 'FULL', label: 'Full Receipt' },
                { value: 'PARTIAL', label: 'Partial Receipt' },
              ]}
              onChange={(t) => set({ receiptType: t as 'FULL' | 'PARTIAL' })}
            />
            {!poId ? (
              <SelectField
                label="Inward Shift"
                placeholder="Select inward shift"
                value={form.inwardShift}
                options={[
                  { value: '', label: 'None' },
                  { value: 'DAY_SHIFT', label: 'Day Shift' },
                  { value: 'NIGHT_SHIFT', label: 'Night Shift' },
                ]}
                onChange={(v) => set({ inwardShift: v as ReceiptForm['inwardShift'] })}
              />
            ) : null}
            <Input label="Remarks" placeholder="Optional notes" value={form.remarks} multiline onChangeText={(remarks) => set({ remarks })} error={serverError?.fields.remarks} />
          </FormSection>

          <FormSection title={`Items (${lines.length})`}>
            {scanError ? <Muted style={styles.error}>{scanError}</Muted> : null}
            {lines.map((line) => (
              <Card key={line.lineId}>
                <LineHeader
                  title={line.label}
                  detail={line.remainingQty != null ? `Still to come on the order: ${line.remainingQty}${enteredOf(lines, line.productId) > line.remainingQty ? ' (too many entered)' : ''}` : null}
                  onRemove={() => {
                    set({ lines: lines.filter((l) => l.lineId !== line.lineId) });
                    setProblem(null);
                  }}
                />
                <View style={styles.lineRow}>
                  <View style={styles.lineField}>
                    <Input
                      label="Received quantity"
                      keyboardType="decimal-pad"
                      value={line.quantity}
                      error={lineError(line.lineId, 'quantity', 'quantity')}
                      onChangeText={(quantity) => updateLine(line.lineId, { quantity })}
                    />
                  </View>
                  <View style={styles.lineField}>
                    <Input label="UOM" value={line.uom} editable={false} error={lineError(line.lineId, 'uom')} accessibilityLabel={`Unit for ${line.label}`} />
                  </View>
                </View>
                <Input
                  label="Purchase rate"
                  keyboardType="decimal-pad"
                  value={line.purchaseRate}
                  error={lineError(line.lineId, 'purchaseRate', 'purchaseRate')}
                  onChangeText={(purchaseRate) => updateLine(line.lineId, { purchaseRate })}
                />
                {line.expiry !== 'NONE' ? (
                  <>
                    <DateField
                      label={line.expiry === 'MANDATORY' ? 'Expiry date (needed to post)' : 'Expiry date (optional)'}
                      value={line.expiryDate}
                      onChange={(expiryDate) => updateLine(line.lineId, { expiryDate })}
                      minimumDate={new Date()}
                      error={lineError(line.lineId, 'expiryDate', 'expiryDate')}
                    />
                    {line.expiryDate && line.expiry !== 'MANDATORY' ? (
                      <Button label="Clear the expiry date" variant="ghost" size="sm" onPress={() => updateLine(line.lineId, { expiryDate: '' })} />
                    ) : null}
                  </>
                ) : null}
                <Input
                  label="Batch number"
                  placeholder="Batch no."
                  autoCapitalize="characters"
                  value={line.batchNumber}
                  error={lineError(line.lineId, 'batchNumber')}
                  onChangeText={(batchNumber) => updateLine(line.lineId, { batchNumber })}
                />
                <SelectField
                  label="Storage location"
                  required
                  placeholder="Location"
                  value={line.storageLocationId || defaultLocationId}
                  options={locations.map((loc) => ({ value: loc.id, label: loc.name || loc.code }))}
                  onChange={(storageLocationId) => updateLine(line.lineId, { storageLocationId })}
                  error={lineError(line.lineId, 'storageLocationId')}
                />
                <View style={styles.lineTotal}>
                  <Muted>Total value</Muted>
                  <Text style={styles.productCode}>{formatMoney((parseQuantity(line.quantity) || 0) * (Number(line.purchaseRate) || 0))}</Text>
                </View>
                {line.serialised ? (
                  <SerialLineButton
                    label={line.label}
                    quantity={line.quantity}
                    mode="in"
                    productId={line.productId}
                    shopId={shopId || undefined}
                    value={line.serials ?? []}
                    onChange={(serials) => updateLine(line.lineId, { serials })}
                  />
                ) : null}
                {lineProblem(line.lineId, 'serials') ? <Muted style={styles.error}>{lineProblem(line.lineId, 'serials')}</Muted> : null}
                <Button label="Add another batch of this" variant="ghost" size="sm" onPress={() => set({ lines: splitLine(lines, line.lineId) })} />
              </Card>
            ))}

            <View style={styles.block}>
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

            {!poId ? (
              <>
                <Subtitle>Add product manually</Subtitle>
                <Input placeholder="Search products" value={productSearch} onChangeText={setProductSearch} />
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
                    {productsQuery.data?.fromSaved ? <Muted style={styles.block}>Offline — showing products saved on this device.</Muted> : null}
                    {(productsQuery.data?.items ?? [])
                      .filter((item) => !item.isTemplate)
                      .map((item) => (
                        <Pressable key={item.id} onPress={() => add(item, 1, `${item.productCode} +1`)} style={styles.productPick}>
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

          <Muted style={styles.block}>Draft receipts do not update warehouse stock. Use Save & Post to increase on-hand quantity at the receiving plant.</Muted>
        </ScrollView>

        <OrderToReceiveSheet visible={orderSheet} shopId={shopId} onPick={(id) => router.setParams({ poId: id })} onClose={() => setOrderSheet(false)} />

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
            add(product, 1, `${product.productCode} added`);
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  block: { marginBottom: spacing.md },
  lineRow: { flexDirection: 'row', gap: spacing.md },
  lineField: { flex: 1 },
  saveRow: { flexDirection: 'row', gap: spacing.sm },
  saveButton: { flex: 1 },
  lineTotal: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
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
