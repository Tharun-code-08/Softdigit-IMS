import { StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueries } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FormSection } from '@/components/FormSection';
import { PickedParty } from '@/components/forms/PickedParty';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { ListBar, ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ChoiceChips } from '@/components/ShopChips';
import { Button, Card, EmptyState, Muted, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postCustomerReturnDraft, useRefreshCustomerReturns, useReturnableBill, useSoldBills, type CustomerReturn } from '@/hooks/use-customer-returns';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useInvoice } from '@/hooks/use-invoices';
import { useListAddress } from '@/hooks/use-list-address';
import { fetchProduct, productKeys } from '@/hooks/use-products';
import { useSerialsOn } from '@/hooks/use-serials';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  billReturnProblems, creditRows, emptyBillReturn, emptyEntry, isEmptyBillReturn, mayReturnWithoutBill, RETURN_CONDITIONS, returnItems,
  type BillReturnForm, type CustomerReturnBody, type ReturnableBill, type ReturnableLine, type ReturnEntry, type ReturnPreview,
} from '@/lib/bill-return';
import type { FieldErrors } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { parseQuantity } from '@/lib/quantity';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** A customer return starts from the bill the goods were sold on. */
export default function NewCustomerReturnScreen() {
  const { invoiceId = '' } = useLocalSearchParams<{ invoiceId?: string }>();
  return <PermissionGate permission="shop:write">{invoiceId ? <BillReturn key={invoiceId} invoiceId={invoiceId} /> : <ChooseBill />}</PermissionGate>;
}

function ChooseBill() {
  const user = useAuthStore((s) => s.user);
  const findsPhones = useServerCan('document-search');
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useSoldBills({ shopId: shop.shopId, search: asked.search });

  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="the bills"
        part={JSON.stringify(asked)}
        search={{ value: asked.search, placeholder: findsPhones ? 'Search by bill, customer or mobile' : 'Search by bill or customer', onSearch: (search) => change({ search }) }}
        shown={`Which bill ${shop.shown ? `of ${shop.shown} ` : ''}were the goods sold on?`}
        empty={{ icon: 'receipt-outline', title: 'No bills yet', message: 'Goods come back on the bill they were sold on.' }}
        isFiltered={isFiltered}
        onShowAll={showAll}
        bar={
          mayReturnWithoutBill(user) ? (
            <ListBar words="No bill for it?">
              <Button label="Return without a bill" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push('/returns/without-bill' as Href)} />
            </ListBar>
          ) : undefined
        }
        renderItem={({ id, number, buyer, date, total, currency, shopId }) => (
          <OpenCard title={`${number} · ${buyer}`} about={[formatDate(date), formatMoney(total, currency), shop.nameOf(shopId)].filter(Boolean).join(' · ')} hint="Takes goods back on this bill" onPress={() => router.replace(`/returns/new?invoiceId=${id}` as Href)} />
        )}
      />
    </Screen>
  );
}

function BillReturn({ invoiceId }: { invoiceId: string }) {
  const isOnline = useIsOnline();
  const query = useReturnableBill(invoiceId);
  const bill = query.data;
  const currency = useInvoice(invoiceId).data?.currency;
  const refreshReturns = useRefreshCustomerReturns();
  const serials = useSerialisedOn(bill);

  const form = useCreateForm<BillReturnForm, CustomerReturnBody, CustomerReturn>({
    form: `customer-return:${invoiceId}`,
    start: emptyBillReturn,
    isEmpty: isEmptyBillReturn,
    send: postCustomerReturnDraft,
    route: (id) => `/returns/${id}` as Href,
    what: 'return',
    saved: (one) => `${one?.returnNumber ? `Return ${one.returnNumber}` : 'Return'} saved as a draft. Post it to give the credit.`,
    onSaved: refreshReturns,
    groups: ['entries'],
  });
  const { entries, reason } = form.values;

  const items = bill && !bill.refusal && serials.isKnown ? returnItems(bill.lines, entries, serials.products) : null;
  const body = bill && items ? { shopId: bill.shopId, customerId: bill.customerId, invoiceId, returnDate: companyToday(), reason: reason.trim() || undefined, items } : null;
  const preview = useDocumentPreview<ReturnPreview>('/returns/customer/preview', body);
  const isCurrent = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const refusal = body === null || !preview.isOfNow ? null : preview.isError ? getApiErrorMessage(preview.error) : isCurrent ? (preview.data?.refusal ?? null) : null;

  if (!bill && !form.save.unknown) return <Screen>{query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the bill.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
  // A held save is still settled on a bill that has since run out: its own draft counts as returned.
  if (bill?.refusal && !form.save.unknown) return <Screen><EmptyState icon="return-down-back-outline" title={bill.invoiceNumber} message={bill.refusal} /></Screen>;

  const change = (line: ReturnableLine, more: Partial<ReturnEntry>) =>
    form.set(({ entries: now }) => {
      const key = String(line.billLineNo);
      return { entries: { ...now, [key]: { ...(now[key] ?? emptyEntry()), ...more } } };
    });

  function save() {
    const wrong = bill ? billReturnProblems(bill.lines, entries, serials.products) : {};
    // What is missing is marked in the form, all of it at once.
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    if (body && isCurrent) void form.submit(body);
  }

  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. What you typed is kept on this phone until you’re connected.';
    if (serials.hasFailed) return 'Could not check which items have serial numbers.';
    if (!serials.isKnown) return 'Checking which items have serial numbers…';
    // The button shows what is missing.
    if (!body) return null;
    return refusal ?? (isCurrent ? null : 'Working out the credit…');
  }

  const money = (value: number) => formatMoney(value, currency);
  const marks = form.groupErrors('entries');
  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save draft" onSave={save} reason={waitsFor()} wrong={refusal !== null} />}>
      {bill ? <PickedParty name={bill.invoiceNumber} detail={formatDate(bill.invoiceDate)} /> : null}
      {serials.hasFailed ? <Button label="Check the serial numbers again" variant="secondary" size="sm" onPress={serials.askAgain} /> : null}

      <FormSection title="What comes back">
        <MarkedGroup error={form.field('entries').error}>
          {(bill?.lines ?? []).map((line) => (
            <BillLineCard
              key={line.billLineNo}
              line={line}
              entry={entries[String(line.billLineNo)] ?? emptyEntry()}
              about={`billed at ${money(line.netUnitPrice)} ${bill?.pricesIncludeTax ? 'with GST' : 'before GST'}`}
              hasSerials={serials.products.has(line.productId)}
              shopId={bill?.shopId}
              wrong={marks}
              disabled={form.locked}
              onChange={(more) => change(line, more)}
            />
          ))}
        </MarkedGroup>
      </FormSection>

      <TextField label="Why they come back (optional)" {...form.field('reason')} maxLength={300} />

      {bill && body && preview.data && !preview.data.refusal ? <Credit bill={bill} preview={preview.data} isCurrent={isCurrent} money={money} /> : null}
    </FormPage>
  );
}

