import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Href } from 'expo-router';
import { CustomerPicker } from '@/components/CustomerPicker';
import { PickedParty } from '@/components/forms/PickedParty';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { LineHeader } from '@/components/LineHeader';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SaveFooter } from '@/components/SaveFooter';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postCustomerReturnDraft, useRefreshCustomerReturns, type CustomerReturn } from '@/hooks/use-customer-returns';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useUndo } from '@/hooks/use-undo';
import { getApiErrorMessage } from '@/lib/api-error';
import { mayReturnWithoutBill, RETURN_CONDITIONS, type CustomerReturnBody, type ReturnPreview } from '@/lib/bill-return';
import { pickedCustomer } from '@/lib/customer-choice';
import type { FieldErrors } from '@/lib/errors';
import { formatCurrency } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { addReturned, backAgain, emptyNoBill, isEmptyNoBill, noBillBody, noBillProblems, RETURNED_LINE_MARKS, withReturning, type NoBillForm, type ReturnedLine } from '@/lib/return-without-bill';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** A field keeps this much room, times the size of the text: with large text they stand below each other. */
const FIELD_WIDTH = 110;

/** Goods coming back with no bill to name: an owner or a manager only. No GST is reversed, and the prices are typed. */
export default function ReturnWithoutBillScreen() {
  const user = useAuthStore((s) => s.user);
  if (!mayReturnWithoutBill(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Only an owner or a manager can take a return without a bill. Choose the bill it was sold on." />
      </Screen>
    );
  }
  return <PermissionGate permission="shop:write"><NoBillReturn /></PermissionGate>;
}

function NoBillReturn() {
  const isOnline = useIsOnline();
  const serialsOn = useSerialsOn();
  const scope = useShopScope();
  const refreshReturns = useRefreshCustomerReturns();

  const form = useCreateForm<NoBillForm, CustomerReturnBody, CustomerReturn>({
    form: 'customer-return-new',
    start: () => emptyNoBill(scope.shopId),
    isEmpty: isEmptyNoBill,
    send: postCustomerReturnDraft,
    route: (id) => `/returns/${id}` as Href,
    what: 'return',
    saved: (one) => `${one?.returnNumber ? `Return ${one.returnNumber}` : 'Return'} saved as a draft. Post it to give the credit.`,
    onSaved: refreshReturns,
    names: { items: 'lines', customerId: 'customer' },
    lines: { lines: RETURNED_LINE_MARKS },
  });
  const { shopId, customer, lines } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked, isGiven: Boolean(customer?.shopId) }, (id) => form.fillOver({ shopId: id }));

  // The server's own total. Serial numbers that are still missing do not change it.
  const body = noBillBody(form.values, companyToday());
  const preview = useDocumentPreview<ReturnPreview>('/returns/customer/preview', body);
  const isCurrent = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const refusal = body === null || !preview.isOfNow ? null : preview.isError ? getApiErrorMessage(preview.error) : isCurrent ? (preview.data?.refusal ?? null) : null;

  const offerUndo = useUndo(!form.locked);
  const change = (productId: string, more: Partial<ReturnedLine>) => form.set((now) => ({ lines: now.lines.map((line) => (line.productId === productId ? { ...line, ...more } : line)) }));
  function remove(line: ReturnedLine, at: number) {
    form.set((now) => ({ lines: now.lines.filter(({ productId }) => productId !== line.productId) }));
    offerUndo('Line removed', () => form.set((now) => ({ lines: backAgain(now.lines, line, at) })));
  }

  function save() {
    const wrong = noBillProblems(form.values);
    // What is missing is marked in the form, all of it at once.
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    if (body && isCurrent) void form.submit(body);
  }

  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. What you typed is kept on this phone until you’re connected.';
    // The button shows what is missing.
    if (!body) return null;
    return refusal ?? (isCurrent ? null : 'Working out the credit…');
  }

  const marks = form.lineErrors('lines');
  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save draft" onSave={save} reason={waitsFor()} wrong={refusal !== null} />}>
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          {/* The goods come back to the shop of the customer. */}
          <ShopChips shops={scope.shops} value={shopId} onChange={form.field('shopId').onChange} disabled={form.locked || Boolean(customer?.shopId)} />
        </MarkedGroup>
      ) : null}

      <MarkedGroup error={form.field('customer').error}>
        <Subtitle>Customer</Subtitle>
        {customer ? (
          <PickedParty name={customer.customerName} detail={[customer.customerCode, customer.shopName].filter(Boolean).join(' · ')} changeLabel="Change customer" onChange={form.locked ? undefined : () => form.set({ customer: null })} />
        ) : form.locked ? null : <CustomerPicker adds={{ shopId }} onPick={(picked) => form.set(withReturning(pickedCustomer(picked)))} />}
      </MarkedGroup>

      <TextField label="Reason for return (optional)" {...form.field('reason')} maxLength={300} />

      <MarkedGroup error={form.field('lines').error}>
        <Subtitle>{`Returned items (${lines.length})`}</Subtitle>
        {lines.map((line, index) => (
          <ReturnedLineCard key={line.productId} line={line} wrong={marks(index)} shopId={shopId || undefined} disabled={form.locked} onChange={(more) => change(line.productId, more)} onRemove={form.locked ? undefined : () => remove(line, index)} />
        ))}
      </MarkedGroup>
      {body && preview.data && !preview.data.refusal ? <Muted style={[styles.total, !isCurrent && styles.old]}>{`Credit: ${formatCurrency(preview.data.totalValue)} (no GST is reversed)`}</Muted> : null}

      {form.locked ? null : (
        <>
          <Subtitle>Add product</Subtitle>
          <ProductPicker shopId={shopId || undefined} onPick={(product) => form.set((now) => ({ lines: addReturned(now.lines, product, serialsOn) }))} />
        </>
      )}
    </FormPage>
  );
}

/** One product that comes back: how many, for how much, and in what state. */
function ReturnedLineCard({ line: { productId, label, uom, quantity, unitPrice, condition, serialised, serials = [] }, wrong, shopId, disabled, onChange, onRemove }: {
  line: ReturnedLine;
  wrong: FieldErrors;
  shopId: string | undefined;
  disabled: boolean;
  onChange: (more: Partial<ReturnedLine>) => void;
  onRemove?: () => void;
}) {
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  return (
    <Card>
      <LineHeader title={label} onRemove={onRemove} />
      <View style={styles.row}>
        <View style={[styles.field, basis]}>
          <TextField label={`Quantity (${uom})`} value={quantity} onChange={(text) => onChange({ quantity: text })} error={wrong.quantity} keyboardType="decimal-pad" disabled={disabled} accessibilityLabel={`Quantity for ${label}`} />
        </View>
        <View style={[styles.field, basis]}>
          <TextField label="Unit price" value={unitPrice} onChange={(text) => onChange({ unitPrice: text })} error={wrong.unitPrice} keyboardType="decimal-pad" disabled={disabled} accessibilityLabel={`Unit price for ${label}`} />
        </View>
      </View>
      {serialised ? (
        <MarkedGroup error={wrong.serialNumbers}>
          <SerialLineButton label={label} quantity={quantity} mode="in" productId={productId} shopId={shopId} value={serials} disabled={disabled} onChange={(next) => onChange({ serials: next })} />
        </MarkedGroup>
      ) : null}
      <ChoiceChips options={RETURN_CONDITIONS} value={condition} disabled={disabled} onChange={(next) => onChange({ condition: next })} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  field: { flexGrow: 1, flexShrink: 1 },
  total: { marginBottom: spacing.md, textAlign: 'right', color: colors.text },
  old: { opacity: 0.6 },
});
