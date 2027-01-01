import { StyleSheet, Text } from 'react-native';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PickedParty } from '@/components/forms/PickedParty';
import { BillHeadFields, BillTermsFields } from '@/components/forms/SupplierBillFields';
import { MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Section } from '@/components/kit/Parts';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { SupplierPicker } from '@/components/SupplierPicker';
import { Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useServerCan } from '@/hooks/use-server-can';
import { postReceiptBill, useRefreshSupplierBills, useSupplierBillTerms, type ReceiptBillPreview, type SupplierBill } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { emptyReceiptBill, owedRows, pickedSupplier, receiptBillBody, receiptBillProblems, termsBody, type ReceiptBillBody, type ReceiptBillForm } from '@/lib/documents/supplier-bill-form';
import { formatDate, formatMoney } from '@/lib/format';
import { GST_RATES } from '@/lib/gst';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

const RATES = [{ value: '', label: 'Auto', description: 'The rate of the product' }, ...GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }))];

/**
 * Bill a posted goods receipt: its lines at the receipt's rates, or at the supplier's own prices and GST where their invoice
 * differs. The server works out GST, TDS and the difference from the receipt, and refuses a bill over the allowance.
 */
export default function BillFromReceiptScreen() {
  const mayBill = useAuthStore((s) => canMakeBills(s.user));
  const { grId } = useLocalSearchParams<{ grId?: string }>();
  if (mayBill && grId) return <ReceiptBill grId={grId} />;
  return <Screen>{mayBill ? <ErrorState message="Open this from a posted goods receipt." /> : <EmptyState icon="lock-closed-outline" message="Your role can’t record supplier bills in this workspace." />}</Screen>;
}

