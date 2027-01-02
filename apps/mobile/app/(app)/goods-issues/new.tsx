import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { Beside } from '@/components/Beside';
import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { LineHeader } from '@/components/LineHeader';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { QueueFoot } from '@/components/QueueFoot';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card, Muted } from '@/components/ui';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useBusinessTemplate } from '@/hooks/use-catalogue';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshGoodsIssues } from '@/hooks/use-goods-issues';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useMissingFacts } from '@/hooks/use-product-facts';
import { useProducts } from '@/hooks/use-products';
import { useQueueForm } from '@/hooks/use-queue-form';
import { useSalesOrder, useSalesOrders } from '@/hooks/use-sales-orders';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useAreasOfShop } from '@/hooks/use-storage-locations';
import { useUndo } from '@/hooks/use-undo';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { companyProblems } from '@/lib/company-fields';
import { describeError } from '@/lib/errors';
import {
  emptyIssue, giFormFromPayload, goodsIssueBody, goodsIssueProblems, hasOrderLines, isEmptyIssue, ISSUE_LINE_MARKS, ISSUE_TYPES, issueLinesAsKnown, manualLine, needsReason, placeOfIssued, restoredIssue, sameIssueLines, stockWarning,
  withIssueType, withIssuingShop, withOrderLines, withSalesOrder, type GiFormValues, type GiLineDraft, type IssueType,
} from '@/lib/goods-issue-form';
import { companyToday } from '@/lib/kit/clock';
import { hasPermission } from '@/lib/permissions';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { parseQuantity } from '@/lib/quantity';
import { backAt, UNNAMED, type Facts, type SaveMode } from '@/lib/queued-form';
import { addQuantity } from '@/lib/scan-add';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

const NAMES = { items: 'lines', customFields: 'own', remarks: 'notes' };
const MARKS = { names: NAMES, fields: ['shopId', 'giDate', 'issueType', 'otherReason', 'notes', 'lines'], lines: { lines: ISSUE_LINE_MARKS } };
const NO_FACTS: Facts = new Map();
const NO_STOCK: Readonly<Record<string, number>> = {};
const SAID_MS = 2500;

type Said = { message: string; tone: 'success' | 'error' | 'info' };
type Picked = { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean; stockByShop?: Record<string, number>; currentStock?: number };

/**
 * Stock › New goods issue, laid out as on the web: what it is for, where it leaves from, and the items. A sales order fills in what
 * is still to be shipped. It goes out through the queue of the phone, so it can be made without a signal. `queued`: the refused
 * document that is corrected (from "Not sent yet").
 */
