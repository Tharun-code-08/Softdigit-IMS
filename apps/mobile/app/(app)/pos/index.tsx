import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { CustomerPicker } from '@/components/CustomerPicker';
import { LineHeader } from '@/components/LineHeader';
import { SerialLineButton } from '@/components/SerialLineButton';
import { serialProblem } from '@/lib/serials';
import { ProductPicker } from '@/components/ProductPicker';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCompleteSale, useShifts, useTills, type SaleBody, type SalePreview } from '@/hooks/use-pos';
import { useShops } from '@/hooks/use-shops';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { sellsToWalkIn, walkInProblem } from '@/lib/pos/walk-in';
import { addToCart, changeDue, methodLabel, tillLines, tillMethods, tillPayments, tillRefusal, type CartLine } from '@/lib/pos/till';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Draft = {
  shopId: string;
  tillId: string;
  customer: { id: string; customerName: string } | null;
  /** Sell to the walk-in customer even though the till has another default customer. */
  walkIn: boolean;
  /** A walk-in buyer's name (asked for) and mobile number (optional), printed on the bill. */
  walkInName: string;
  walkInPhone: string;
  cart: CartLine[];
  method: string;
  split: { method: string; amount: string } | null;
  received: string;
  /** One key per sale, kept until the server answers. */
  key: string;
  /** A sale got no answer: it may be done. The cart is held until charging again is answered. */
  unconfirmed: boolean;
};

const freshSale = (shopId: string, tillId = '', method = ''): Draft => ({ shopId, tillId, customer: null, walkIn: false, walkInName: '', walkInPhone: '', cart: [], method, split: null, received: '', key: newDocumentKey('pos'), unconfirmed: false });

/**
 * Inventory › Sales › Point of sale (mobile 3.1, S1): scan or search products, the server's total, payment by the
 * till's methods (split allowed) with change, and the sale saved once. Online only.
 */
