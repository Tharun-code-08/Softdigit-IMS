import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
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
import { Button, Card, colors, Input, Muted, Screen } from '@/components/ui';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useBusinessTemplate } from '@/hooks/use-catalogue';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateGoodsIssue } from '@/hooks/use-goods-issues';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import { useProducts } from '@/hooks/use-products';
import { useSalesOrder, useSalesOrders } from '@/hooks/use-sales-orders';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import {
  buildUsageReason,
  giFormFromPayload,
  goodsIssueBody,
  goodsIssueProblem,
  ISSUE_TYPES,
  issueLineErrors,
  linesFromSalesOrder,
  manualLine,
  needsReason,
  stockWarning,
  type GiFormValues,
  type GiLineDraft,
  type IssueType,
} from '@/lib/goods-issue-form';
import { newIdempotencyKey } from '@/lib/idempotency';
import { localDateString } from '@/lib/local-date';
import type { OfflineOperation } from '@/lib/offline-queue';
import { parseQuantity } from '@/lib/quantity';
import { addQuantity } from '@/lib/scan-add';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { serialProblem } from '@/lib/serials';
import { AlreadyQueuedError, DocumentRefusedError, queuedDocument, QueuedOfflineError } from '@/lib/warehouse-queue';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

type GoodsIssueDraft = GiFormValues & { idempotencyKey: string };
type ServerError = { message: string; fields: Record<string, string>; lines: Record<string, Record<string, string>> };
type PickedProduct = { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean; stockByShop?: Record<string, number>; currentStock?: number };
/** A line not yet named: a queued document kept by an earlier build has only product ids. */
const UNNAMED = 'Product';

const emptyIssue = (shopId: string): GiFormValues => ({
  issueType: 'Sales Order',
  otherReason: '',
  salesOrder: null,
  shopId,
  storageLocation: null,
  giDate: localDateString(),
  notes: '',
  lines: [],
});

/** What a kept or queued entry holds, made whole: earlier builds used other names. */
function formFrom(kept: Partial<GiFormValues> & { issueReason?: string; remarks?: string }, shopId: string): GiFormValues {
  const type = (kept.issueType ?? kept.issueReason) as IssueType | undefined;
  return {
    issueType: type && (ISSUE_TYPES as readonly string[]).includes(type) ? type : 'Sales Order',
    otherReason: kept.otherReason ?? '',
    salesOrder: kept.salesOrder ?? null,
    shopId: kept.shopId || shopId,
    storageLocation: kept.storageLocation ?? null,
    giDate: kept.giDate || localDateString(),
    notes: kept.notes ?? kept.remarks ?? '',
    lines: Array.isArray(kept.lines)
      ? kept.lines.map((l) => ({ ...l, soQty: l.soQty ?? 0, batch: l.batch ?? '', issueQty: l.issueQty ?? (l as unknown as { quantity?: string }).quantity ?? '1', serials: l.serials ?? [] }))
      : [],
  };
}

/**
 * New goods issue, laid out as on the web: Issue Details (type, reason, sales order, date, notes), Issue Location
 * (plant, storage location) and Items (SO Qty, Batch, Issue Qty, UOM, availability). Choosing a sales order fills the
 * lines with what is still unshipped. Scanning, serial numbers, the saved draft and the offline queue stay.
 */
