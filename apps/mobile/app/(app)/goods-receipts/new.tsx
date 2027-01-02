import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { OrderToReceiveSheet } from '@/components/OrderToReceiveSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { QueueFoot } from '@/components/QueueFoot';
import { ReceiptLineCard } from '@/components/ReceiptLineCard';
import { SelectField } from '@/components/SelectField';
import { SupplierPicker } from '@/components/SupplierPicker';
import { Button, Card, Muted } from '@/components/ui';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useOrderToReceive } from '@/hooks/use-open-orders';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useMissingFacts } from '@/hooks/use-product-facts';
import type { Product } from '@/hooks/use-products';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { useQueueForm } from '@/hooks/use-queue-form';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useAreasOfShop } from '@/hooks/use-storage-locations';
import { useUndo } from '@/hooks/use-undo';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { companyProblems } from '@/lib/company-fields';
import { describeError } from '@/lib/errors';
import { appliesTo } from '@/lib/kit/actions';
import { PURCHASE_ORDER_ACTIONS } from '@/lib/kit/actions/purchase-order';
import { companyToday } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { orderPricesIncludeTax } from '@/lib/po-form';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { backAt, explainExpiry, lineName, type Facts, type SaveMode } from '@/lib/queued-form';
import {
  addToReceipt, emptyReceipt, isEmptyReceipt, keepsEnteredLines, leftOnOrder, linesAsKnown, minusWaiting, orderLaidOver, rateOf, RECEIPT_LINE_MARKS, receiptBody, receiptFormFromPayload, receiptProblems, restoredReceipt, sameReceiptLines, splitLine,
  typeFromLines, unknownProducts, waitingOnPhone, withReceivingShop, type ReceiptForm, type ReceiptLine,
} from '@/lib/receipt-form';
import { asOf } from '@/lib/work-copy';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

const NAMES = { items: 'lines', customFields: 'own' };
const MARKS = { names: NAMES, fields: ['shopId', 'grDate', 'receiptType', 'inwardShift', 'supplierName', 'supplierRef', 'remarks', 'lines'], lines: { lines: RECEIPT_LINE_MARKS } };
const NO_FACTS: Facts = new Map();
const NONE_WAITING: ReadonlyMap<string, number> = new Map();
const TYPES = [{ value: 'FULL', label: 'Full receipt' }, { value: 'PARTIAL', label: 'Partial receipt' }];
const SHIFTS = [{ value: '', label: 'None' }, { value: 'DAY_SHIFT', label: 'Day shift' }, { value: 'NIGHT_SHIFT', label: 'Night shift' }];
const SAID_MS = 2500;

type Said = { message: string; tone: 'success' | 'error' | 'info' };
type Received = Pick<Product, 'id' | 'productCode' | 'description' | 'uom'> & { purchasePrice?: unknown; isSerialised?: boolean; expiryTracking?: Product['expiryTracking'] };

/**
 * Purchasing › New goods receipt: what has come, on its own or against a purchase order. It goes out through the queue of the
 * phone, so it can be made without a signal. `queued`: the refused document that is corrected (from "Not sent yet").
 */
