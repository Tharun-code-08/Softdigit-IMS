import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { TextField, YesNoField } from '@/components/kit/Fields';
import { LabelEntry } from '@/components/LabelEntry';
import { PermissionGate } from '@/components/PermissionGate';
import { ProblemText } from '@/components/ProblemText';
import { SelectField } from '@/components/SelectField';
import { Button, Card, colors, EmptyState, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useDebounce } from '@/hooks/use-debounce';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { usePageEnd } from '@/hooks/use-page-end';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import { useProduct, useProducts, type Product } from '@/hooks/use-products';
import { useListShop } from '@/hooks/use-shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { generateBarcode } from '@/lib/barcodeGenerator';
import { formatCurrency } from '@/lib/format';
import {
  buildSheetHtml, entryKey, LABEL_SIZES, labelCount, labelOf, labelsOfGoods, labelsPerPage, mrpText, packName, pageCount, pictureKey, qrSide, totalLabels, withChoice, withLabels, type LabelCode, type LabelOptions, type LabelSizeKey, type QueueEntry,
} from '@/lib/labelSheet';
import { spacing } from '@/theme';

type PendingAction = 'print' | 'share' | null;

const SIZES = (Object.keys(LABEL_SIZES) as LabelSizeKey[]).map((size) => ({ value: size, label: LABEL_SIZES[size].label }));
const CODES: { value: LabelCode; label: string }[] = [{ value: 'barcode', label: 'Barcode' }, { value: 'qr', label: 'QR code' }];

