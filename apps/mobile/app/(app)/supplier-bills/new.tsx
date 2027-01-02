import { useEffect } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { BillLinesEditor } from '@/components/BillLinesEditor';
import { confirmAction } from '@/components/ConfirmSheet';
import { BillHeadFields, BillTermsFields } from '@/components/forms/SupplierBillFields';
import { PickedParty } from '@/components/forms/PickedParty';
import { MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { EmptyState, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { postExpenseBill, useBillAccounts, useRefreshSupplierBills, useSupplierBillTerms, type BillPreview, type SupplierBill } from '@/hooks/use-supplier-bills';
import { useSupplier } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { BILL_LINE_MARKS } from '@/lib/documents/bill-lines';
import { billBody, billProblems, emptyBill, isEmptyBill, owedRows, pickedSupplier, termsBody, type ExpenseBillBody, type SupplierBillForm } from '@/lib/documents/supplier-bill-form';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * A supplier bill without a goods receipt: an expense, a service or an asset. Each line is charged to an account; the server works
 * out the GST, any TDS and what the supplier is owed.
 */
export default function NewExpenseBillScreen() {
  const mayBill = useAuthStore((s) => canMakeBills(s.user));
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const accounts = useBillAccounts(mayBill);
  const terms = useSupplierBillTerms(useServerCan('edit-drafts') && mayBill).data ?? [];
  const refreshBills = useRefreshSupplierBills();

  const form = useCreateForm<SupplierBillForm, ExpenseBillBody, SupplierBill>({
    form: 'supplier-bill-new',
    start: () => emptyBill(scope.shopId, companyToday()),
    isEmpty: isEmptyBill,
    send: postExpenseBill,
    route: (id) => `/supplier-bills/${id}` as Href,
    what: 'bill',
    saved: (bill) => (bill ? `Bill ${bill.billNumber} saved` : 'Bill saved'),
    onSaved: refreshBills,
    names: { items: 'lines', supplierId: 'supplier' },
    lines: { lines: BILL_LINE_MARKS },
  });
  const { shopId, supplier, billDate, lines } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));

  // Opened from a supplier's page: that supplier, unless something is in the form already.
  const { data: linked } = useSupplier(params.supplierId ?? '');
  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && linked) fill({ supplier: pickedSupplier(linked) });
  }, [isFresh, linked, fill]);

  const needsAccounts = accounts.data?.booksActive ?? false;
  const wrong = billProblems(form.values, needsAccounts);
  const isComplete = Object.keys(wrong).length === 0;
  const asked = accounts.isSuccess ? billBody(form.values, needsAccounts) : null;
  const preview = useDocumentPreview<BillPreview>('/supplier-bills/preview', asked);
  const isCurrent = asked !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const isRefused = asked !== null && preview.isError && preview.isOfNow;

  if (!mayBill) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t record supplier bills in this workspace." />
      </Screen>
    );
  }

  async function save() {
    // What is missing is marked in the form, all of it at once.
    if (!isComplete) return form.mark(wrong);
    if (!asked || !isCurrent || !preview.data || !supplier) return;
    const { totals, payable, currency } = preview.data;
    const isSure = await confirmAction({ title: 'Save this bill?', message: `${supplier.supplierName}: ${formatMoney(totals.totalValue, currency)}, of which you pay them ${formatMoney(payable, currency)}.`, confirmLabel: 'Save bill' });
    if (isSure) await form.submit({ ...asked, ...termsBody(form.values, terms) });
  }

  /** What has to come first. What the person has to put right is no reason here: the button then shows it. */
  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. The bill is kept on this phone until you’re connected.';
    if (accounts.isError) return getApiErrorMessage(accounts.error);
    if (!accounts.isSuccess) return 'Getting the accounts…';
    if (!isComplete) return null;
    if (isRefused) return getApiErrorMessage(preview.error);
    return isCurrent ? null : 'Working out the totals…';
  }

  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save bill" onSave={() => void save()} reason={waitsFor()} wrong={accounts.isError || (isComplete && isRefused)} />}>
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          <ShopChips shops={scope.shops} value={shopId} onChange={form.field('shopId').onChange} disabled={form.locked} />
        </MarkedGroup>
      ) : null}

      <MarkedGroup error={form.field('supplier').error}>
        <Subtitle>Supplier</Subtitle>
        {supplier ? (
          <PickedParty name={supplier.supplierName} detail={supplier.supplierCode} changeLabel="Change supplier" onChange={form.locked ? undefined : () => form.set({ supplier: null })} />
        ) : form.locked ? null : <SupplierPicker adds={{ shopId }} onPick={(picked) => form.set({ supplier: pickedSupplier(picked) })} />}
      </MarkedGroup>

      <BillHeadFields number={form.field('supplierInvoiceNumber')} supplierDate={form.field('supplierInvoiceDate')} billDate={form.field('billDate')} reverseCharge={form.field('reverseCharge')} />

      <MarkedGroup error={form.field('lines').error}>
        <Subtitle>{`Items (${lines.length})`}</Subtitle>
        <BillLinesEditor lines={lines} onChange={form.field('lines').onChange} accounts={accounts.data?.accounts ?? []} needsAccounts={needsAccounts} editable={!form.locked} errors={form.lineErrors('lines')} />
      </MarkedGroup>

      <BillTermsFields terms={terms} chosen={form.field('paymentTermsTemplateId')} dueDate={form.field('dueDate')} remarks={form.field('remarks')} billDate={billDate} />

      {preview.data && asked ? (
        <>
          <Subtitle>Totals</Subtitle>
          <ServerTotalsCard lines={preview.data.lines} totals={preview.data.totals} pricesIncludeTax={preview.data.pricesIncludeTax} currency={preview.data.currency} extra={owedRows(preview.data)} stale={!isCurrent} />
        </>
      ) : null}
    </FormPage>
  );
}
