import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CompanyFields } from '@/components/CompanyFields';
import { ReceiptHeadFields, ReceiptLines } from '@/components/forms/ReceiptFields';
import { FormSection } from '@/components/FormSection';
import { TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { OrderToReceiveSheet } from '@/components/OrderToReceiveSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { QueueFoot } from '@/components/QueueFoot';
import { ReceiptReviewSheet } from '@/components/ReceiptReviewSheet';
import { SelectField } from '@/components/SelectField';
import { SupplierPicker } from '@/components/SupplierPicker';
import { Button, Card, Muted } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useOrderToReceive } from '@/hooks/use-open-orders';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useMissingFacts } from '@/hooks/use-product-facts';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { useQueueForm } from '@/hooks/use-queue-form';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useAreasOfShop } from '@/hooks/use-storage-locations';
import { useUndo } from '@/hooks/use-undo';
import { companyProblems } from '@/lib/company-fields';
import { describeError, type FieldErrors } from '@/lib/errors';
import { appliesTo } from '@/lib/kit/actions';
import { PURCHASE_ORDER_ACTIONS } from '@/lib/kit/actions/purchase-order';
import { companyToday } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { orderPricesIncludeTax } from '@/lib/po-form';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { explainExpiry, type Facts, type SaveMode } from '@/lib/queued-form';
import {
  emptyReceipt, isAllThere, isEmptyReceipt, keepsEnteredLines, leftOnOrder, linesAsKnown, minusWaiting, orderLaidOver, placeOfReceived, RECEIPT_LINE_MARKS, receiptBody, receiptFormFromPayload, receiptProblems, restoredReceipt, reviewOf,
  sameReceiptLines, typeFromLines, unknownProducts, waitingOnPhone, withReceivingShop, withRestOfOrder, type ReceiptForm,
} from '@/lib/receipt-form';
import { asOf } from '@/lib/work-copy';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const NAMES = { items: 'lines', customFields: 'own' };
const MARKS = { names: NAMES, fields: ['shopId', 'grDate', 'receiptType', 'inwardShift', 'supplierName', 'supplierRef', 'remarks', 'lines'], lines: { lines: RECEIPT_LINE_MARKS } };
const NO_FACTS: Facts = new Map();
const NONE_WAITING: ReadonlyMap<string, number> = new Map();
const TYPES = [{ value: 'FULL', label: 'Full' }, { value: 'PARTIAL', label: 'Partial' }];
const SHIFTS = [{ value: '', label: 'None' }, { value: 'DAY_SHIFT', label: 'Day shift' }, { value: 'NIGHT_SHIFT', label: 'Night shift' }];

