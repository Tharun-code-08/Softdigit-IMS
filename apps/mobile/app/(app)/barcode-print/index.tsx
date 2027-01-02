import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { PermissionGate } from '@/components/PermissionGate';
import { QuantityStepper } from '@/components/QuantityStepper';
import { useProduct, useProducts, type Product } from '@/hooks/use-products';
import { useListShop } from '@/hooks/use-shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { useDebounce } from '@/hooks/use-debounce';
import { generateBarcode } from '@/lib/barcodeGenerator';
import { formatCurrency } from '@/lib/format';
import {
  LABEL_SIZES,
  buildSheetHtml,
  labelsPerPage,
  mrpText,
  pageCount,
  qrSide,
  totalLabels,
  type LabelCode,
  type LabelOptions,
  type LabelSizeKey,
  type QueueEntry,
} from '@/lib/labelSheet';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle, colors, KeyboardAvoider } from '@/components/ui';
import { spacing, typography } from '@/theme';

type PendingAction = 'print' | 'share' | null;

/** What a code image is kept under: the picture depends only on its kind and the product code it carries. */
const imageKey = (code: LabelCode, product: Product) => `${code}:${product.productCode}`;

/** Labels on an A4 sheet. `productId`: opened from the page of a product, which then stands in the queue already. */
export default function BarcodePrintScreen() {
  const { productId = '' } = useLocalSearchParams<{ productId?: string }>();
  const { shopId, shown } = useListShop();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 350);

  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [options, setOptions] = useState<LabelOptions>({
    size: 'small',
    code: 'barcode',
    showName: true,
    showBarcode: true,
    showPrice: true,
    showMrp: true,
    showSku: false,
  });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pending, setPending] = useState<PendingAction>(null);
  const [barcodeCache, setBarcodeCache] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const filters = useMemo(
    () => ({
      search: debouncedSearch.trim() || undefined,
      shopId: shopId || undefined,
      isActive: true,
      limit: 20,
      page: 1,
    }),
    [debouncedSearch, shopId],
  );
  const query = useProducts(filters);
  const results = debouncedSearch.trim() ? (query.data?.items ?? []) : [];

  const labelTotal = totalLabels(queue);
  const pages = pageCount(queue, options.size);

  // Once, or it would come back after somebody has taken it out.
  const linked = useProduct(productId);
  const wasLinked = useRef('');
  useEffect(() => {
    const product = linked.data;
    if (!product || wasLinked.current === product.id) return;
    wasLinked.current = product.id;
    setQueue((now) => (now.some((entry) => entry.product.id === product.id) ? now : [...now, { product, quantity: 1 }]));
  }, [linked.data]);

  function addToQueue(product: Product) {
    setActionError(null);
    setQueue((prev) => {
      const existing = prev.find((e) => e.product.id === product.id);
      // Duplicate merge: adding an already-queued product bumps its quantity.
      if (existing) {
        return prev.map((e) =>
          e.product.id === product.id ? { ...e, quantity: e.quantity + 1 } : e,
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
    setSearch('');
  }

  function setQuantity(productId: string, quantity: number) {
    setQueue((prev) =>
      quantity <= 0
        ? prev.filter((e) => e.product.id !== productId)
        : prev.map((e) => (e.product.id === productId ? { ...e, quantity } : e)),
    );
  }

  /** Generate (and cache) one code image per queued product, returned keyed by product. */
  const resolveBarcodes = useCallback(
    async (code: LabelCode): Promise<Record<string, string>> => {
      const made: Record<string, string> = {};
      const images: Record<string, string> = {};
      for (const { product } of queue) {
        const key = imageKey(code, product);
        images[product.id] =
          barcodeCache[key] ?? (made[key] = await generateBarcode(product.productCode, code === 'qr' ? 'qrcode' : 'code128'));
      }
      // Only when something is new: the effect below runs again on every change of the cache.
      if (Object.keys(made).length) setBarcodeCache((cache) => ({ ...cache, ...made }));
      return images;
    },
    [queue, barcodeCache],
  );

  // The preview draws from the cache, so what it lacks is made while it is open: after the kind of code is switched,
  // the code is switched on, or a product is added.
  useEffect(() => {
    if (!previewOpen || !options.showBarcode) return;
    resolveBarcodes(options.code).catch((e) => setActionError(getApiErrorMessage(e, 'Could not generate the codes.')));
  }, [previewOpen, options.showBarcode, options.code, resolveBarcodes]);

  async function buildHtml() {
    const barcodes = options.showBarcode ? await resolveBarcodes(options.code) : {};
    return buildSheetHtml(queue, barcodes, options, formatCurrency);
  }

  async function handlePrint() {
    setActionError(null);
    setPending('print');
    try {
      const html = await buildHtml();
      // Closing the print screen ends here too, so it does not say that anything failed.
      await Print.printAsync({ html }).catch(() => undefined);
    } catch (e) {
      setActionError(getApiErrorMessage(e, 'Could not print the sheet.'));
    } finally {
      setPending(null);
    }
  }

  async function handleSharePdf() {
    setActionError(null);
    setPending('share');
    try {
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('Sharing is not available on this device');
      }
      // A4 in points, rounded up. Left out, the file is US Letter, shorter than the sheet the labels are laid out on.
      const { uri } = await Print.printToFileAsync({ html: await buildHtml(), width: 596, height: 842 });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf' });
    } catch (e) {
      setActionError(getApiErrorMessage(e, 'Could not create the PDF.'));
    } finally {
      setPending(null);
    }
  }

  async function togglePreview() {
    if (!previewOpen && options.showBarcode) {
      setPending('print');
      try {
        await resolveBarcodes(options.code);
      } catch (e) {
        setActionError(getApiErrorMessage(e, 'Could not generate barcodes.'));
      } finally {
        setPending(null);
      }
    }
    setPreviewOpen((v) => !v);
  }

  // First-page preview grid: same cols/rows as the printed sheet, scaled to screen.
  const size = LABEL_SIZES[options.size];
  const perPage = labelsPerPage(options.size);
  const previewCells = useMemo(() => {
    if (!previewOpen) return [];
    const cells: { key: string; product: Product }[] = [];
    outer: for (const entry of queue) {
      for (let i = 0; i < entry.quantity; i++) {
        if (cells.length >= perPage) break outer;
        cells.push({ key: `${entry.product.id}-${i}`, product: entry.product });
      }
    }
    return cells;
  }, [previewOpen, queue, perPage]);

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Muted style={styles.hint}>
            {`Add products${shown ? ` of ${shown}` : ''} to the queue, then print the whole sheet on A4.`}
          </Muted>

          <Input placeholder="Search code or description" value={search} onChangeText={setSearch} />
          {query.isError ? (
            <Muted style={styles.error}>{getApiErrorMessage(query.error, 'Could not load products.')}</Muted>
          ) : null}
          {linked.isError && !linked.data ? <Muted style={styles.error}>{getApiErrorMessage(linked.error, 'Could not load the product. Search for it here.')}</Muted> : null}
          {debouncedSearch.trim() ? (
            results.length === 0 ? (
              <EmptyState
                icon="barcode-outline"
                message={query.isLoading || query.isFetching ? 'Loading…' : 'No products found.'}
              />
            ) : (
              results.map((item) => (
                <Pressable key={item.id} style={styles.resultRow} onPress={() => addToQueue(item)} accessibilityRole="button" accessibilityLabel={`Add ${item.productCode}, ${item.description}`}>
                  <View style={styles.resultText}>
                    <Text style={styles.resultCode}>{item.productCode}</Text>
                    <Muted>{item.description}</Muted>
                  </View>
                  <Text style={styles.addLink}>+ Add</Text>
                </Pressable>
              ))
            )
          ) : null}

          <Subtitle>Print queue ({queue.length})</Subtitle>
          {queue.length === 0 ? (
            <EmptyState icon="print-outline" message="Queue is empty. Search and add products above." />
          ) : (
            queue.map((entry) => (
              <Card key={entry.product.id}>
                <Text style={styles.resultCode}>{entry.product.productCode}</Text>
                <Muted>{entry.product.description}</Muted>
                <View style={styles.queueRow}>
                  <QuantityStepper
                    value={entry.quantity}
                    onChange={(q) => setQuantity(entry.product.id, q)}
                    min={0}
                    max={999}
                  />
                  <Pressable onPress={() => setQuantity(entry.product.id, 0)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${entry.product.productCode}`}>
                    <Text style={styles.remove}>Remove</Text>
                  </Pressable>
                </View>
              </Card>
            ))
          )}

          {queue.length > 0 ? (
            <>
              <Card>
                <Subtitle>Label sheet</Subtitle>
                <View style={styles.sizeRow}>
                  {(Object.keys(LABEL_SIZES) as LabelSizeKey[]).map((key) => (
                    <Pressable
                      key={key}
                      onPress={() => setOptions((o) => ({ ...o, size: key }))}
                      style={[styles.chip, options.size === key && styles.chipActive]}
                    >
                      <Text style={styles.chipText}>{key}</Text>
                    </Pressable>
                  ))}
                </View>
                <Muted>{LABEL_SIZES[options.size].label}</Muted>
                <View style={styles.sizeRow}>
                  {(['barcode', 'qr'] as const).map((code) => (
                    <Pressable
                      key={code}
                      testID={`label-code-${code}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: options.code === code }}
                      onPress={() => {
                        setActionError(null);
                        setOptions((o) => ({ ...o, code }));
                      }}
                      style={[styles.chip, options.code === code && styles.chipActive]}
                    >
                      <Text style={styles.codeText}>{code === 'qr' ? 'QR code' : 'Barcode'}</Text>
                    </Pressable>
                  ))}
                </View>
                {options.code === 'qr' ? <Muted>A QR code is read by a camera or a 2D scanner. A line-only scanner cannot read it.</Muted> : null}

                {(
                  [
                    ['showName', 'Product name'],
                    ['showBarcode', options.code === 'qr' ? 'QR code' : 'Barcode'],
                    ['showPrice', 'Price'],
                    ['showMrp', 'MRP (when set)'],
                    ['showSku', 'SKU (text)'],
                  ] as const
                ).map(([key, label]) => (
                  <View key={key} style={styles.toggleRow}>
                    <Text style={styles.toggleLabel}>{label}</Text>
                    <Switch
                      value={options[key]}
                      onValueChange={(v) => setOptions((o) => ({ ...o, [key]: v }))}
                    />
                  </View>
                ))}

                <Muted style={styles.totals}>
                  Total labels: {labelTotal} · {pages} A4 page{pages === 1 ? '' : 's'} ({perPage}/page)
                </Muted>
              </Card>

              <Button
                label={previewOpen ? 'Hide preview' : 'Preview sheet'}
                variant="secondary"
                onPress={togglePreview}
                disabled={!!pending}
              />

              {previewOpen ? (
                <Card>
                  <Muted>Page 1 of {pages}</Muted>
                  <View style={styles.previewSheet}>
                    {previewCells.map((cell) => {
                      const image = options.showBarcode ? barcodeCache[imageKey(options.code, cell.product)] : undefined;
                      // As printed: a QR code stands beside the words, a barcode between them.
                      const qr = options.code === 'qr' && !!image;
                      const words = (
                        <>
                          {options.showName ? (
                            <Text numberOfLines={1} style={styles.previewName}>
                              {cell.product.description}
                            </Text>
                          ) : null}
                          {image && !qr ? (
                            <Image source={{ uri: image }} style={styles.previewBarcode} resizeMode="contain" />
                          ) : null}
                          {qr || (options.showSku && !options.showBarcode) ? (
                            <Text style={styles.previewCode}>{cell.product.productCode}</Text>
                          ) : null}
                          {options.showPrice ? (
                            <Text style={styles.previewPrice}>
                              {formatCurrency(cell.product.sellingPrice)}
                            </Text>
                          ) : null}
                          {options.showMrp && mrpText(cell.product, formatCurrency) ? <Text style={styles.previewCode}>{mrpText(cell.product, formatCurrency)}</Text> : null}
                        </>
                      );
                      return (
                        <View
                          key={cell.key}
                          style={[styles.previewLabel, qr && styles.previewLabelQr, { width: `${100 / size.cols - 1}%` }]}
                        >
                          {qr ? (
                            <>
                              <Image
                                source={{ uri: image }}
                                style={[styles.previewQr, { width: `${(qrSide(options.size) / size.w) * 100}%` }]}
                                resizeMode="contain"
                              />
                              <View style={styles.previewWords}>{words}</View>
                            </>
                          ) : (
                            words
                          )}
                        </View>
                      );
                    })}
                  </View>
                </Card>
              ) : null}

              {actionError ? <Muted style={styles.error}>{actionError}</Muted> : null}

              <Button
                label={`Print ${labelTotal} label${labelTotal === 1 ? '' : 's'}`}
                onPress={handlePrint}
                loading={pending === 'print'}
                disabled={!!pending}
              />
              <Button
                label="Share as PDF"
                variant="secondary"
                onPress={handleSharePdf}
                loading={pending === 'share'}
                disabled={!!pending}
              />
              <Button
                label="Clear queue"
                variant="secondary"
                onPress={() => {
                  setQueue([]);
                  setPreviewOpen(false);
                }}
                disabled={!!pending}
              />
            </>
          ) : null}
        </ScrollView>
        </KeyboardAvoider>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  hint: { marginBottom: spacing.md },
  error: { color: colors.danger, marginBottom: spacing.md },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  resultText: { flex: 1 },
  resultCode: { color: colors.text, fontWeight: '600' },
  addLink: { color: colors.primary, fontWeight: '600' },
  queueRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  remove: { color: colors.danger, fontWeight: '500' },
  sizeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { fontSize: 14, color: colors.text, textTransform: 'capitalize' },
  codeText: { fontSize: 14, color: colors.text },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  toggleLabel: { flex: 1, fontSize: typography.size.md, color: colors.text },
  totals: { marginTop: spacing.sm },
  previewSheet: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    marginTop: spacing.sm,
    // Looks like the printed sheet: white paper in both themes.
    backgroundColor: '#ffffff',
    padding: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewLabel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    paddingHorizontal: 2,
    minHeight: 48,
  },
  previewName: { fontSize: 8, color: colors.text, fontWeight: '600' },
  previewBarcode: { width: '95%', height: 26 },
  previewLabelQr: { flexDirection: 'row', gap: 2 },
  previewQr: { aspectRatio: 1 },
  previewWords: { flex: 1, minWidth: 0 },
  previewCode: { fontSize: 8, color: colors.text },
  previewPrice: { fontSize: 8, color: colors.text, fontWeight: '700' },
});