function ReceiptBill({ grId }: { grId: string }) {
  const isOnline = useIsOnline();
  const receipt = useGoodsReceipt(grId);
  const gr = receipt.data;
  const terms = useSupplierBillTerms(useServerCan('edit-drafts')).data ?? [];
  const refreshBills = useRefreshSupplierBills();

  const form = useCreateForm<ReceiptBillForm, ReceiptBillBody, SupplierBill>({
    form: `receipt-bill:${grId}`,
    start: emptyReceiptBill,
    send: (body, key) => postReceiptBill(grId, body, key),
    route: (id) => `/supplier-bills/${id}` as Href,
    what: 'bill',
    saved: (bill) => (bill ? `Bill ${bill.billNumber} saved` : 'Bill saved'),
    onSaved: refreshBills,
    names: { supplierId: 'supplier' },
    groups: ['prices', 'rates'],
  });
  const { supplier, prices, rates, billDate } = form.values;
  const wrong = receiptBillProblems(form.values);
  const isComplete = Object.keys(wrong).length === 0;
  const asked = gr ? receiptBillBody(form.values) : null;
  const preview = useDocumentPreview<ReceiptBillPreview>(`/supplier-bills/from-gr/${grId}/preview`, asked);
  const bill = preview.data;
  const isCurrent = asked !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const isRefused = asked !== null && preview.isError && preview.isOfNow;
  // The name on the receipt fits no supplier: the person chooses one.
  const needsSupplier = !supplier && isRefused && /not found|supplierId/i.test(getApiErrorMessage(preview.error));
  const over = isCurrent ? (bill?.overBilling?.message ?? null) : null;

  async function save() {
    if (!isComplete) return form.mark(wrong);
    if (needsSupplier) return form.mark({ supplier: 'Choose the supplier' });
    if (!asked || !isCurrent || !bill || !gr) return;
    const isSure = await confirmAction({ title: 'Save this bill?', message: `${bill.supplier.supplierName}: ${formatMoney(bill.totals.totalValue, bill.currency)} for ${gr.grNumber}.`, confirmLabel: 'Save bill' });
    if (isSure) await form.submit({ ...asked, ...termsBody(form.values, terms) });
  }

  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. The bill is kept on this phone until you’re connected.';
    if (!isComplete || needsSupplier) return null;
    if (isRefused) return getApiErrorMessage(preview.error);
    if (over) return `${over}. Check the prices, or record it on the website.`;
    return isCurrent ? null : 'Working out the bill…';
  }

  // An unfinished save keeps its way out even when the receipt cannot be loaded.
  const foot = <SaveFooter {...form.foot} label="Save bill" onSave={() => void save()} reason={waitsFor()} wrong={isComplete && !needsSupplier && Boolean(isRefused || over)} />;
  if (!gr) {
    return (
      <Screen footer={form.save.unknown ? foot : null}>
        {receipt.isError ? <ErrorState message="Could not load the goods receipt." onRetry={() => void receipt.refetch()} /> : <DetailSkeleton />}
      </Screen>
    );
  }

  const priceMarks = form.groupErrors('prices');
  const variance = Number(bill?.varianceAmount ?? 0);
  return (
    <FormPage form={form} hidesKeyboard foot={foot}>
      <Card>
        <Text style={styles.name}>{gr.grNumber}</Text>
        <Muted>{`${gr.supplierName} · received ${formatDate(gr.grDate)} · ${formatMoney(gr.totalValue)}`}</Muted>
      </Card>

      {supplier ? (
        <PickedParty name={supplier.supplierName} detail={supplier.supplierCode} changeLabel="Change supplier" onChange={form.locked ? undefined : () => form.set({ supplier: null })} />
      ) : needsSupplier && !form.locked ? (
        <MarkedGroup error={form.field('supplier').error}>
          <Subtitle>Supplier</Subtitle>
          <Muted>No supplier has the name on this receipt: choose the supplier.</Muted>
          <SupplierPicker adds={{ shopId: gr.shopId }} onPick={(picked) => form.set({ supplier: pickedSupplier(picked) })} />
        </MarkedGroup>
      ) : null}

      <BillHeadFields
        number={form.field('supplierInvoiceNumber')}
        supplierDate={form.field('supplierInvoiceDate')}
        billDate={form.field('billDate')}
        billDateHint={`Left out, it is the day of the receipt, ${formatDate(gr.grDate)}.`}
        reverseCharge={form.field('reverseCharge')}
      />

      <Subtitle>Supplier’s prices</Subtitle>
      <Muted style={styles.hint}>Leave a price empty to bill it at the receipt’s rate.</Muted>
      {gr.items.map(({ id, product, quantity, uom, purchaseRate }) => (
        <Card key={id}>
          <Text style={styles.name}>{`${product.productCode} — ${product.description}`}</Text>
          <Muted style={styles.hint}>{`${Number(quantity)} ${uom} received at ${formatMoney(purchaseRate)}`}</Muted>
          <Input
            label="Supplier’s price"
            keyboardType="decimal-pad"
            value={prices[id] ?? ''}
            editable={!form.locked}
            placeholder={String(Number(purchaseRate))}
            error={priceMarks[id]}
            onChangeText={(text) => form.set((now) => ({ prices: { ...now.prices, [id]: text } }))}
            accessibilityLabel={`Supplier’s price for ${product.productCode}`}
          />
          <SelectField label="GST rate" title={`GST rate for ${product.productCode}`} value={rates[id] ?? ''} options={RATES} disabled={form.locked} onChange={(rate) => form.set((now) => ({ rates: { ...now.rates, [id]: rate } }))} />
        </Card>
      ))}

      <BillTermsFields terms={terms} chosen={form.field('paymentTermsTemplateId')} dueDate={form.field('dueDate')} remarks={form.field('remarks')} billDate={billDate || gr.grDate.slice(0, 10)} />

      {bill && asked ? (
        <>
          <Subtitle>Bill</Subtitle>
          <ServerTotalsCard currency={bill.currency} lines={bill.lines.map((line) => ({ ...line, description: line.description ?? line.productCode ?? null }))} totals={bill.totals} extra={owedRows(bill)} stale={!isCurrent} />
          <Section>
            <DetailField label="Received (before GST)" value={formatMoney(bill.receiptValue)} />
            <DetailField label="Billed (before GST)" value={formatMoney(bill.taxableInBase)} />
            <DetailField label={variance > 0 ? 'Billed above the receipt' : variance < 0 ? 'Billed below the receipt' : 'Difference'} value={formatMoney(Math.abs(variance))} />
          </Section>
        </>
      ) : null}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  hint: { marginBottom: 8 },
});
