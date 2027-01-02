import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerPicker } from '@/components/CustomerPicker';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { Buttons } from '@/components/kit/Parts';
import { LineHeader } from '@/components/LineHeader';
import { HeldSaleSummary } from '@/components/pos/HeldSaleSummary';
import { ParkedSaleCard } from '@/components/pos/ParkedSaleCard';
import { TillUnknownPanel } from '@/components/pos/TillUnknownPanel';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ProductPicker } from '@/components/ProductPicker';
import { RefusalText } from '@/components/RefusalText';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useParkedSales } from '@/hooks/use-parked-sales';
import { postSale, refreshTillPreview, shiftOf, useRefreshAfterSale, useShifts, useTills, type CompletedSale, type HeldSale, type SaleBody, type SalePreview, type SaleRequest } from '@/hooks/use-pos';
import { usePaymentModes } from '@/hooks/use-record-payment';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { draftKey, saveDraft } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { CASH_CUSTOMER_NAME, sellsToWalkIn, walkInFields, walkInProblem } from '@/lib/pos/walk-in';
import { addToCart, cartExpired, cashMethodNames, cashTaken, emptySale, isGuestHouse, methodLabel, putBackSale, tillLines, tillMethods, tillPayments, tillRefusal, tillShop, withHeldSale, withReferences, type TillDraft } from '@/lib/pos/till';
import { workStorage } from '@/lib/room';
import { serialProblem } from '@/lib/serials';
import type { Saved, SaveRecord } from '@/lib/save-once';
import { TILL_WORDS } from '@/lib/till-words';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** After this long without an answer the next buyer need not wait for it. */
const SLOW_SEND_MS = 5_000;
/** A field keeps this much room, times the size of the text: with large text they stand below each other. */
const FIELD_WIDTH = 110;

const freshSale = (shopId: string, tillId = '', method = ''): TillDraft => ({ shopId, tillId, customer: null, walkIn: false, walkInName: '', walkInPhone: '', cart: [], method, split: null, received: '', references: {} });

/**
 * Inventory › Sales › Point of sale: scan or search products, the server's total, payment by the till's
 * methods (split allowed) with change, and the sale saved once. A sale whose end is not known can be
 * charged again, asked about, or set aside so the next buyer is served. Online only.
 */