/** Which of the goods of a bill carry serial numbers. A draft cannot be changed, so they are asked for now. */
function useSerialisedOn(bill: ReturnableBill | undefined) {
  const serialsOn = useSerialsOn();
  const goods = serialsOn && bill ? [...new Set(bill.lines.filter((line) => !line.isService && line.remaining > 0).map(({ productId }) => productId))] : [];
  const facts = useQueries({ queries: goods.map((productId) => ({ queryKey: productKeys.detail(productId), queryFn: () => fetchProduct(productId), staleTime: 5 * 60_000 })) });
  return {
    products: new Set(facts.flatMap(({ data }) => (data?.isSerialised ? [data.id] : []))),
    isKnown: facts.every(({ data }) => data !== undefined),
    hasFailed: facts.some(({ data, isError }) => isError && data === undefined),
    askAgain: () => facts.forEach(({ isError, refetch }) => void (isError && refetch())),
  };
}

/** One line of the bill: how many of it come back, for how much, and in what state. */
function BillLineCard({ line, entry, about, hasSerials, shopId, wrong, disabled, onChange }: {
  line: ReturnableLine;
  entry: ReturnEntry;
  /** What it was billed at. */
  about: string;
  hasSerials: boolean;
  shopId: string | undefined;
  /** Of all lines: { '2.quantity': '…' }. */
  wrong: FieldErrors;
  disabled: boolean;
  onChange: (more: Partial<ReturnEntry>) => void;
}) {
  const { billLineNo, description, productCode, uom, sold, returned, remaining, netUnitPrice, isService, productId } = line;
  const quantity = parseQuantity(entry.quantity);
  const isComing = quantity > 0;
  return (
    <Card>
      <Text style={styles.name}>{productCode ? `${productCode} — ${description}` : description}</Text>
      <Muted style={styles.about}>{`Sold ${sold} ${uom} · returned ${returned} · ${about}`}</Muted>
      {remaining <= 0 ? <Muted>Nothing left to return on this line.</Muted> : (
        <>
          <TextField label={`Quantity (up to ${remaining})`} value={entry.quantity} onChange={(text) => onChange({ quantity: text })} error={wrong[`${billLineNo}.quantity`]} keyboardType="decimal-pad" disabled={disabled} accessibilityLabel={`Quantity of ${description} coming back, up to ${remaining}`} />
          {isComing ? <TextField label="Price each" value={entry.price} onChange={(text) => onChange({ price: text })} error={wrong[`${billLineNo}.price`]} placeholder={netUnitPrice.toFixed(2)} hint="Leave it empty for what was billed." keyboardType="decimal-pad" disabled={disabled} accessibilityLabel={`Price each for ${description}`} /> : null}
        </>
      )}
      {isComing && hasSerials && !isService ? (
        <MarkedGroup error={wrong[`${billLineNo}.serials`]}>
          <SerialLineButton label={description} quantity={quantity} mode="in" productId={productId} shopId={shopId || undefined} value={entry.serials} disabled={disabled} onChange={(serials) => onChange({ serials })} />
        </MarkedGroup>
      ) : null}
      {isComing && !isService ? <ChoiceChips options={RETURN_CONDITIONS} value={entry.condition} disabled={disabled} onChange={(condition) => onChange({ condition })} /> : null}
    </Card>
  );
}

/** What the server makes of it, before it is saved. */
function Credit({ bill, preview, isCurrent, money }: { bill: ReturnableBill; preview: ReturnPreview; isCurrent: boolean; money: (value: number) => string }) {
  const nameOf = (billLineNo: number | null, productId: string) => (bill.lines.find((line) => line.billLineNo === billLineNo) ?? bill.lines.find((line) => line.productId === productId))?.description ?? 'Item';
  return (
    <Section title="Credit">
      {preview.lines.map(({ billLineNo, productId, quantity, unitPrice, lineValue }, index) => (
        <DetailField key={`${billLineNo ?? productId}-${index}`} label={`${nameOf(billLineNo, productId)} · ${Number(quantity)} × ${money(Number(unitPrice))}`} value={money(Number(lineValue))} />
      ))}
      {creditRows(preview).map(({ label, value }) => <DetailField key={label} label={label} value={money(value)} />)}
      {preview.noGstReversed ? <Words tone="muted">No GST is reversed on this return.</Words> : null}
      {isCurrent ? null : <Words tone="muted">Updating…</Words>}
    </Section>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  about: { marginBottom: spacing.sm },
});