export default function NewGoodsIssueScreen() {
  const { queued } = useLocalSearchParams<{ queued?: string }>();
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const scope = useShopScope();
  const company = useCompanyFields('goods-issues');
  const hasSerials = useSerialsOn();
  const refreshIssues = useRefreshGoodsIssues();
  // Issuing against a sales order reads that order, which a supervisor may not. The guest house issues for use, most of the time.
  const seesSales = hasPermission(user, 'shop:read');
  const isForUse = useBusinessTemplate() === 'guest-house' || !seesSales;
  const usual: IssueType = isForUse ? 'Usage' : 'Sales Order';
  const [facts, setFacts] = useState(NO_FACTS);

  const form = useQueueForm<GiFormValues>({
    path: '/goods-issues',
    queued,
    draft: queued ? `goods-issue:queued:${queued}` : 'goods-issue',
    start: () => emptyIssue(scope.shopId, companyToday(), usual),
    isEmpty: (now) => isEmptyIssue(now, { isCorrection: queued !== undefined }),
    restore: restoredIssue,
    fromRequest: giFormFromPayload,
    complete: (now) => ({ ...now, lines: issueLinesAsKnown(now.lines, facts, hasSerials) }),
    same: { lines: sameIssueLines },
    company,
    marks: MARKS,
    placeOf: ({ lines: sent }, index) => placeOfIssued(sent, index),
    words: { kind: 'Goods issue', posted: (name) => `${name} created and posted` },
    onSaved: refreshIssues,
  });
  const { values, set, fill, fillOver, locked, isFresh, correction } = form;
  const { issueType, salesOrder, shopId, lines } = values;
  useMissingFacts(lines.filter(({ label }) => label === UNNAMED).map(({ productId }) => productId), setFacts);
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked }, (id) => fillOver({ shopId: id }));

  // The settings can come after the form has opened.
  useEffect(() => {
    if (isFresh && issueType !== usual) fill(withIssueType(values, usual));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFresh, issueType, usual, fill]);

  const { areas: places } = useAreasOfShop(shopId);
  const isForOrder = issueType === 'Sales Order';
  const ordersQuery = useSalesOrders({ shopId: shopId || undefined, status: 'CONFIRMED' }, seesSales);
  const orders = (ordersQuery.data ?? []).filter((one) => !shopId || one.shopId === shopId);
  const orderQuery = useSalesOrder(isForOrder && salesOrder ? salesOrder.id : '');
  const { data: order, isFetching: isReadingOrder } = orderQuery;

  // A sales order that was just chosen fills in the lines, once: an order of a kept form has them already, with what was typed. A copy
  // on the phone can be from before something of it was shipped, so it only counts once nothing newer is on its way.
  const [toFill, setToFill] = useState<string | null>(null);
  useEffect(() => {
    if (!order || isReadingOrder || toFill !== order.id) return;
    setToFill(null);
    set((now) => withOrderLines(now, order, hasSerials));
  }, [order, isReadingOrder, toFill, hasSerials, set]);
  const lacksItems = isForOrder && salesOrder !== null && !hasOrderLines(lines);
  // Saved while they are being read, the issue would name this order and have none of its items.
  const isFilling = isReadingOrder && lacksItems;
  function chooseOrder(id: string) {
    const chosen = orders.find((one) => one.id === id);
    const isSame = id === salesOrder?.id;
    // Chosen once more: the lines have been filled in, and what was typed in them since stays.
    if (!chosen || (isSame && !lacksItems)) return;
    if (isSame) return void orderQuery.refetch().then(() => setToFill((other) => other ?? id));
    setToFill(id);
    set((now) => withSalesOrder(now, { id: chosen.id, soNumber: chosen.soNumber }));
  }

  // What the shop holds, for what is available to issue (as the web loads it), and that of products found beside it.
  const productsQuery = useProducts({ shopId: shopId || undefined, isActive: true, limit: 500, page: 1 });
  const [found, setFound] = useState(NO_STOCK);
  const stock = useMemo(() => {
    const known = new Map<string, number>();
    // What is on the phone can be days old: then it is unknown, and the server decides.
    if (!productsQuery.data || productsQuery.data.fromSaved) return known;
    for (const product of productsQuery.data.items) {
      const held = shopId ? product.stockByShop?.[shopId] : (product.totalStock ?? product.currentStock);
      if (held !== undefined) known.set(product.id, held);
    }
    for (const [id, held] of Object.entries(found)) known.set(id, held);
    return known;
  }, [productsQuery.data, found, shopId]);

  function chooseShop(id: string) {
    if (id === shopId) return;
    setFound(NO_STOCK);
    set((now) => withIssuingShop(now, id));
  }

  const [isScanning, setScanning] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [scanProblem, setScanProblem] = useState<string | null>(null);
  const saidTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function say(message: string, tone: Said['tone']) {
    if (saidTimer.current) clearTimeout(saidTimer.current);
    setSaid({ message, tone });
    saidTimer.current = setTimeout(() => setSaid(null), SAID_MS);
  }

  /** A product that is on the issue already gets more on its line. */
  function add(product: Picked, quantity = 1) {
    const held = (shopId ? product.stockByShop?.[shopId] : undefined) ?? product.currentStock;
    if (held !== undefined) setFound((now) => ({ ...now, [product.id]: held }));
    setScanProblem(null);
    set(({ lines: now }) => ({
      lines: now.some(({ productId }) => productId === product.id)
        ? now.map((line) => (line.productId === product.id ? { ...line, issueQty: String(addQuantity(parseQuantity(line.issueQty) || 0, quantity)) } : line))
        : [...now, { ...manualLine(product, hasSerials), issueQty: String(quantity) }],
    }));
  }
  const unknown = useUnknownCode({ shopId, where: 'issue', onResolved: (product) => add(product) });
  async function onScanned(code: string): Promise<boolean> {
    try {
      const result = await scanForDocument(code, shopId || undefined, { phoneFirst: true });
      if (result.kind === 'add') {
        add(result.product, result.quantity);
        say(`✓ ${result.message}`, 'success');
      } else if (result.kind === 'refused') say(result.message, 'error');
      else if (result.kind === 'not-here') {
        // It stands in the form too, where it can be read for longer.
        setScanProblem(result.message);
        say(result.message, 'error');
      } else if (result.kind === 'unknown') {
        setScanning(false);
        unknown.offer(result.barcode, result.policy);
      }
    } catch (error) {
      // Closed, so that it is seen in the form.
      setScanning(false);
      setScanProblem(describeError(error, 'Could not look up the scanned barcode.').message);
    }
    // It stays open for the next one.
    return false;
  }

  const offerUndo = useUndo(!locked);
  const idOf = ({ productId }: GiLineDraft) => productId;
  const changeLine = (productId: string, patch: Partial<GiLineDraft>) => set((now) => ({ lines: now.lines.map((line) => (line.productId === productId ? { ...line, ...patch } : line)) }));
  function removeLine(line: GiLineDraft, at: number) {
    set((now) => ({ lines: now.lines.filter(({ productId }) => productId !== line.productId) }));
    offerUndo('Line removed', () => set((now) => ({ lines: backAt(now.lines, line, at, idOf) })));
  }

  function save(mode: SaveMode) {
    const body = goodsIssueBody(values, company.own);
    const wrong = { ...goodsIssueProblems(values, companyToday()), ...companyProblems(company, 'goods-issues', body, { own: values.own, names: NAMES }) };
    void form.save(mode, body, wrong);
  }
  function orderHint(): string | undefined {
    if (orderQuery.isError && !order) return `Could not load the items of this order. ${describeError(orderQuery.error).message}`;
    if (isReadingOrder) return 'Loading the items…';
    if (lacksItems) return 'None of its items are on this issue. Choose it again to fill them in.';
    if (ordersQuery.isError && orders.length === 0) return `Could not load the sales orders. ${describeError(ordersQuery.error).message}`;
    return ordersQuery.isSuccess && orders.length === 0 ? 'No confirmed sales orders for this shop.' : undefined;
  }

  return (
    <PermissionGate permission="goods_issue:create">
      <FormPage form={form} hidesKeyboard foot={<QueueFoot foot={form.foot} draftLabel="Save draft" postLabel="Create and post" reason={isReadOnly ? READ_ONLY_MESSAGE : isFilling ? 'Loading the items of the sales order…' : null} warning={stockWarning(values, stock)} onSave={save} />}>
        {correction ? (
          <Card>
            {correction.reason && !correction.isGone ? <Words tone="strong">{correction.reason}</Words> : null}
            <Muted>{correction.isGone ? 'This document is no longer waiting to be corrected. Look in “Not sent yet”.' : 'Correct what was refused, then save. It replaces the document waiting on this phone.'}</Muted>
          </Card>
        ) : null}

        <FormSection title="Goods issue">
          <SelectField label="Issue type" {...form.field('issueType')} options={ISSUE_TYPES.filter((type) => seesSales || type !== 'Sales Order').map((type) => ({ value: type, label: type }))} onChange={(type) => set((now) => withIssueType(now, type as IssueType))} />
          {needsReason(issueType) ? <TextField label={issueType === 'Usage' ? 'Usage reason *' : 'Other reason *'} placeholder="Describe why this issue is being raised" {...form.field('otherReason')} /> : null}
          {isForOrder ? <SelectField label="Sales order" placeholder="Select sales order" value={salesOrder?.id ?? ''} options={orders.map(({ id, soNumber, customer }) => ({ value: id, label: soNumber, description: customer?.customerName }))} onChange={chooseOrder} hint={orderHint()} disabled={locked} /> : null}
          <DayField label="Issue date" {...form.field('giDate')} max={companyToday()} />
          <TextField label="Notes" placeholder="Optional notes for this issue" multiline {...form.field('notes')} />
        </FormSection>

        <FormSection title="From">
          {scope.shops.length > 1 || form.field('shopId').error ? (
            <SelectField label="Shop" required placeholder="Choose the shop" {...form.field('shopId')} options={scope.shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} onChange={chooseShop} />
          ) : null}
          <SelectField
            label="Storage area"
            placeholder={shopId ? 'Choose the storage area (optional)' : 'Choose a shop first'}
            value={values.storageLocation?.id ?? ''}
            options={[{ value: '', label: 'None' }, ...places.map(({ id, code, name }) => ({ value: id, label: `${code} — ${name}` }))]}
            onChange={(id) => {
              const place = places.find((one) => one.id === id);
              set({ storageLocation: place ? { id: place.id, name: place.name } : null });
            }}
            disabled={!shopId || locked}
          />
        </FormSection>

        <MarkedGroup error={form.field('lines').error}>
          <FormSection title={`Items (${lines.length})`} hint={lines.length > 0 ? undefined : isForOrder ? 'Choose a sales order above to fill the items, or add products below.' : undefined}>
            {scanProblem ? <Muted style={styles.problem}>{scanProblem}</Muted> : null}
            {lines.map((line, index) => {
              const { productId, label, soQty, issueQty, uom, batch, serialised, serials = [] } = line;
              const errors = form.lineErrors('lines')(index);
              const held = stock.get(productId);
              const isShort = held !== undefined && parseQuantity(issueQty) > held;
              return (
                <Card key={productId}>
                  <LineHeader title={label} detail={[soQty > 0 ? `Ordered: ${soQty}` : null, held === undefined ? null : `Available: ${held}`].filter(Boolean).join(' · ') || null} onRemove={locked ? undefined : () => removeLine(line, index)} />
                  <Beside>
                    <TextField
                      label={uom ? `Issue quantity (${uom})` : 'Issue quantity'}
                      keyboardType="decimal-pad"
                      value={issueQty}
                      onChange={(text) => changeLine(productId, { issueQty: text })}
                      error={errors.quantity}
                      hint={isShort ? `This phone shows ${held} in this shop.` : undefined}
                      disabled={locked}
                      accessibilityLabel={`Issue quantity of ${label}`}
                    />
                    <TextField label="Batch" placeholder="Optional" value={batch} onChange={(text) => changeLine(productId, { batch: text })} disabled={locked} accessibilityLabel={`Batch of ${label}`} />
                  </Beside>
                  {serialised ? (
                    <MarkedGroup error={errors.serialNumbers}>
                      <SerialLineButton label={label} quantity={issueQty} mode="out" productId={productId} shopId={shopId || undefined} value={serials} onChange={(numbers) => changeLine(productId, { serials: numbers })} disabled={locked} />
                    </MarkedGroup>
                  ) : null}
                </Card>
              );
            })}
            {locked ? null : !shopId ? <Muted>Choose a shop first.</Muted> : (
              <>
                <View style={styles.scan}>
                  <Button label="Scan barcode" icon="barcode-outline" variant="secondary" onPress={() => { setScanProblem(null); setSaid(null); setScanning(true); }} />
                </View>
                <ProductPicker shopId={shopId} placeholder="Type to add a product…" withOldStock={false} onPick={add} />
              </>
            )}
          </FormSection>
        </MarkedGroup>

        <CompanyFields own={company.own} value={values.own} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
      </FormPage>

      <BarcodeScanner visible={isScanning} continuous title="Scan items to issue" statusMessage={said?.message} statusTone={said?.tone} onClose={() => setScanning(false)} onScanned={onScanned} />
      {unknown.sheet}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  scan: { marginBottom: spacing.md },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});