export default function NewGoodsIssueScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  // Issuing against a sales order reads that order, which a supervisor may not.
  const seesSales = hasPermission(user, 'shop:read');
  // `queued`: the refused document being corrected (from Sync status).
  const { queued } = useLocalSearchParams<{ queued?: string }>();
  const serialsOn = useSerialsOn();
  const template = useBusinessTemplate();
  const [form, setForm] = useState<GiFormValues>(() => emptyIssue(lockedShopId));
  const set = (patch: Partial<GiFormValues>) => setForm((f) => ({ ...f, ...patch }));
  const { issueType, otherReason, salesOrder, shopId, storageLocation, giDate, notes, lines } = form;
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannerStatus, setScannerStatus] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const scannerStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);
  // Set while a saved draft is put back, so its lines and storage location are not replaced.
  const restoringShop = useRef(false);
  const restoredSalesOrder = useRef<string | null>(null);
  const typeChosen = useRef(false);
  // Stock of products added by scanning or search, for the availability hint (the plant's full list may not hold them).
  const [addedStock, setAddedStock] = useState<Record<string, number>>({});
  // One key per issue being entered, reused if the save is retried.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [replaces, setReplaces] = useState(queued);
  const [stuck, setStuck] = useState<OfflineOperation | null | undefined>(undefined);
  const [seeded, setSeeded] = useState(false);
  const [serverError, setServerError] = useState<ServerError | null>(null);
  const [saving, setSaving] = useState<'draft' | 'post' | null>(null);

  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  useSoleShop(shops, shopId, (id) => set({ shopId: id }));
  const locations = useStorageLocations(shopId || undefined).data ?? [];
  const salesOrders = (useSalesOrders({ shopId: shopId || undefined, status: 'CONFIRMED' }, seesSales).data ?? []).filter((so) => !shopId || so.shopId === shopId);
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
  const busy = saving !== null;
  const screenOpen = useScreenOpen();

  /** Puts a kept entry back without the effects below replacing its storage place or its order's lines. */
  const putBack = useCallback((values: GiFormValues, currentShop: string) => {
    restoringShop.current = values.shopId !== currentShop;
    restoredSalesOrder.current = values.salesOrder?.id ?? null;
    typeChosen.current = true;
    setForm(values);
  }, []);

  // Keep the issue on the device while it is being entered, so a killed app or a back press does not lose the lines.
  const draft = useFormDraft<GoodsIssueDraft>({
    key: draftKey(queued ? `goods-issue:queued:${queued}` : 'goods-issue', user),
    value: { ...form, idempotencyKey },
    // The usage reason is filled in by itself, so it alone is not something typed.
    isEmpty: (d) => d.lines.length === 0 && (queued ? true : !d.notes.trim() && (d.issueType === 'Usage' || !d.otherReason.trim())),
    restore: useCallback(
      (d: GoodsIssueDraft) => {
        putBack(formFrom(d, lockedShopId), lockedShopId);
        if (d.idempotencyKey) setIdempotencyKey(d.idempotencyKey);
      },
      [lockedShopId, putBack],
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
    const kept = formFrom((stuck.form as GiFormValues | undefined) ?? giFormFromPayload(stuck.payload), lockedShopId);
    if (!draft.restored) putBack(kept, shopId);
    if (stuck.refusal) {
      setServerError({ message: stuck.refusal.message, fields: stuck.refusal.fields, lines: issueLineErrors(stuck.refusal.fields, kept.lines) });
    }
    setSeeded(true);
  }, [queued, stuck, draft.ready, draft.restored, seeded, lockedShopId, shopId, putBack]);

  // The guest house issues for use, most of the time.
  useEffect(() => {
    if (template !== 'guest-house' || queued || !draft.ready || draft.restored || typeChosen.current) return;
    setForm((f) => ({ ...f, issueType: 'Usage' }));
  }, [template, queued, draft.ready, draft.restored]);

  // Also after the form is emptied for the next issue.
  useEffect(() => {
    if (!seesSales && issueType === 'Sales Order') setForm((f) => ({ ...f, issueType: 'Usage' }));
  }, [seesSales, issueType]);

  async function resetForm() {
    await draft.clear();
    setForm(emptyIssue(lockedShopId || shopId));
    setIdempotencyKey(newIdempotencyKey());
    setServerError(null);
  }

  useEffect(() => {
    if (lockedShopId) setForm((f) => ({ ...f, shopId: lockedShopId }));
  }, [lockedShopId]);

  // A new plant has its own storage locations.
  useEffect(() => {
    if (restoringShop.current) {
      restoringShop.current = false;
      return;
    }
    setForm((f) => (f.storageLocation ? { ...f, storageLocation: null } : f));
  }, [shopId]);

  // Only a sales order issue links an order; Usage comes with its reason filled in.
  useEffect(() => {
    setForm((f) => ({
      ...f,
      salesOrder: f.issueType === 'Sales Order' ? f.salesOrder : null,
      otherReason: !needsReason(f.issueType) ? '' : f.issueType === 'Usage' && !f.otherReason.trim() ? buildUsageReason() : f.otherReason,
    }));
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
    setForm((f) => ({ ...f, shopId: f.shopId || order.shopId, lines: linesFromSalesOrder(order, serialsOn) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderQuery.data, issueType]);

  // Lines of an earlier build's document have only a product id: name them.
  const unnamed = lines.filter((l) => l.label === UNNAMED).map((l) => l.productId).join(',');
  useEffect(() => {
    if (!unnamed) return;
    let cancelled = false;
    void fetchProductFacts(unnamed.split(',')).then((facts) => {
      if (cancelled || facts.size === 0) return;
      setForm((f) => ({
        ...f,
        lines: f.lines.map((line) => {
          const product = line.label === UNNAMED ? facts.get(line.productId) : undefined;
          return product ? { ...line, label: `${product.productCode} — ${product.description}`, uom: line.uom || product.uom, serialised: serialsOn && Boolean(product.isSerialised) } : line;
        }),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [unnamed, serialsOn]);

  const problem = goodsIssueProblem(form, localDateString());
  const warning = stockWarning(form, stock);
  const correctionGone = !!queued && stuck !== undefined && (!stuck || stuck.state !== 'conflict');
  const cannotSave = busy || !draft.ready || (!!queued && !seeded) || correctionGone;

  /** Adding a product already on the issue adds to its line (same as goods receipts). */
  function addProduct(product: PickedProduct, quantity = 1) {
    const known = shopId ? product.stockByShop?.[shopId] : undefined;
    const available = known ?? product.currentStock;
    if (available !== undefined) setAddedStock((prev) => ({ ...prev, [product.id]: available }));
    setForm((f) => ({
      ...f,
      lines: f.lines.some((l) => l.productId === product.id)
        ? f.lines.map((l) => (l.productId === product.id ? { ...l, issueQty: String(addQuantity(parseQuantity(l.issueQty) || 0, quantity)) } : l))
        : [...f.lines, { ...manualLine(product, serialsOn), issueQty: String(quantity) }],
    }));
  }

  function flashScannerStatus(message: string, tone: 'success' | 'error' | 'info') {
    if (scannerStatusTimer.current) clearTimeout(scannerStatusTimer.current);
    setScannerStatus({ message, tone });
    scannerStatusTimer.current = setTimeout(() => setScannerStatus(null), 2500);
  }

  async function handleScanned(code: string) {
    try {
      const result = await scanForDocument(code, shopId || undefined);
      if (result.kind === 'repeat') return;
      if (result.kind === 'refused') return flashScannerStatus(result.message, 'error');
      if (result.kind === 'unknown') {
        setScannerOpen(false);
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy);
        return;
      }
      addProduct(result.product, result.quantity);
      flashScannerStatus(`✓ ${result.message}`, 'success');
    } catch (e) {
      // Close the scanner so the error is visible in the form.
      setScannerOpen(false);
      setScanError(getApiErrorMessage(e, 'Could not look up the scanned barcode.'));
    }
  }

  const updateLine = (productId: string, patch: Partial<GiLineDraft>) => setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.productId === productId ? { ...l, ...patch } : l)) }));

  async function onSave(mode: 'draft' | 'post') {
    if (cannotSave) return;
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
    setSaving(mode);
    setServerError(null);
    try {
      const saved = await createGi.mutateAsync({ ...goodsIssueBody(form), idempotencyKey, post: mode === 'post', form, replaces });
      await resetForm();
      const name = saved.documentNumber ?? 'Goods issue';
      if (mode === 'post' && !saved.posted) Alert.alert('Saved as a draft', `${name} was not posted: ${saved.postError ?? 'open it and post it.'}`);
      // Saved as a draft after "Create and post" was already on its way: what really became of it is said.
      else showToast(saved.posted ? `${name} created and posted` : saved.postError ? `${name} saved. ${saved.postError}` : `${name} saved as draft`);
      // Nobody who has left this screen meanwhile is moved.
      if (screenOpen()) router.replace(`/goods-issues/${saved.documentId}` as Href);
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
      setServerError({ message: refusal.message, fields: refusal.fields, lines: issueLineErrors(refusal.fields, lines) });
      Alert.alert('Not saved', refusal.message);
    } finally {
      setSaving(null);
    }
  }

  const soHint = issueType === 'Sales Order' ? (salesOrders.length === 0 ? 'No confirmed sales orders for this plant.' : undefined) : undefined;

  return (
    <PermissionGate permission="goods_issue:create">
      <Screen
        resetKey={`${scannerOpen}:${unknownBarcode ?? ''}`}
        footer={
          <>
            {serverError ? <Text style={styles.over} accessibilityRole="alert">{serverError.message}</Text> : null}
            {problem ? <Muted>{problem}</Muted> : warning ? <Muted>{warning}</Muted> : null}
            {/* Side by side, so that the bar stays low on a small phone. */}
            <View style={styles.footerRow}>
              <View style={styles.footerButton}>
                <Button label="Save as draft" variant="secondary" onPress={() => void onSave('draft')} loading={saving === 'draft'} disabled={cannotSave} />
              </View>
              <View style={styles.footerButton}>
                <Button label="Create and post" onPress={() => void onSave('post')} loading={saving === 'post'} disabled={cannotSave} />
              </View>
            </View>
          </>
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {queued ? (
            <Card>
              <Muted>{correctionGone ? 'This document is no longer waiting to be corrected. Look in Sync status.' : 'Correct what was refused, then save. It replaces the document waiting on this phone.'}</Muted>
            </Card>
          ) : draft.restored ? (
            <Card>
              <Muted>Restored the issue you were entering.</Muted>
              <Button label="Discard and start again" variant="secondary" size="sm" onPress={() => void resetForm()} />
            </Card>
          ) : null}

          <FormSection title="Issue Details">
            <SelectField
              label="Issue Type"
              value={issueType}
              options={ISSUE_TYPES.filter((t) => seesSales || t !== 'Sales Order').map((t) => ({ value: t, label: t }))}
              onChange={(t) => {
                typeChosen.current = true;
                set({ issueType: t as IssueType });
              }}
              error={serverError?.fields.issueType}
            />
            {needsReason(issueType) ? (
              <Input
                label={issueType === 'Usage' ? 'Usage reason *' : 'Other Reason *'}
                value={otherReason}
                placeholder="Describe why this issue is being raised"
                onChangeText={(text) => set({ otherReason: text })}
                error={serverError?.fields.otherReason}
              />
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
                    set({ salesOrder: so ? { id: so.id, soNumber: so.soNumber } : null });
                  }}
                />
                {soHint ? <Muted style={styles.hint}>{soHint}</Muted> : null}
              </>
            ) : null}
            <DateField label="Issue Date" value={giDate} onChange={(value) => set({ giDate: value })} error={giDate > localDateString() ? 'Issue date cannot be in the future' : serverError?.fields.giDate} />
            <Input label="Notes" value={notes} placeholder="Optional notes for this issue" multiline onChangeText={(text) => set({ notes: text })} error={serverError?.fields.remarks} />
          </FormSection>

          <FormSection title="Issue Location">
            <SelectField
              label="Plant (Issue From)"
              required
              placeholder="Select plant"
              value={shopId}
              options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
              disabled={isShopOnlyUser(user)}
              onChange={(id) => set({ shopId: id })}
              error={serverError?.fields.shopId}
            />
            <SelectField
              label="Storage Location"
              placeholder={shopId ? 'Select location (optional)' : 'Select a plant first'}
              value={storageLocation?.id ?? ''}
              disabled={!shopId}
              options={[{ value: '', label: 'None' }, ...locations.map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))]}
              onChange={(id) => {
                const loc = locations.find((l) => l.id === id);
                set({ storageLocation: loc ? { id: loc.id, name: loc.name } : null });
              }}
            />
          </FormSection>

          <FormSection title="Items" hint={lines.length ? undefined : issueType === 'Sales Order' ? 'Choose a sales order above to fill the items, or add products below.' : undefined}>
            {lines.map((line) => {
              const available = stock.get(line.productId);
              const over = available !== undefined && parseQuantity(line.issueQty) > available;
              const wrong = serverError?.lines[line.productId];
              return (
                <Card key={line.productId}>
                  <LineHeader
                    title={line.label}
                    detail={[line.soQty > 0 ? `SO Qty ${line.soQty}` : null, available !== undefined ? `Avail: ${available}` : null].filter(Boolean).join(' · ') || null}
                    onRemove={() => set({ lines: lines.filter((l) => l.productId !== line.productId) })}
                  />
                  <View style={styles.row}>
                    <View style={styles.field}>
                      <Input
                        label="Issue Qty"
                        keyboardType="decimal-pad"
                        value={line.issueQty}
                        error={wrong?.quantity}
                        onChangeText={(issueQty) => updateLine(line.productId, { issueQty })}
                        accessibilityLabel={`Issue quantity for ${line.label}`}
                      />
                    </View>
                    <View style={styles.field}>
                      <Input label="UOM" value={line.uom} editable={false} error={wrong?.uom} accessibilityLabel={`Unit for ${line.label}`} />
                    </View>
                  </View>
                  {over ? <Muted style={styles.warning}>{`This phone shows ${available} at this plant.`}</Muted> : null}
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
                  {wrong?.serialNumbers ? <Muted style={styles.over}>{wrong.serialNumbers}</Muted> : null}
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
            <ProductPicker shopId={shopId || undefined} placeholder="Type to add a product…" onPick={(product) => addProduct(product)} />
          </FormSection>
        </ScrollView>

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
  warning: { color: colors.warning, marginBottom: spacing.sm },
  footerRow: { flexDirection: 'row', gap: spacing.sm },
  footerButton: { flex: 1 },
});
