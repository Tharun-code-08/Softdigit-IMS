import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, Pressable, Text, View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductImage } from '@/components/ProductImage';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';
import { UnknownBarcodeSheet } from '@/components/UnknownBarcodeSheet';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { useCreateGoodsIssue } from '@/hooks/use-goods-issues';
import { newIdempotencyKey } from '@/lib/idempotency';
import { useProducts } from '@/hooks/use-products';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { useDebounce } from '@/hooks/use-debounce';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle, colors, KeyboardAvoider } from '@/components/ui';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { draftKey } from '@/lib/form-draft';
import { useFormDraft } from '@/hooks/use-form-draft';
import { QueuedOfflineError } from '@/lib/warehouse-queue';
import { showToast } from '@/components/Toast';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { LineHeader } from '@/components/LineHeader';

const ISSUE_REASONS = ['Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage'];

type LineDraft = { productId: string; label: string; quantity: string; uom: string; serialised?: boolean; serials?: string[] };
type GoodsIssueDraft = {
  shopId: string;
  issueReason: string;
  remarks: string;
  lines: LineDraft[];
  idempotencyKey: string;
};

function todayISO() {
  return localDateString();
}

export default function NewGoodsIssueScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const [shopId, setShopId] = useState(lockedShopId);
  const [issueReason, setIssueReason] = useState(ISSUE_REASONS[0]);
  const [remarks, setRemarks] = useState('');
  const serialsOn = useSerialsOn();
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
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
  const productsQuery = useProducts({
    shopId: shopId || undefined,
    isActive: true,
    search: debouncedProductSearch.trim() || undefined,
    limit: 30,
    page: 1,
  });
  const createGi = useCreateGoodsIssue();
  // One key per issue being entered, reused if the save is retried.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  // Keep the issue on the device while it is being entered, so a killed app
  // or a back press does not lose the scanned lines.
  const draft = useFormDraft<GoodsIssueDraft>({
    key: draftKey('goods-issue', user?.id),
    value: { shopId, issueReason, remarks, lines, idempotencyKey },
    isEmpty: (d) => d.lines.length === 0 && !d.remarks.trim(),
    restore: useCallback((d: GoodsIssueDraft) => {
      if (d.shopId) setShopId(d.shopId);
      if (d.issueReason) setIssueReason(d.issueReason);
      setRemarks(d.remarks ?? '');
      setLines(Array.isArray(d.lines) ? d.lines : []);
      if (d.idempotencyKey) setIdempotencyKey(d.idempotencyKey);
    }, []),
  });

  async function resetForm() {
    await draft.clear();
    setLines([]);
    setRemarks('');
    setIdempotencyKey(newIdempotencyKey());
  }

  useEffect(() => {
    if (lockedShopId) setShopId(lockedShopId);
  }, [lockedShopId]);

  /** Adding a product that is already on the issue bumps its quantity (same as goods receipts). */
  function addLine(
    product: { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean },
  ): 'added' | 'incremented' {
    const outcome = lines.some((l) => l.productId === product.id) ? 'incremented' : 'added';
    setLines((prev) => {
      if (prev.some((l) => l.productId === product.id)) {
        return prev.map((l) =>
          l.productId === product.id
            ? { ...l, quantity: String((parseQuantity(l.quantity) || 0) + 1) }
            : l,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          label: `${product.productCode} — ${product.description}`,
          quantity: '1',
          uom: product.uom,
          // Mobile 3.4: a serial-numbered product names the serials that leave.
          serialised: serialsOn && Boolean(product.isSerialised),
          serials: [],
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
      // Server flags double-fired scans; skip the second add.
      if (result.duplicate) return;
      if (!result.found) {
        setScannerOpen(false);
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy ?? 'ASK');
        return;
      }
      const outcome = addLine(result.product);
      flashScannerStatus(
        outcome === 'incremented'
          ? `✓ ${result.product.productCode} quantity +1`
          : `✓ ${result.product.productCode} added`,
        'success',
      );
    } catch (e) {
      // Close scanner so the error is visible in the form.
      setScannerOpen(false);
      setScanError(getApiErrorMessage(e, 'Could not look up the scanned barcode.'));
    }
  }

  function removeLine(productId: string) {
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  }

  async function onSave() {
    if (!shopId) {
      Alert.alert('Shop required', 'Select a shop.');
      return;
    }
    // Tell the user about a bad quantity instead of silently dropping the line.
    const badLine = lines.find((l) => !(parseQuantity(l.quantity) > 0));
    if (badLine) {
      Alert.alert('Check quantity', `${badLine.label}: enter a quantity greater than 0.`);
      return;
    }
    const serialIssue = lines.map((l) => (l.serialised ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    const items = lines.map((l) => ({ productId: l.productId, quantity: parseQuantity(l.quantity), uom: l.uom, ...(l.serialised ? { serialNumbers: l.serials ?? [] } : {}) }));
    if (items.length === 0) {
      Alert.alert('Lines required', 'Add at least one product line.');
      return;
    }
    try {
      const gi = await createGi.mutateAsync({
        giDate: todayISO(),
        shopId,
        issueType: issueReason,
        issueReason,
        remarks: remarks.trim() || undefined,
        items,
        idempotencyKey,
      });
      showToast(`${gi.giNumber ?? 'Goods issue'} saved as draft`);
      await resetForm();
      router.replace(`/goods-issues/${gi.id}`);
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

          {!isShopOnlyUser(user) ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={shopId} onChange={setShopId} />
            </>
          ) : null}

          <Subtitle>Issue reason</Subtitle>
          <ChoiceChips
            options={ISSUE_REASONS.map((r) => ({ value: r, label: r }))}
            value={issueReason}
            onChange={setIssueReason}
          />

          <Input placeholder="Remarks (optional)" value={remarks} onChangeText={setRemarks} />

          <Subtitle>Lines ({lines.length})</Subtitle>
          {lines.map((line) => (
            <Card key={line.productId}>
              <LineHeader title={line.label} onRemove={() => removeLine(line.productId)} />
              <Input
                label="Quantity"
                keyboardType="decimal-pad"
                value={line.quantity}
                onChangeText={(q) =>
                  setLines((prev) =>
                    prev.map((l) => (l.productId === line.productId ? { ...l, quantity: q } : l)),
                  )
                }
              />
              {line.serialised ? (
                <SerialLineButton
                  label={line.label}
                  quantity={line.quantity}
                  mode="out"
                  productId={line.productId}
                  shopId={shopId || undefined}
                  value={line.serials ?? []}
                  onChange={(serials) => setLines((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, serials } : l)))}
                />
              ) : null}
            </Card>
          ))}

          {scanError ? <Muted style={{ color: colors.danger, marginBottom: 12 }}>{scanError}</Muted> : null}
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

          <Subtitle>Add product</Subtitle>
          <Input
            placeholder="Search products"
            value={productSearch}
            onChangeText={setProductSearch}
          />
          {!shopId ? (
            <EmptyState message="Select a shop first." />
          ) : productSearch.trim().length === 0 ? (
            // Listing every product here pushed "Save draft" far below the lines.
            <Muted style={{ marginBottom: 12 }}>Type a product code or name, or scan a barcode.</Muted>
          ) : (productsQuery.data?.items ?? []).length === 0 ? (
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
                    <Text>{item.productCode}</Text>
                    <Muted>{item.description}</Muted>
                  </View>
                </Pressable>
              ))}
            </View>
          )}

          <Button label="Save draft" onPress={onSave} loading={createGi.isPending} />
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
            addLine(product);
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  productPick: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  productPickText: { flex: 1, marginLeft: 12 },
});