export default function TillScreen() {
  const user = useAuthStore((s) => s.user);
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshSale(defaultShopId(user)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const [scanning, setScanning] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const complete = useCompleteSale();

  const drafts = useFormDraft<Draft>({
    key: draftKey('pos-sale', user?.id),
    value: draft,
    isEmpty: (d) => d.cart.length === 0 && !d.customer && !d.walkInName?.trim() && !d.walkInPhone?.trim(),
    restore: (d) => setDraft(d),
  });

  // The shop: the person's own, else the first active one.
  useEffect(() => {
    if (!draft.shopId && shops.length) set({ shopId: shops[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops.length]);

  const tillsQuery = useTills(draft.shopId);
  const tills = tillsQuery.data ?? [];
  const till = tills.find((t) => t.id === draft.tillId) ?? tills[0] ?? null;
  const shiftsQuery = useShifts(draft.shopId, 'OPEN');
  const shift = (shiftsQuery.data ?? []).find((s) => (s.posProfileId ?? null) === (till?.id ?? null)) ?? null;
  const methods = tillMethods(till?.paymentMethods);
  const method = methods.includes(draft.method) ? draft.method : methods[0];

  const lines = tillLines(draft.cart);
  // A walk-in sale (no customer, and no other till default or "Sell to walk-in" asked for) names its buyer.
  const walkIn = sellsToWalkIn(draft, till);
  const body: SaleBody | null =
    draft.shopId && lines.lines
      ? { shopId: draft.shopId, ...(till ? { posProfileId: till.id } : {}), ...(draft.customer ? { customerId: draft.customer.id } : walkIn ? { walkIn: true } : {}), lines: lines.lines }
      : null;
  const walkInIssue = walkIn ? walkInProblem(draft.walkInName, draft.walkInPhone) : null;
  const preview = useDocumentPreview<SalePreview>('/pos/sales/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const p = preview.data;
  const payments = p ? tillPayments(p.totals.totalValue, method, draft.split) : null;
  const cashPart = payments?.payments?.find((x) => x.method === 'CASH')?.amount ?? 0;
  const change = cashPart > 0 ? changeDue(cashPart, draft.received) : null;
  const editable = !draft.unconfirmed && !complete.isPending;

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t sell at the till in this workspace." />
      </Screen>
    );
  }
  if (tillsQuery.isError) {
    return (
      <Screen>
        <EmptyState icon="storefront-outline" message={tillRefusal(tillsQuery.error, 'Could not open the till.')} />
      </Screen>
    );
  }

  async function onScanned(code: string) {
    try {
      const result = await lookupBarcode(code, draft.shopId || undefined);
      if (result.duplicate) return;
      if (!result.found) {
        showToast('No product has that barcode', 'error');
        return;
      }
      setDraft((d) => ({ ...d, cart: addToCart(d.cart, result.product) }));
      showToast(`${result.product.productCode} added`);
    } catch (error) {
      setScanning(false);
      Alert.alert('Not found', tillRefusal(error, 'Could not look up the barcode.'));
    }
  }

  async function charge() {
    if (!body || !payments?.payments || !p) return;
    if (!online) {
      Alert.alert('You’re offline', 'The till sells only while connected, so stock and payments are recorded at once. The cart is kept on this phone.');
      return;
    }
    try {
      // The serials go with the sale (not the preview, which would be asked again at every scan).
      const withSerials = {
        ...body,
        ...(walkIn ? { walkInName: (draft.walkInName ?? '').trim(), ...((draft.walkInPhone ?? '').trim() ? { walkInPhone: (draft.walkInPhone ?? '').trim() } : {}) } : {}),
        lines: body.lines.map((l, i) => (needsSerials(l.productId) ? { ...l, serialNumbers: draft.cart[i]?.serials ?? [] } : l)),
      };
      const sale = await complete.mutateAsync({ key: draft.key, body: withSerials, payments: payments.payments });
      await drafts.clear();
      setDraft(freshSale(draft.shopId, till?.id ?? '', method));
      router.push({
        pathname: '/pos/receipt',
        params: { invoiceId: sale.invoice.id, number: sale.invoice.invoiceNumber, total: String(sale.invoice.totalValue), change: change !== null ? String(change) : '' },
      } as never);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Sale not completed', tillRefusal(error, 'The server refused the sale.'));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the sale went through. Tap Charge again to check: it won’t be charged twice.');
      }
    }
  }

  function confirmCharge() {
    if (!p || !payments?.payments) return;
    if (draft.unconfirmed) return void charge();
    const how = payments.payments.map((x) => `${formatMoney(x.amount, p.currency)} by ${methodLabel(x.method)}`).join(' and ');
    Alert.alert('Complete the sale?', `${how}${change ? `. Change: ${formatMoney(change, p.currency)}` : ''}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Complete', onPress: () => void charge() },
    ]);
  }

  // Mobile 3.4: serial-numbered lines (the preview says which) are sold with their serials.
  const needsSerials = (productId: string) => Boolean(p?.lines.find((l) => l.productId === productId)?.needsSerials);
  const serialIssue = p ? draft.cart.map((l) => (needsSerials(l.productId) ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean) ?? null : null;
  const problem = !online
    ? 'You’re offline. The till sells only while connected.'
    : lines.problem
      ? lines.problem
      : preview.isError
        ? tillRefusal(preview.error, 'Could not work out the total.')
        : !current
          ? 'Working out the total…'
          : p?.shiftRequired
            ? `Open a shift on ${till?.name ?? 'this till'} before selling.`
            : serialIssue
              ? serialIssue
              : walkInIssue
                ? walkInIssue
              : p?.shortfalls.length
                ? `Not enough stock: ${p.shortfalls.map((s) => `${s.productCode} (${Number(s.available)} left)`).join(', ')}.`
                : payments?.problem
                  ? payments.problem
                  : null;

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.strong}>Sale not confirmed</Text>
              <Muted>The last charge got no answer, so the sale may be done. Charge again to check: the server returns the sale instead of charging twice.</Muted>
            </Card>
          ) : null}

          {shops.length > 1 ? <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId, tillId: '' })} disabled={isShopOnlyUser(user) || !editable || draft.cart.length > 0} /> : null}
          {tills.length > 1 ? (
            <ChoiceChips options={tills.map((t) => ({ value: t.id, label: t.name }))} value={till?.id ?? ''} onChange={(tillId) => set({ tillId })} disabled={!editable} />
          ) : null}
          <Card>
            <Text style={styles.strong}>{till ? till.name : 'Shop counter'}</Text>
            <Muted>
              {shift
                ? `Shift open · float ${formatMoney(Number(shift.openingCash))} · ${shift.salesCount} sale${shift.salesCount === 1 ? '' : 's'}`
                : till?.requiresShift
                  ? 'No shift open: open one before selling.'
                  : 'No shift needed on this till.'}
            </Muted>
            <Button label={shift ? 'Shift and closing' : 'Open a shift'} variant="ghost" size="sm" onPress={() => router.push({ pathname: '/pos/shift', params: { shopId: draft.shopId, tillId: till?.id ?? '' } } as never)} />
          </Card>

          <View style={styles.row}>
            <View style={styles.grow}>
              <ProductPicker shopId={draft.shopId || undefined} onPick={(product) => editable && set({ cart: addToCart(draft.cart, product) })} />
            </View>
          </View>
          {editable ? <Button label="Scan barcode" icon="barcode-outline" variant="secondary" onPress={() => setScanning(true)} /> : null}

          <Subtitle>{`Cart (${draft.cart.length})`}</Subtitle>
          {draft.cart.map((line) => (
            <Card key={line.productId}>
              <LineHeader title={line.label} onRemove={editable ? () => set({ cart: draft.cart.filter((l) => l.productId !== line.productId) }) : undefined} />
              <View style={styles.row}>
                <View style={styles.grow}>
                  <Input label={`Quantity (${line.uom})`} keyboardType="decimal-pad" value={line.quantity} editable={editable} onChangeText={(quantity) => set({ cart: draft.cart.map((l) => (l === line ? { ...l, quantity } : l)) })} />
                </View>
                <View style={styles.grow}>
                  <Input label="Discount" keyboardType="decimal-pad" value={line.discount} placeholder="0" editable={editable} onChangeText={(discount) => set({ cart: draft.cart.map((l) => (l === line ? { ...l, discount } : l)) })} />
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
                  onChange={(serials) => set({ cart: draft.cart.map((l) => (l === line ? { ...l, serials } : l)) })}
                />
              ) : null}
            </Card>
          ))}

          <Subtitle>Customer</Subtitle>
          {draft.customer ? (
            <Card>
              <Text style={styles.strong}>{draft.customer.customerName}</Text>
              {editable ? <Button label="Sell to walk-in instead" variant="ghost" size="sm" onPress={() => set({ customer: null, walkIn: true })} /> : null}
            </Card>
          ) : pickCustomer && editable ? (
            <CustomerPicker
              onPick={(c) => {
                set({ customer: { id: c.id, customerName: c.customerName }, walkIn: false });
                setPickCustomer(false);
              }}
            />
          ) : walkIn ? (
            <Card>
              <Text style={styles.strong}>Walk-in customer</Text>
              <Input
                label="Customer’s name"
                value={draft.walkInName ?? ''}
                editable={editable}
                maxLength={120}
                autoCapitalize="words"
                autoComplete="off"
                onChangeText={(walkInName) => set({ walkInName })}
              />
              <Input
                label="Mobile number (optional)"
                keyboardType="phone-pad"
                value={draft.walkInPhone ?? ''}
                editable={editable}
                maxLength={20}
                autoComplete="off"
                onChangeText={(walkInPhone) => set({ walkInPhone })}
              />
              {editable ? <Button label="Choose a customer" variant="ghost" size="sm" onPress={() => setPickCustomer(true)} /> : null}
            </Card>
          ) : (
            <Card>
              <Muted>{p ? p.customer.customerName : (till?.defaultCustomer?.customerName ?? 'Walk-in customer')}</Muted>
              {editable ? <Button label="Choose a customer" variant="ghost" size="sm" onPress={() => setPickCustomer(true)} /> : null}
              {editable ? <Button label="Sell to walk-in" variant="ghost" size="sm" onPress={() => set({ walkIn: true })} /> : null}
            </Card>
          )}

          {p && body ? (
            <>
              <Subtitle>Total</Subtitle>
              <ServerTotalsCard lines={p.lines} totals={p.totals} pricesIncludeTax={p.pricesIncludeTax} placeOfSupply={p.placeOfSupply} currency={p.currency} stale={!current} />

              <Subtitle>Payment</Subtitle>
              <ChoiceChips options={methods.map((m) => ({ value: m, label: methodLabel(m) }))} value={method} onChange={(m) => set({ method: m })} disabled={!editable} />
              {draft.split ? (
                <Card>
                  <Muted>Second way to pay</Muted>
                  <ChoiceChips
                    options={methods.filter((m) => m !== method).map((m) => ({ value: m, label: methodLabel(m) }))}
                    value={draft.split.method}
                    onChange={(m) => set({ split: { ...draft.split!, method: m } })}
                    disabled={!editable}
                  />
                  <Input label={`Paid by ${methodLabel(draft.split.method)}`} keyboardType="decimal-pad" value={draft.split.amount} editable={editable} onChangeText={(amount) => set({ split: { ...draft.split!, amount } })} />
                  {payments?.payments ? <Muted>{`${methodLabel(method)}: ${formatMoney(payments.payments[0].amount, p.currency)}`}</Muted> : null}
                  {editable ? <Button label="Pay one way" variant="ghost" size="sm" onPress={() => set({ split: null })} /> : null}
                </Card>
              ) : methods.length > 1 && editable ? (
                <Button label="Split the payment" variant="ghost" size="sm" onPress={() => set({ split: { method: methods.find((m) => m !== method) ?? methods[0], amount: '' } })} />
              ) : null}
              {cashPart > 0 ? (
                <>
                  <Input label="Cash received" keyboardType="decimal-pad" value={draft.received} editable={editable} placeholder={cashPart.toFixed(2)} onChangeText={(received) => set({ received })} />
                  {change !== null ? <Text style={styles.change}>{`Change to give: ${formatMoney(change, p.currency)}`}</Text> : null}
                </>
              ) : null}
            </>
          ) : null}

          <View style={styles.save}>
            {problem ? <Muted style={preview.isError || p?.shortfalls.length || serialIssue || p?.shiftRequired ? styles.problem : undefined}>{problem}</Muted> : null}
            <Button
              label={draft.unconfirmed ? 'Charge again' : p && current ? `Charge ${formatMoney(Number(p.totals.totalValue), p.currency)}` : 'Charge'}
              onPress={confirmCharge}
              loading={complete.isPending}
              disabled={!!problem || complete.isPending}
            />
          </View>
        </ScrollView>
      </KeyboardAvoider>
      <BarcodeScanner visible={scanning} onClose={() => setScanning(false)} onScanned={onScanned} continuous title="Scan products" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  problem: { color: colors.danger },
  change: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  grow: { flex: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