/** Labels on an A4 sheet. `productId`: opened from the page of a product, which then stands in the queue already. `grId`: for what came with a goods receipt. */
export default function BarcodePrintScreen() {
  const { productId = '', grId = '' } = useLocalSearchParams<{ productId?: string; grId?: string }>();
  const { shopId, shown } = useListShop();
  const end = usePageEnd();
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
  /** The pictures of codes that were drawn, by `pictureKey`. */
  const [pictures, setPictures] = useState<Record<string, string>>({});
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
  // A product that only groups sizes or colours is never on a shelf itself.
  const results = debouncedSearch.trim() ? (query.data?.items ?? []).filter(({ isTemplate }) => !isTemplate) : [];

  // Once, or it would come back after somebody has taken it out.
  const linked = useProduct(productId);
  const wasLinked = useRef('');
  useEffect(() => {
    const product = linked.data;
    if (!product || wasLinked.current === product.id) return;
    wasLinked.current = product.id;
    setQueue((now) => (now.some((entry) => entry.product.id === product.id) ? now : withLabels(now, product, 1)));
  }, [linked.data]);

  // The same for what came with a receipt: one label for each piece.
  const receiptQuery = useGoodsReceipt(grId);
  const receipt = receiptQuery.data;
  const wasFilled = useRef('');
  const [filledFrom, setFilledFrom] = useState('');
  const [receiptProblem, setReceiptProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!receipt || wasFilled.current === receipt.id) return;
    wasFilled.current = receipt.id;
    void fetchProductFacts(receipt.items.map((item) => item.productId)).then((products) => {
      const { queue: came, missing } = labelsOfGoods(receipt.items, products);
      setFilledFrom(receipt.id);
      setQueue((now) => (now.length === 0 ? came : came.reduce<QueueEntry[]>((all, { product, count }) => withLabels(all, product, labelCount(count)), now)));
      if (missing > 0) setReceiptProblem(`${missing === 1 ? 'One product' : `${missing} products`} of ${receipt.grNumber} could not be loaded. Search for ${missing === 1 ? 'it' : 'them'} here.`);
    });
  }, [receipt]);
  const isFilling = grId !== '' && filledFrom === '' && !receiptQuery.isError;

  function addToQueue(product: Product) {
    setActionError(null);
    setQueue((now) => withLabels(now, product, 1));
    setSearch('');
  }
  /** For what is drawn of an entry: it stays the same while another pack is chosen for it, or the choice would close under the finger. */
  const drawnKeys = queue.map(({ product }, at) => `${product.id}:${queue.slice(0, at).filter((other) => other.product.id === product.id).length}`);
  const change = (key: string, next: Partial<QueueEntry>) => setQueue((now) => now.map((entry) => (entryKey(entry) === key ? { ...entry, ...next } : entry)));

  const labelTotal = totalLabels(queue);
  const pages = pageCount(queue, options.size);
  const without = options.showBarcode ? queue.find((entry) => labelOf(entry).code === null) : undefined;
  const notYet = without?.pack
    ? `${packName(without.pack)} of ${without.product.productCode} has no barcode yet. Make one under “Pack or barcode”, or take it out.`
    : queue.some(({ count }) => labelCount(count) === 0) ? 'Enter how many labels each product gets.' : null;

  /** Draws the codes that are not there yet, and answers the pictures of all of them. */
  const draw = useCallback(
    async (kind: LabelCode): Promise<Record<string, string>> => {
      const made: Record<string, string> = {};
      for (const label of queue.map(labelOf)) {
        const key = pictureKey(kind, label);
        if (label.code !== null && !(key in pictures) && !(key in made)) made[key] = await generateBarcode(label.code, kind === 'qr' ? 'qrcode' : label.symbol);
      }
      // Only when something is new: the effect below runs again on every change of them.
      if (Object.keys(made).length > 0) setPictures((now) => ({ ...now, ...made }));
      return { ...pictures, ...made };
    },
    [queue, pictures],
  );

  // The preview draws from the pictures, so what it lacks is made while it is open: after the kind of code is switched,
  // the code is switched on, or a product is added.
  useEffect(() => {
    if (!previewOpen || !options.showBarcode) return;
    draw(options.code).catch((e) => setActionError(getApiErrorMessage(e, 'Could not draw the codes.')));
  }, [previewOpen, options.showBarcode, options.code, draw]);

  const buildHtml = async () => buildSheetHtml(queue, options.showBarcode ? await draw(options.code) : {}, options, formatCurrency);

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

  // First-page preview grid: same cols/rows as the printed sheet, scaled to screen.
  const size = LABEL_SIZES[options.size];
  const perPage = labelsPerPage(options.size);
  const previewCells = useMemo(
    () => (previewOpen ? queue.flatMap((entry) => Array.from({ length: Math.min(perPage, labelCount(entry.count)) }, (_, at) => ({ key: `${entryKey(entry)}-${at}`, label: labelOf(entry) }))).slice(0, perPage) : []),
    [previewOpen, queue, perPage],
  );

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <KeyboardAvoider>
          <ScrollView contentContainerStyle={{ paddingBottom: end }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <Muted style={styles.hint}>
              {receipt ? `Labels for what came with ${receipt.grNumber}. Print them on A4 paper.` : `Add products${shown ? ` of ${shown}` : ''}, then print their labels on A4 paper.`}
            </Muted>

            <TextField placeholder="Search by name or code" accessibilityLabel="Search products by name or code" value={search} onChange={setSearch} autoCorrect={false} />
            {query.isError ? (
              <ProblemText>{getApiErrorMessage(query.error, 'Could not load products.')}</ProblemText>
            ) : null}
            {linked.isError && !linked.data ? <ProblemText>{getApiErrorMessage(linked.error, 'Could not load the product. Search for it here.')}</ProblemText> : null}
            {receiptQuery.isError && !receipt ? <ProblemText>{getApiErrorMessage(receiptQuery.error, 'Could not load the goods receipt. Search for its products here.')}</ProblemText> : null}
            {receiptProblem ? <ProblemText>{receiptProblem}</ProblemText> : null}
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

            <Subtitle>{`To print (${queue.length})`}</Subtitle>
            {queue.length === 0 ? (
              <EmptyState icon="print-outline" message={isFilling ? 'Loading what came…' : 'Nothing to print yet. Search for a product above.'} />
            ) : (
              queue.map((entry, at) => {
                const key = entryKey(entry);
                return (
                  <LabelEntry
                    key={drawnKeys[at]}
                    entry={entry}
                    onCount={(count) => change(key, { count })}
                    onChoose={(choice) => setQueue((now) => withChoice(now, key, choice))}
                    onRemove={() => setQueue((now) => now.filter((one) => entryKey(one) !== key))}
                  />
                );
              })
            )}

            {queue.length > 0 ? (
              <>
                <Card>
                  <Subtitle>Label sheet</Subtitle>
                  <SelectField label="Size" value={options.size} options={SIZES} onChange={(chosen) => setOptions((now) => ({ ...now, size: chosen as LabelSizeKey }))} />
                  <SelectField
                    label="Kind of code"
                    value={options.code}
                    options={CODES}
                    onChange={(chosen) => {
                      setActionError(null);
                      setOptions((now) => ({ ...now, code: chosen as LabelCode }));
                    }}
                    hint={options.code === 'qr' ? 'A QR code is read by a camera or a 2D scanner. A line-only scanner cannot read it.' : undefined}
                  />
                  {(
                    [
                      ['showName', 'Product name'],
                      ['showBarcode', options.code === 'qr' ? 'QR code' : 'Barcode'],
                      ['showPrice', 'Price'],
                      ['showMrp', 'MRP (when set)'],
                      ['showSku', 'Product code'],
                    ] as const
                  ).map(([key, label]) => <YesNoField key={key} label={label} value={options[key]} onChange={(isOn) => setOptions((now) => ({ ...now, [key]: isOn }))} />)}

                  <Muted style={styles.totals}>
                    {`${labelTotal} label${labelTotal === 1 ? '' : 's'} on ${pages} A4 page${pages === 1 ? '' : 's'}, ${perPage} on a page`}
                  </Muted>
                </Card>

                <Button
                  label={previewOpen ? 'Hide preview' : 'Preview sheet'}
                  variant="secondary"
                  onPress={() => setPreviewOpen((now) => !now)}
                  disabled={!!pending}
                />

                {previewOpen ? (
                  <Card>
                    <Muted>{`Page 1 of ${pages}`}</Muted>
                    <View style={styles.previewSheet} accessible accessibilityRole="image" accessibilityLabel="The first page as it will be printed">
                      {previewCells.map(({ key, label }) => {
                        const image = options.showBarcode ? pictures[pictureKey(options.code, label)] : undefined;
                        // As printed: a QR code stands beside the words, a barcode between them.
                        const qr = options.code === 'qr' && !!image;
                        const mrp = options.showMrp ? mrpText(label, formatCurrency) : null;
                        const words = (
                          <>
                            {options.showName ? <Text numberOfLines={1} style={styles.previewName}>{label.name}</Text> : null}
                            {image && !qr ? <Image source={{ uri: image }} accessible={false} style={styles.previewBarcode} resizeMode="contain" /> : null}
                            {qr || (options.showSku && !options.showBarcode) ? <Text style={styles.previewCode}>{qr ? label.code : label.sku}</Text> : null}
                            {options.showPrice ? <Text style={styles.previewPrice}>{formatCurrency(label.price)}</Text> : null}
                            {mrp ? <Text style={styles.previewCode}>{mrp}</Text> : null}
                          </>
                        );
                        return (
                          <View key={key} style={[styles.previewLabel, qr && styles.previewLabelQr, { width: `${100 / size.cols - 1}%` }]}>
                            {qr ? (
                              <>
                                <Image source={{ uri: image }} accessible={false} style={[styles.previewQr, { width: `${(qrSide(options.size) / size.w) * 100}%` }]} resizeMode="contain" />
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

                {actionError ? <ProblemText>{actionError}</ProblemText> : null}
                {notYet ? <Muted>{notYet}</Muted> : null}

                <Button
                  label={`Print ${labelTotal} label${labelTotal === 1 ? '' : 's'}`}
                  onPress={() => void handlePrint()}
                  loading={pending === 'print'}
                  disabled={!!pending || notYet !== null}
                />
                <Button
                  label="Share as PDF"
                  variant="secondary"
                  onPress={() => void handleSharePdf()}
                  loading={pending === 'share'}
                  disabled={!!pending || notYet !== null}
                />
                <Button
                  label="Remove all"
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
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  resultText: { flex: 1 },
  resultCode: { color: colors.text, fontWeight: '600' },
  addLink: { color: colors.primaryText, fontWeight: '600' },
  totals: { marginTop: spacing.sm },
  previewSheet: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    marginTop: spacing.sm,
    // Looks like the printed sheet: white paper.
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