/**
 * Purchasing › New goods receipt: what has come, on its own or against a purchase order, whose lines are counted up and looked
 * over before they are posted. It goes out through the queue of the phone, so it can be made without a signal. `queued`: the refused document that is
 * corrected (from "Not sent yet").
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
    complete: (now, ownRows) => {
      const rest = leftBeside(ownRows);
      const lines = order && rest && now.orderId === order.id ? withRestOfOrder(now.lines, order, rest) : now.lines;
      return { ...now, lines: linesAsKnown(lines, { facts, hasSerials, left: rest }) };
    },
    same: { lines: sameReceiptLines },
    waits: ({ orderId }) => orderId !== undefined && orderId !== (poId ?? ''),
    company,
    marks: MARKS,
    placeOf: ({ lines: sent }, index) => placeOfReceived(sent, index, Boolean(poId)),
    words: { kind: 'Goods receipt', posted: (name) => `${name} saved and posted. Stock updated.`, explain: explainExpiry },
    onSaved: refreshReceipts,
    onStartOver: () => setRefills((count) => count + 1),
  });
  const { values, set, fillOver, locked, isBack, isReady, isWaiting, takeNewKey, correction, ownRows } = form;
  const { shopId, lines, orderId, others, isCounted } = values;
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
    if (keepsEnteredLines(lines.length, isBack, correction ? { linesOrderId, orderId: order.id } : null)) return fillOver({ ...head, isCounted });
    takeNewKey();
    fillOver({ ...head, lines: toCome, isCounted: true, others: [] });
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
    set({ lines: [], supplierName: '', orderId: '', isCounted: false, others: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeaving, poId, set]);

  const storage = useAreasOfShop(shopId);
  const defaultLocationId = storage.areas.find(({ isActive }) => isActive)?.id ?? '';

  const [open, setOpen] = useState<'order' | 'review' | null>(null);
  const [isPickingSupplier, setPickingSupplier] = useState(false);
  /** The line that the review has led to. It counts only until the form goes to something else. */
  const [lookedAt, setLookedAt] = useState<{ lineId: string; looks: number; times: number }>({ lineId: '', looks: -1, times: 0 });
  const offerUndo = useUndo(!locked);
  function leaveOrder() {
    setLeaving(true);
    router.setParams({ poId: undefined });
  }

  /** The order was laid over the form with its lines full, by an earlier build: here they begin empty. */
  function countAgain() {
    if (!order || !left) return;
    const { lines: toCome } = orderLaidOver(order, left);
    set({ lines: toCome, isCounted: true });
    offerUndo('The lines are empty again', () => set({ lines, isCounted: false }));
  }

  // Against an order the lines say it.
  const receiptType = poId ? typeFromLines(lines, left) : (values.receiptType ?? 'FULL');
  const bodyNow = () => receiptBody(values, { purchaseOrderId: order?.id, receiptType, defaultLocationId, own: company.own });
  const problemsOf = (mode: SaveMode): FieldErrors => ({
    ...receiptProblems(values, { today: companyToday(), isPost: mode === 'post', hasPlace: defaultLocationId !== '', isForOrder: Boolean(poId) }),
    ...companyProblems(company, 'goods-receipts', bodyNow(), { own: values.own, names: NAMES }),
  });
  const save = (mode: SaveMode) => void form.save(mode, bodyNow(), problemsOf(mode));
  const review = order && left ? reviewOf(lines, order, left) : null;
  const isReviewed = review !== null && !isAllThere(review, others);
  /** What the form finds wrong comes first. What is only missing for posting, and serial numbers, stand in the window. */
  function post() {
    if (!isReviewed || Object.keys(problemsOf('draft')).some((name) => !name.endsWith('.serialNumbers'))) return save('post');
    setOpen('review');
  }
  function goToLine(lineId: string) {
    setOpen(null);
    form.unmark();
    setLookedAt(({ times }) => ({ lineId, looks: form.looks, times: times + 1 }));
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
      <FormPage
        form={{ values, broughtBack: form.broughtBack, looks: form.looks + lookedAt.times }}
        hidesKeyboard
        foot={<QueueFoot foot={form.foot} draftLabel="Save draft" postLabel={isReviewed ? 'Review' : 'Save & Post'} reason={waitsFor()} onSave={(mode) => (mode === 'post' ? post() : save(mode))} />}
      >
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
          <ReceiptHeadFields supplierRef={form.field('supplierRef')} grDate={form.field('grDate')} remarks={form.field('remarks')}>
            {poId ? null : (
              <>
                <SelectField label="Receipt type" required {...form.field('receiptType')} value={receiptType} options={TYPES} onChange={(type) => set({ receiptType: type as ReceiptForm['receiptType'] })} />
                <SelectField label="Shift" {...form.field('inwardShift')} options={SHIFTS} onChange={(shift) => set({ inwardShift: shift as ReceiptForm['inwardShift'] })} />
              </>
            )}
          </ReceiptHeadFields>
        </FormSection>

        {order && !isCounted && lines.length > 0 && !locked ? (
          <Card>
            <Words>These lines were filled in before.</Words>
            <Button label="Count again from 0" variant="ghost" size="sm" onPress={countAgain} />
          </Card>
        ) : null}
        <ReceiptLines
          lines={lines}
          others={others}
          // Until the order lies over the form, everything would count as not ordered.
          order={poId ? { left: orderId === order?.id ? left : null, waiting } : null}
          shopId={shopId}
          storage={storage}
          error={form.field('lines').error}
          errorsOf={form.lineErrors('lines')}
          locked={locked}
          looks={form.looks + lookedAt.times}
          lookedAt={lookedAt.looks === form.looks ? lookedAt.lineId : null}
          onLines={(next) => set({ lines: next })}
          onOthers={(next) => set({ others: next })}
        />

        <CompanyFields own={company.own} value={values.own} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
        <Muted style={styles.note}>Draft receipts do not change the stock. Use Save & Post to increase the stock of the shop.</Muted>
      </FormPage>

      <OrderToReceiveSheet visible={open === 'order'} shopId={shopId} onPick={(id) => router.setParams({ poId: id })} onClose={() => setOpen(null)} />
      {open === 'review' && review ? (
        <ReceiptReviewSheet
          review={review}
          others={others}
          onLine={goToLine}
          onSave={(mode) => {
            // Closed first: what is refused, or still missing, is marked in the form behind it.
            setOpen(null);
            save(mode);
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  order: { gap: spacing.xs, marginBottom: spacing.md },
  note: { marginTop: spacing.md },
});