export default function NewGoodsReceiptScreen() {
  const { poId, queued } = useLocalSearchParams<{ poId?: string; queued?: string }>();
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const scope = useShopScope();
  const company = useCompanyFields('goods-receipts');
  const hasSerials = useSerialsOn();
  const refreshReceipts = useRefreshGoodsReceipts();
  const { order: read, savedAt, isError: isOrderMissing, error: orderError } = useOrderToReceive(poId ?? '');
  const order = poId ? read : undefined;
  const ordered = useMemo(() => (order ? leftOnOrder(order) : null), [order]);
  // Other receipts for this order that are still on this phone. The server does not know of them yet.
  const queue = useQueuedDocuments();
  const isQueueRead = !queue.isFetching && (queue.data !== undefined || queue.isError);
  const waitingBeside = (ownRows: readonly string[]) => (order ? waitingOnPhone(queue.data ?? [], order.id, ownRows) : NONE_WAITING);
  const leftBeside = (ownRows: readonly string[]) => ordered && minusWaiting(ordered, waitingBeside(ownRows));
  const [facts, setFacts] = useState(NO_FACTS);
  /** Counts up when a draft is thrown away: the lines of the order are then filled in again. */
  const [refills, setRefills] = useState(0);

  const form = useQueueForm<ReceiptForm>({
    path: '/goods-receipts',
    queued,
    // One for receipts without an order, one for each order, and one for each correction.
    draft: queued ? `goods-receipt:queued:${queued}` : !poId ? 'goods-receipt' : order ? `goods-receipt:order:${poId}` : null,
    start: () => emptyReceipt(scope.shopId, companyToday()),
    isEmpty: (now) => isEmptyReceipt(now, { isCorrection: queued !== undefined }),
    restore: restoredReceipt,
    fromRequest: receiptFormFromPayload,
    complete: (now, ownRows) => ({ ...now, lines: linesAsKnown(now.lines, { facts, hasSerials, left: leftBeside(ownRows) }) }),
    same: { lines: sameReceiptLines },
    waits: ({ orderId }) => orderId !== undefined && orderId !== (poId ?? ''),
    company,
    marks: MARKS,
    words: { kind: 'Goods receipt', posted: (name) => `${name} saved and posted. Stock updated.`, explain: explainExpiry },
    onSaved: refreshReceipts,
    onStartOver: () => setRefills((count) => count + 1),
  });
  const { values, set, fillOver, locked, isBack, isReady, isWaiting, takeNewKey, correction, ownRows } = form;
  const { shopId, lines, orderId } = values;
  const waiting = waitingBeside(ownRows);
  const left = leftBeside(ownRows);
  useMissingFacts(unknownProducts(lines), setFacts);
  // Against an order the shop is that of the order.
  useShopOfForm(poId ? { shops: [], shopId: '' } : scope, { current: shopId, isFresh: form.isFresh, locked }, (id) => fillOver({ shopId: id }));

  // A half-typed correction can be for another order than the link names, or for none.
  useEffect(() => {
    if (isWaiting) router.setParams({ poId: orderId || undefined });
  }, [isWaiting, orderId]);

  // The order is laid over the form once. What was entered for it before stays, held against what it still waits for now.
  const laidOver = useRef('');
  useEffect(() => {
    if (!order) {
      // Coming back to an order that was left lays it over again.
      laidOver.current = '';
      return;
    }
    const time = `${order.id}:${refills}`;
    // Without the queue, what waits there would be offered again.
    if (!isReady || !isQueueRead || laidOver.current === time) return;
    laidOver.current = time;
    const linesOrderId = orderId ?? (correction?.payload as { purchaseOrderId?: string } | null | undefined)?.purchaseOrderId;
    const { lines: toCome, ...head } = orderLaidOver(order, left ?? undefined);
    if (keepsEnteredLines(lines.length, isBack, correction ? { linesOrderId, orderId: order.id } : null)) return fillOver(head);
    takeNewKey();
    fillOver({ ...head, lines: toCome });
    // Once for each order: what is typed from here on stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, isReady, isQueueRead, refills]);

  // Leaving the order starts a plain receipt again, with a key of its own: what is typed from here on is for no order. Only once the
  // page has let go of the order, or the draft of it would be emptied too.
  const [isLeaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!isLeaving || poId) return;
    setLeaving(false);
    takeNewKey();
    set({ lines: [], supplierName: '', orderId: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeaving, poId, set]);

  const { areas, hint: placeHint } = useAreasOfShop(shopId);
  const places = areas.filter(({ isActive }) => isActive);
  const defaultLocationId = places[0]?.id ?? '';

  const [open, setOpen] = useState<'order' | 'scanner' | null>(null);
  const [isPickingSupplier, setPickingSupplier] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [scanProblem, setScanProblem] = useState<string | null>(null);
  const saidTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function say(message: string, tone: Said['tone']) {
    if (saidTimer.current) clearTimeout(saidTimer.current);
    setSaid({ message, tone });
    saidTimer.current = setTimeout(() => setSaid(null), SAID_MS);
  }

  // The lines as they are right now, for scans that arrive between two renders.
  const linesNow = useRef(lines);
  linesNow.current = lines;
  /** Adds a scanned or picked product, and says what happened. */
  function add(product: Received, quantity: number, text: string) {
    const outcome = addToReceipt(
      linesNow.current,
      { productId: product.id, label: lineName(product), uom: product.uom, purchaseRate: rateOf(product.purchasePrice), serialised: hasSerials && Boolean(product.isSerialised), expiry: product.expiryTracking },
      quantity,
      { order: Boolean(poId), storageLocationId: defaultLocationId },
    );
    const code = product.productCode;
    setScanProblem(null);
    if (!('left' in outcome)) {
      linesNow.current = outcome.lines;
      set({ lines: outcome.lines });
      return say(`✓ ${text}`, 'success');
    }
    if (outcome.kind === 'full') return say(`${code}: all that was ordered is already entered`, 'info');
    const isOnItsWay = outcome.kind === 'not-on-order' && waiting.has(product.id);
    const problem = isOnItsWay ? `${code}: all that is still to come waits on this phone already, in another receipt.` : outcome.kind === 'not-on-order' ? `Not on this order: ${code}` : `${code}: only ${outcome.left} still to come, and this pack holds ${quantity}. Type the quantity.`;
    setScanProblem(problem);
    say(problem, 'error');
  }

  const unknown = useUnknownCode({ shopId, where: 'receipt', onResolved: (product) => add(product, 1, `${product.productCode} added`) });
  async function onScanned(code: string): Promise<boolean> {
    try {
      const result = await scanForDocument(code, shopId || undefined, { phoneFirst: true });
      if (result.kind === 'add') add(result.product, result.quantity, result.message);
      else if (result.kind === 'refused') say(result.message, 'error');
      else if (result.kind === 'not-here') {
        // It stands in the form too, where it can be read for longer.
        setScanProblem(result.message);
        say(result.message, 'error');
      } else if (result.kind === 'unknown' && poId) say(`Not on this order: "${result.barcode}"`, 'error');
      else if (result.kind === 'unknown') {
        setOpen(null);
        unknown.offer(result.barcode, result.policy);
      }
    } catch (error) {
      // Closed, so that it is seen in the form.
      setOpen(null);
      setScanProblem(describeError(error, 'Could not look up the scanned barcode.').message);
    }
    // It stays open for the next one.
    return false;
  }

  const offerUndo = useUndo(!locked);
  const idOf = ({ lineId }: ReceiptLine) => lineId;
  const changeLine = (lineId: string, patch: Partial<ReceiptLine>) => set((now) => ({ lines: now.lines.map((line) => (line.lineId === lineId ? { ...line, ...patch } : line)) }));
  function removeLine(line: ReceiptLine, at: number) {
    set((now) => ({ lines: now.lines.filter(({ lineId }) => lineId !== line.lineId) }));
    offerUndo('Line removed', () => set((now) => ({ lines: backAt(now.lines, line, at, idOf) })));
  }
  function leaveOrder() {
    setLeaving(true);
    router.setParams({ poId: undefined });
  }

  const receiptType = values.receiptType ?? typeFromLines(lines, left);
  function save(mode: SaveMode) {
    const body = receiptBody(values, { purchaseOrderId: order?.id, receiptType, defaultLocationId, own: company.own });
    const wrong = { ...receiptProblems(values, { today: companyToday(), isPost: mode === 'post', hasPlace: defaultLocationId !== '' }), ...companyProblems(company, 'goods-receipts', body, { own: values.own, names: NAMES }) };
    void form.save(mode, body, wrong);
  }

  const canReceive = !order || appliesTo(PURCHASE_ORDER_ACTIONS, 'receive', order);
  /** Without the order the receipt would be saved as bought outside one. */
  function waitsFor(): string | null {
    if (isReadOnly) return READ_ONLY_MESSAGE;
    if (poId && !order) return isOrderMissing ? `Could not load the purchase order. ${describeError(orderError).message}` : 'Loading the purchase order…';
    if (order && !canReceive) return `This purchase order is ${documentStatus('purchase-order', order.lifecycleStatus).label.toLowerCase()}. Goods can only be received against confirmed or partially received orders.`;
    return null;
  }
  const orderShop = order?.shop?.shopName ?? scope.shops.find(({ id }) => id === shopId)?.shopName;

  return (
    <PermissionGate permission="goods_receipt:create">
      <FormPage form={form} hidesKeyboard foot={<QueueFoot foot={form.foot} draftLabel="Save draft" postLabel="Save & Post" reason={waitsFor()} onSave={save} />}>
        {correction ? (
          <Card>
            {correction.reason && !correction.isGone ? <Words tone="strong">{correction.reason}</Words> : null}
            <Muted>{correction.isGone ? 'This document is no longer waiting to be corrected. Look in “Not sent yet”.' : 'Correct what was refused, then save. It replaces the document waiting on this phone.'}</Muted>
          </Card>
        ) : null}

        <FormSection title="Receipt details">
          {poId ? (
            <View style={styles.order}>
              <Words tone="strong">{order ? `Against ${order.poNumber} · ${order.supplier}` : 'Against a purchase order'}</Words>
              {orderShop ? <Muted>{`For ${orderShop}`}</Muted> : null}
              {order && savedAt !== null ? <Words>{`As of ${asOf(savedAt)}. What came in since is not in it.`}</Words> : null}
              {waiting.size > 0 ? <Words>Another receipt for this order waits on this phone. What came with it is not offered again here.</Words> : null}
              {order && orderPricesIncludeTax(order.remarks) ? <Muted>The order’s rates include GST. Each purchase rate below is without it, because GST is not part of what the stock costs.</Muted> : null}
              {locked ? null : <Button label="Not against a purchase order" variant="ghost" size="sm" onPress={leaveOrder} />}
            </View>
          ) : (
            <>
              {scope.shops.length > 1 || form.field('shopId').error ? (
                <SelectField label="Shop" required placeholder="Choose the shop" {...form.field('shopId')} options={scope.shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} onChange={(id) => set((now) => withReceivingShop(now, id))} />
              ) : null}
              {hasPermission(user, 'purchase_order:read') ? (
                <View style={styles.order}>
                  <Button label="Receive against a purchase order" icon="document-text-outline" variant="secondary" disabled={!shopId || locked} onPress={() => setOpen('order')} />
                </View>
              ) : null}
            </>
          )}
          <TextField label="Supplier name *" placeholder="Supplier name" {...form.field('supplierName')} editable={!poId} />
          {poId || locked || !hasPermission(user, 'supplier:read') ? null : isPickingSupplier ? (
            <View style={styles.order}>
              <SupplierPicker
                offline
                onPick={({ supplierName }) => {
                  set({ supplierName });
                  setPickingSupplier(false);
                }}
              />
            </View>
          ) : <Button label="Choose from your suppliers" variant="ghost" size="sm" onPress={() => setPickingSupplier(true)} />}
          <TextField label="Supplier reference" placeholder="Supplier’s invoice or order number" {...form.field('supplierRef')} />
          <DayField label="Receipt date" {...form.field('grDate')} max={companyToday()} />
          <SelectField label="Receipt type" required {...form.field('receiptType')} value={receiptType} options={TYPES} onChange={(type) => set({ receiptType: type as ReceiptForm['receiptType'] })} />
          {poId ? null : <SelectField label="Shift" {...form.field('inwardShift')} options={SHIFTS} onChange={(shift) => set({ inwardShift: shift as ReceiptForm['inwardShift'] })} />}
          <TextField label="Remarks" placeholder="Optional notes" multiline {...form.field('remarks')} />
        </FormSection>

        <MarkedGroup error={form.field('lines').error}>
          <FormSection title={`Items (${lines.length})`}>
            {scanProblem ? <Muted style={styles.problem}>{scanProblem}</Muted> : null}
            {lines.map((line, index) => (
              <ReceiptLineCard
                key={line.lineId}
                line={line}
                waiting={waiting.get(line.productId)}
                shopId={shopId}
                places={places}
                placeHint={placeHint || undefined}
                errors={form.lineErrors('lines')(index)}
                disabled={locked}
                onChange={(patch) => changeLine(line.lineId, patch)}
                onRemove={() => removeLine(line, index)}
                onSplit={() => set({ lines: splitLine(lines, line.lineId) })}
              />
            ))}
            {locked ? null : !shopId ? <Muted>Select a shop first.</Muted> : (
              <>
                <View style={styles.order}>
                  <Button label="Scan barcode" icon="barcode-outline" variant="secondary" onPress={() => { setScanProblem(null); setSaid(null); setOpen('scanner'); }} />
                </View>
                {poId ? null : <ProductPicker shopId={shopId} placeholder="Type to add a product…" onPick={(product) => add(product, 1, `${product.productCode} +1`)} />}
              </>
            )}
          </FormSection>
        </MarkedGroup>

        <CompanyFields own={company.own} value={values.own} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
        <Muted style={styles.note}>Draft receipts do not change the stock. Use Save & Post to increase the stock of the shop.</Muted>
      </FormPage>

      <OrderToReceiveSheet visible={open === 'order'} shopId={shopId} onPick={(id) => router.setParams({ poId: id })} onClose={() => setOpen(null)} />
      <BarcodeScanner visible={open === 'scanner'} continuous title="Scan items to receive" statusMessage={said?.message} statusTone={said?.tone} onClose={() => setOpen(null)} onScanned={onScanned} />
      {unknown.sheet}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  order: { gap: spacing.xs, marginBottom: spacing.md },
  problem: { color: colors.danger, marginBottom: spacing.sm },
  note: { marginTop: spacing.md },
});