export default function TillScreen() {
  const user = useAuthStore((s) => s.user);
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  // What this person may do, and which pages stand in their menus.
  const now = useActionContext();
  const readOnly = now.isReadOnly;
  const online = useIsOnline();
  const guestHouse = isGuestHouse(useMobileConfig().data);
  const { shops, shopId: workingShop } = useShopScope();
  // Home names the till of the open shift. A cart that was kept stays with its own.
  const { tillId: shiftTill } = useLocalSearchParams<{ tillId?: string }>();
  const [draft, setDraft] = useState<TillDraft>(() => freshSale(workingShop, shiftTill));
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  const refresh = useRefreshAfterSale();
  const queryClient = useQueryClient();
  const parked = useParkedSales();
  const sentSale = useRef<HeldSale | null>(null);
  const sentAt = useRef(0);

  const save = useSaveOnce<HeldSale, CompletedSale>({
    form: 'pos-sale',
    quiet: true,
    send: (sale, key) => postSale(sale.request, key),
    onSaved: (saved, screenOpen) => finish(saved, screenOpen),
  });

  const drafts = useFormDraft<TillDraft>({
    key: draftKey('pos-sale', user),
    value: draft,
    isEmpty: (d) => emptySale(d) || cartExpired(d.editedAt),
    restore: (d) => {
      setDraft({ ...freshSale(workingShop), ...d, editedAt: d.editedAt ?? Date.now() });
      // A key that may hold an earlier version's sale is only asked about, never sent again.
      if (!d.unconfirmed) save.adoptKey(d.key);
    },
  });

  /** A change the person made. */
  const edit = (change: Partial<TillDraft> | ((d: TillDraft) => Partial<TillDraft>)) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...(typeof change === 'function' ? change(d) : change), editedAt: Date.now() }));
  };

  const editable = !save.locked && !draft.unconfirmed;
  // The cart goes to another shop by itself only where it has none, or where its own is no longer open to the person: with one shop left
  // there are no chips to change it with.
  const shopId = tillShop(draft.shopId, shops, workingShop);
  useEffect(() => {
    if (shopId === draft.shopId || (draft.shopId && !editable)) return;
    setDraft((d) => (d.shopId ? { ...d, shopId, tillId: '', customer: null } : { ...d, shopId }));
  }, [shopId, draft.shopId, editable]);

  // A sale held from an earlier visit: its change is shown if the server turns out to hold it, and its cart comes back
  // if the phone no longer has it.
  useEffect(() => {
    const held = save.unknown?.body;
    if (!held) return;
    sentSale.current = held;
    setDraft((d) => withHeldSale(d, held.form, save.key));
  }, [save.unknown, save.key]);

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (save.phase !== 'sending') {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_SEND_MS);
    return () => clearTimeout(timer);
  }, [save.phase]);

  // A refused sale may mean the shift, the stock or a price changed: the total is worked out again.
  useEffect(() => {
    if (save.refusal) void refreshTillPreview(queryClient);
  }, [save.refusal, queryClient]);

  const tillsQuery = useTills(draft.shopId);
  const tills = tillsQuery.data ?? [];
  const till = tills.find((t) => t.id === draft.tillId) ?? tills[0] ?? null;
  const shiftsQuery = useShifts(draft.shopId, 'OPEN');
  const shift = shiftOf(shiftsQuery.data, till?.id ?? null);
  const methods = tillMethods(till?.paymentMethods);
  const method = methods.includes(draft.method) ? draft.method : methods[0];
  const cashNames = cashMethodNames(usePaymentModes('customer').data);

  const lines = tillLines(draft.cart);
  // A walk-in sale: no customer, and no other till default, or "Sell to walk-in" asked for.
  const walkIn = sellsToWalkIn(draft, till);
  const body: SaleBody | null =
    draft.shopId && lines.lines
      ? { shopId: draft.shopId, ...(till ? { posProfileId: till.id } : {}), ...(draft.customer ? { customerId: draft.customer.id } : walkIn ? { walkIn: true } : {}), lines: lines.lines }
      : null;
  const walkInIssue = walkIn ? walkInProblem(draft.walkInName, draft.walkInPhone) : null;
  const preview = useDocumentPreview<SalePreview>('/pos/sales/preview', save.unknown ? null : body);
  // Not for a moment after a change either: the total would be that of the cart before it.
  const current = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const p = preview.data;
  const payments = p ? tillPayments(p.totals.totalValue, method, draft.split) : null;
  const cash = p && payments?.payments ? cashTaken(p.totals.totalValue, payments.payments, cashNames, draft.received) : null;

  // Serial-numbered lines (the preview says which) are sold with their serials.
  const needsSerials = (productId: string) => Boolean(p?.lines.find((l) => l.productId === productId)?.needsSerials);
  const serialIssue = p ? (draft.cart.map((l) => (needsSerials(l.productId) ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean) ?? null) : null;

  const request: SaleRequest | null =
    body && payments?.payments
      ? {
          ...body,
          ...(walkIn ? walkInFields(draft.walkInName, draft.walkInPhone) : {}),
          // The serials go with the sale (not the preview, which would be asked again at every scan).
          lines: body.lines.map((l, i) => (needsSerials(l.productId) ? { ...l, serialNumbers: draft.cart[i]?.serials ?? [] } : l)),
          payments: withReferences(payments.payments, draft.references ?? {}, cashNames),
          ...(cash && cash.amountReceived !== null ? { amountReceived: cash.amountReceived } : {}),
        }
      : null;
  const sale: HeldSale | null =
    request && p
      ? {
          request,
          form: draft,
          summary: {
            total: Number(p.totals.totalValue),
            currency: p.currency,
            customer: walkIn ? draft.walkInName?.trim() || CASH_CUSTOMER_NAME : (draft.customer?.customerName ?? p.customer.customerName),
            lines: draft.cart.map((l) => ({ label: l.label, quantity: l.quantity })),
            change: cash?.change ?? null,
          },
        }
      : null;

  const problem = !online
    ? TILL_WORDS.offline
    : lines.problem
      ? lines.problem
      : tillsQuery.isLoading
        ? TILL_WORDS.loading
        : preview.isError
          ? tillRefusal(preview.error, TILL_WORDS.noTotal)
          : !current
            ? TILL_WORDS.workingOut
            : p?.shiftRequired
              ? TILL_WORDS.shiftFirst(till?.name)
              : (serialIssue ??
                walkInIssue ??
                (p?.shortfalls.length
                  ? TILL_WORDS.tooLittle(p.shortfalls.map((s) => ({ code: s.productCode, left: Number(s.available) })))
                  : (payments?.problem ?? cash?.problem ?? null)));
  /** Something to put right, and not only to wait for: it is said aloud. */
  const isWrong = preview.isError || (current && Boolean(p?.shortfalls.length || serialIssue || p?.shiftRequired));

  /**
   * The server holds the sale. The sold cart is emptied and the next key taken together, with no
   * wait in between, so that there is never a moment where it can be charged a second time.
   */
  function finish(saved: Saved<CompletedSale>, screenOpen: () => boolean): void {
    const change = sentSale.current?.summary.change ?? null;
    void drafts.clear().catch(() => undefined);
    setDraft((d) => freshSale(d.shopId, d.tillId, d.method));
    setPickCustomer(false);
    save.again();
    refresh();
    const changeText = change !== null ? String(change) : '';
    if (screenOpen()) router.push({ pathname: '/pos/receipt', params: { invoiceId: saved.via === 'send' ? saved.result.invoice.id : saved.id, change: changeText } } as never);
    // Gone to another screen meanwhile: the change to give back is still said.
    else showToast(TILL_WORDS.saved(change ? formatMoney(change, sentSale.current?.summary.currency) : null), 'success', 6000);
  }

  /** A sale an earlier version sent turns out to be saved: the cart is that sale, so it is done with. */
  function earlierFound(invoiceId: string): void {
    void drafts.clear().catch(() => undefined);
    setDraft((d) => freshSale(d.shopId, d.tillId, d.method));
    refresh();
    router.push({ pathname: '/pos/receipt', params: { invoiceId, change: '' } } as never);
  }

  /** A set-aside sale goes back into the cart, under the key it was sent with. Answers why not, or null. */
  async function putBack(held: HeldSale, key: string | undefined): Promise<string | null> {
    if (!drafts.ready || save.locked || !emptySale(draft)) return TILL_WORDS.cartInUse;
    const next = putBackSale(held.form, key);
    const at = draftKey('pos-sale', user);
    try {
      // Written at once: the set-aside copy is removed next.
      if (at) await saveDraft(workStorage, at, next);
    } catch {
      return TILL_WORDS.notPutBack;
    }
    setDraft(next);
    save.adoptKey(key);
    save.clearRefusal();
    return null;
  }

  async function charge() {
    if (!sale) return;
    const { currency, change } = sale.summary;
    const how = sale.request.payments.map((x) => TILL_WORDS.askPart(formatMoney(x.amount, currency), methodLabel(x.method)));
    const message = TILL_WORDS.askText(how, change ? formatMoney(change, currency) : null);
    if (!(await confirmAction({ title: TILL_WORDS.askTitle, message, confirmLabel: TILL_WORDS.complete, icon: 'cash-outline' }))) return;
    // The sale that was asked about, whatever the page has read since.
    sentSale.current = sale;
    sentAt.current = Date.now();
    void save.submit(sale);
  }

  /** The unconfirmed sale is kept aside (same key), and the till is free for the next buyer. */
  async function startNewSale() {
    // Held for want of an answer, or still on its way.
    const held = save.unknown ?? (save.phase === 'sending' && sentSale.current ? { body: sentSale.current, firstSentAt: sentAt.current, why: 'no-answer' } : null);
    if (!held) return;
    const record: SaveRecord<HeldSale> = { v: 1, key: save.key, body: held.body, firstSentAt: held.firstSentAt, ...(held.why === 'key-used' ? { keyUsed: true as const } : {}) };
    if (!(await parked.park(record))) {
      showToast(TILL_WORDS.notSetAside, 'error', 5000);
      return;
    }
    // Together, as in `finish`: the cart is emptied as the next key is taken.
    void drafts.clear().catch(() => undefined);
    setDraft((d) => freshSale(d.shopId, d.tillId, d.method));
    setPickCustomer(false);
    void save.startNew();
  }

  const addProduct = (product: Parameters<typeof addToCart>[1], quantity?: number) => edit((d) => ({ cart: addToCart(d.cart, product, quantity) }));
  const unknownCode = useUnknownCode({ shopId: draft.shopId, where: 'till', onResolved: (product) => addProduct(product) });

  async function onScanned(code: string) {
    try {
      const result = await scanForDocument(code, draft.shopId || undefined);
      if (result.kind === 'repeat') return;
      if (result.kind === 'unknown') {
        // Its window opens over the cart. The code may still lie before the camera, so scanning is not taken up again by itself.
        closeScanner();
        return unknownCode.offer(result.barcode, result.policy);
      }
      if (result.kind === 'refused') return setScanNote({ text: result.message, tone: 'error' });
      addProduct(result.product, result.quantity);
      setScanNote({ text: result.message, tone: 'success' });
    } catch (error) {
      setScanNote({ text: tillRefusal(error, TILL_WORDS.scanFailed), tone: 'error' });
    }
  }

  function closeScanner() {
    setScanning(false);
    setScanNote(null);
  }

  // An older server cannot list them.
  const openSales = now.serverCan('till-sales')
    ? () => router.push({ pathname: '/pos/sales', params: { shopId: draft.shopId, ...(till && tills.length > 1 ? { tillId: till.id } : {}) } } as unknown as Href)
    : undefined;

  const unconfirmed = parked.forms.length ? (
    <View>
      <Subtitle>{TILL_WORDS.unconfirmed}</Subtitle>
      {parked.forms.map((form) => (
        <ParkedSaleCard key={form} form={form} onGone={() => void parked.reload()} onPutBack={putBack} />
      ))}
    </View>
  ) : null;

  if (!now.can('shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message={TILL_WORDS.notForRole} />
      </Screen>
    );
  }
  // A sale still waiting for its answer keeps the till open: that is the way to settle it.
  if (readOnly && !save.unknown && !parked.forms.length) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message={READ_ONLY_MESSAGE} actionLabel={TILL_WORDS.sales} onAction={openSales} />
      </Screen>
    );
  }
  if (guestHouse) {
    return (
      <Screen>
        <EmptyState icon="restaurant-outline" message={TILL_WORDS.guestHouse} />
      </Screen>
    );
  }
  // A held sale is shown even when the till cannot load: its way out must not need the till.
  if (tillsQuery.isError && !tillsQuery.data && !save.unknown) {
    return (
      <Screen>
        <ScrollView>
          {unconfirmed}
          <EmptyState icon="storefront-outline" message={tillRefusal(tillsQuery.error, TILL_WORDS.notOpened)} />
          <Button label={TILL_WORDS.tryAgain} variant="secondary" onPress={() => void tillsQuery.refetch()} />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen
      // Both windows can take the keyboard with them.
      resetKey={`${scanning}:${unknownCode.isOpen}`}
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="sale"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => edit({ unconfirmed: false, key: undefined })}
          />
        ) : save.unknown ? (
          <TillUnknownPanel save={save} onNewSale={() => void startNewSale()} />
        ) : (
          <>
            <RefusalText refusal={save.refusal} />
            {problem ? (isWrong ? <Text style={styles.problem} accessibilityLiveRegion="polite">{problem}</Text> : <Muted>{problem}</Muted>) : null}
            {preview.isError ? <Button label={TILL_WORDS.tryAgain} variant="ghost" size="sm" onPress={() => void preview.refetch()} /> : null}
            <Button
              label={TILL_WORDS.charge(p && current ? formatMoney(Number(p.totals.totalValue), p.currency) : null)}
              onPress={() => void charge()}
              loading={save.busy}
              disabled={!!problem || !sale || save.locked || !drafts.ready}
            />
            {slow && save.busy ? <Button label={TILL_WORDS.newSale} variant="ghost" size="sm" onPress={() => void startNewSale()} /> : null}
          </>
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {unconfirmed}
        {save.unknown ? (
          <Card style={styles.warning}>
            <HeldSaleSummary sale={save.unknown.body} />
          </Card>
        ) : (
          <>
            {shops.length > 1 ? (
              <ShopChips shops={shops} value={draft.shopId} onChange={(picked) => edit({ shopId: picked, tillId: '', customer: null })} disabled={!editable || draft.cart.length > 0} />
            ) : null}
            {tills.length > 1 ? <ChoiceChips options={tills.map((t) => ({ value: t.id, label: t.name }))} value={till?.id ?? ''} onChange={(tillId) => edit({ tillId })} disabled={!editable} /> : null}
            <Card>
              <Text style={styles.strong}>{till ? till.name : TILL_WORDS.counter}</Text>
              <Muted>
                {shift
                  ? TILL_WORDS.shiftOpen(formatMoney(Number(shift.openingCash)), shift.salesCount)
                  : till?.requiresShift
                    ? TILL_WORDS.shiftNeeded
                    : TILL_WORDS.noShiftNeeded}
              </Muted>
              <Buttons>
                <Button label={shift ? TILL_WORDS.shift : TILL_WORDS.openShift} variant="ghost" size="sm" fullWidth={false} onPress={() => router.push({ pathname: '/pos/shift', params: { shopId: draft.shopId, tillId: till?.id ?? '' } } as never)} />
                {openSales ? <Button label={TILL_WORDS.sales} variant="ghost" size="sm" fullWidth={false} onPress={openSales} /> : null}
                {now.sees('store-closing') ? <Button label={TILL_WORDS.closeDay} variant="ghost" size="sm" fullWidth={false} onPress={() => router.push({ pathname: '/store-closing', params: { shopId: draft.shopId } } as unknown as Href)} /> : null}
              </Buttons>
            </Card>

            <ProductPicker shopId={draft.shopId || undefined} onPick={(product) => editable && addProduct(product)} />
            {editable ? <Button label={TILL_WORDS.scan} icon="barcode-outline" variant="secondary" onPress={() => setScanning(true)} /> : null}

            <Subtitle>{TILL_WORDS.cart(draft.cart.length)}</Subtitle>
            {draft.cart.map((line) => (
              <Card key={line.productId}>
                <LineHeader title={line.label} onRemove={editable ? () => edit((d) => ({ cart: d.cart.filter((l) => l.productId !== line.productId) })) : undefined} />
                <View style={styles.row}>
                  <View style={[styles.field, basis]}>
                    <Input label={TILL_WORDS.quantity(line.uom)} accessibilityLabel={TILL_WORDS.quantityOf(line.label, line.uom)} keyboardType="decimal-pad" value={line.quantity} editable={editable} onChangeText={(quantity) => edit((d) => ({ cart: d.cart.map((l) => (l.productId === line.productId ? { ...l, quantity } : l)) }))} />
                  </View>
                  <View style={[styles.field, basis]}>
                    <Input label={TILL_WORDS.discount} accessibilityLabel={TILL_WORDS.discountOf(line.label)} keyboardType="decimal-pad" value={line.discount} placeholder="0" editable={editable} onChangeText={(discount) => edit((d) => ({ cart: d.cart.map((l) => (l.productId === line.productId ? { ...l, discount } : l)) }))} />
                  </View>
                </View>
                {needsSerials(line.productId) ? (
                  <SerialLineButton
                    label={line.label}
                    quantity={line.quantity}
                    mode="out"
                    productId={line.productId}
                    shopId={draft.shopId || undefined}
                    value={line.serials ?? []}
                    disabled={!editable}
                    onChange={(serials) => edit((d) => ({ cart: d.cart.map((l) => (l.productId === line.productId ? { ...l, serials } : l)) }))}
                  />
                ) : null}
              </Card>
            ))}

            <Subtitle>{TILL_WORDS.customer}</Subtitle>
            {draft.customer ? (
              <Card>
                <Text style={styles.strong}>{draft.customer.customerName}</Text>
                {editable ? <Button label={TILL_WORDS.walkInInstead} variant="ghost" size="sm" onPress={() => edit({ customer: null, walkIn: true })} /> : null}
              </Card>
            ) : pickCustomer && editable ? (
              <CustomerPicker
                shopId={draft.shopId || undefined}
                onPick={(c) => {
                  edit({ customer: { id: c.id, customerName: c.customerName }, walkIn: false });
                  setPickCustomer(false);
                }}
              />
            ) : walkIn ? (
              <Card>
                <Text style={styles.strong}>{TILL_WORDS.walkIn}</Text>
                <Input
                  label={TILL_WORDS.buyerName}
                  placeholder={CASH_CUSTOMER_NAME}
                  value={draft.walkInName ?? ''}
                  editable={editable}
                  maxLength={120}
                  autoCapitalize="words"
                  autoComplete="off"
                  onChangeText={(walkInName) => edit({ walkInName })}
                />
                <Input
                  label={TILL_WORDS.buyerPhone}
                  keyboardType="phone-pad"
                  value={draft.walkInPhone ?? ''}
                  editable={editable}
                  maxLength={20}
                  autoComplete="off"
                  onChangeText={(walkInPhone) => edit({ walkInPhone })}
                />
                {editable ? <Button label={TILL_WORDS.chooseCustomer} variant="ghost" size="sm" onPress={() => setPickCustomer(true)} /> : null}
              </Card>
            ) : (
              <Card>
                <Muted>{p ? p.customer.customerName : (till?.defaultCustomer?.customerName ?? TILL_WORDS.walkIn)}</Muted>
                {editable ? <Button label={TILL_WORDS.chooseCustomer} variant="ghost" size="sm" onPress={() => setPickCustomer(true)} /> : null}
                {editable ? <Button label={TILL_WORDS.toWalkIn} variant="ghost" size="sm" onPress={() => edit({ walkIn: true })} /> : null}
              </Card>
            )}

            {p && body ? (
              <>
                <Subtitle>{TILL_WORDS.total}</Subtitle>
                <ServerTotalsCard lines={p.lines} totals={p.totals} pricesIncludeTax={p.pricesIncludeTax} placeOfSupply={p.placeOfSupply} currency={p.currency} stale={!current} />

                <Subtitle>{TILL_WORDS.payment}</Subtitle>
                <ChoiceChips options={methods.map((m) => ({ value: m, label: methodLabel(m) }))} value={method} onChange={(m) => edit({ method: m })} disabled={!editable} />
                {draft.split ? (
                  <Card>
                    <Muted>{TILL_WORDS.secondWay}</Muted>
                    <ChoiceChips
                      options={methods.filter((m) => m !== method).map((m) => ({ value: m, label: methodLabel(m) }))}
                      value={draft.split.method}
                      onChange={(m) => edit((d) => ({ split: d.split ? { ...d.split, method: m } : null }))}
                      disabled={!editable}
                    />
                    <Input label={TILL_WORDS.paidBy(methodLabel(draft.split.method))} keyboardType="decimal-pad" value={draft.split.amount} editable={editable} onChangeText={(amount) => edit((d) => ({ split: d.split ? { ...d.split, amount } : null }))} />
                    {payments?.payments ? <Muted>{TILL_WORDS.rest(methodLabel(method), formatMoney(payments.payments[0].amount, p.currency))}</Muted> : null}
                    {editable ? <Button label={TILL_WORDS.dontSplit} variant="ghost" size="sm" onPress={() => edit({ split: null })} /> : null}
                  </Card>
                ) : methods.length > 1 && editable ? (
                  <Button label={TILL_WORDS.split} variant="ghost" size="sm" onPress={() => edit({ split: { method: methods.find((m) => m !== method) ?? methods[0], amount: '' } })} />
                ) : null}
                {cash && cash.cashPart > 0 ? (
                  <>
                    <Input label={TILL_WORDS.cashReceived} keyboardType="decimal-pad" value={draft.received} editable={editable} placeholder={cash.cashPart.toFixed(2)} onChangeText={(received) => edit({ received })} />
                    {cash.change !== null ? <Text style={styles.change}>{TILL_WORDS.change(formatMoney(cash.change, p.currency))}</Text> : null}
                  </>
                ) : null}
                {(payments?.payments ?? [])
                  .filter((x) => !cashNames.has(x.method))
                  .map((x) => (
                    <Input
                      key={x.method}
                      label={TILL_WORDS.reference(methodLabel(x.method))}
                      placeholder={TILL_WORDS.referenceHint}
                      value={draft.references?.[x.method] ?? ''}
                      editable={editable}
                      maxLength={100}
                      autoCapitalize="characters"
                      onChangeText={(reference) => edit((d) => ({ references: { ...d.references, [x.method]: reference } }))}
                    />
                  ))}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
      <BarcodeScanner visible={scanning} onClose={closeScanner} onScanned={onScanned} continuous title={TILL_WORDS.scanTitle} statusMessage={scanNote?.text ?? null} statusTone={scanNote?.tone ?? 'info'} />
      {unknownCode.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  problem: { fontSize: typography.size.sm, lineHeight: 18, color: colors.danger },
  change: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1 },
});
