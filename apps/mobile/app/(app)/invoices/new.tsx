import { useEffect, useRef } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { CompanyFields } from '@/components/CompanyFields';
import { confirmAction } from '@/components/ConfirmSheet';
import { BillTerms } from '@/components/forms/BillTerms';
import { CustomerField } from '@/components/forms/CustomerField';
import { DayField, MarkedGroup, TextField, YesNoField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { Button, EmptyState, Screen, Subtitle } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { useCustomer } from '@/hooks/use-customers';
import { postInvoice, useRefreshInvoices, type InvoicePreview, type SavedInvoice } from '@/hooks/use-invoice-create';
import { usePaymentTerms } from '@/hooks/use-payment-terms';
import { useSaleTotals } from '@/hooks/use-sale-totals';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { pickedCustomer } from '@/lib/customer-choice';
import { anew, billBody, billCore, billExtras, billProblems, emptyBill, isEmptyBill, withBuyer, type BillBody, type BillForm } from '@/lib/documents/bill-form';
import { SALE_LINE_MARKS } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { restoredValues } from '@/lib/kit/form-values';
import { lineMarks } from '@/lib/kit/marks';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const NOT_ALLOWED = 'Ask a credit controller (someone with the accounting approve permission), or take a payment first.';

/** Accounting › Bills › New invoice: lines in, the server's GST and totals out, saved once. */
export default function NewInvoiceScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const scope = useShopScope();
  const refreshInvoices = useRefreshInvoices();
  const company = useCompanyFields('invoices');
  const offered = usePaymentTerms();
  // An older server cannot work out the totals of every bill to a walk-in customer.
  const takesWalkIn = useServerCan('edit-drafts');
  const newLines = useRef(0);

  const form = useCreateForm<BillForm, BillBody, SavedInvoice>({
    form: 'invoice-new',
    start: () => emptyBill(scope.shopId, companyToday()),
    isEmpty: isEmptyBill,
    // What is owed can be another amount by now, so a draft asks anew for the "yes" to the credit limit. What was sent already shows it.
    restore: (kept, start, isSent) => ({ ...restoredValues(start, kept), ...(isSent ? {} : { overLimit: '' }) }),
    send: postInvoice,
    route: (id) => `/invoices/${id}` as Href,
    what: 'invoice',
    saved: (invoice) => (invoice ? `Invoice ${invoice.invoiceNumber} saved` : 'Invoice saved'),
    onSaved: refreshInvoices,
    company,
    names: { items: 'lines', customerId: 'customer', paymentTermsTemplateId: 'terms', customFields: 'own' },
    lines: { lines: SALE_LINE_MARKS },
    groups: ['own'],
  });
  const { shopId, customer, isWalkIn, walkInName, invoiceDate, lines, overLimit, own } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked, isGiven: Boolean(customer?.shopId) }, (id) => form.fillOver({ shopId: id }));

  // Opened from a customer's page: that customer, unless something is in the form already.
  const { data: linked } = useCustomer(params.customerId ?? '');
  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && linked) fill(withBuyer(pickedCustomer(linked), takesWalkIn));
  }, [isFresh, linked, fill, takesWalkIn]);

  const core = billCore(form.values);
  const needed = { ...billProblems(form.values), ...companyProblems(company, 'invoices', billExtras(form.values), { own }) };
  const totals = useSaleTotals<InvoicePreview>('/invoices/preview', { body: core, isComplete: Object.keys(needed).length === 0, offline: 'You’re offline. The invoice is kept on this phone until you’re connected.' });

  /** What the server says about the credit limit. Once somebody has said yes to it, it says nothing more. */
  const limit = totals.data?.creditLimitWarning ?? null;
  const mayGoOver = hasPermission(user, 'accounting:approve');
  const wrong = { ...needed, ...(limit && mayGoOver ? { overLimit: 'It is over the credit limit. Say that it may go over it, or take a payment first.' } : {}) };
  const isComplete = Object.keys(wrong).length === 0;

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make invoices in this workspace." />
      </Screen>
    );
  }

  async function save() {
    // What is missing is marked in the form, all of it at once.
    if (!isComplete) return form.mark(wrong);
    if (!core || !totals.isCurrent || !totals.data) return;
    const buyer = isWalkIn ? walkInName.trim() : customer?.customerName;
    const isSure = await confirmAction({ title: 'Save this invoice?', message: `${formatMoney(Number(totals.data.totals.totalValue), totals.data.currency)} to ${buyer}.`, confirmLabel: 'Save invoice' });
    if (isSure) await form.submit({ ...billBody(core, form.values), ...ownBody(company.own, own) });
  }

  // Nobody here may say yes to it, so there is nothing to put right in the form.
  const isBlocked = limit !== null && !mayGoOver && totals.isCurrent;
  const foot = isBlocked ? { reason: NOT_ALLOWED, wrong: true } : totals.foot;
  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} {...foot} label="Save invoice" onSave={() => void save()} />}>
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          {/* The invoice is made in the shop of its customer. */}
          <ShopChips shops={scope.shops} value={shopId} onChange={(chosen) => form.set(anew({ shopId: chosen }))} disabled={form.locked || Boolean(customer?.shopId)} />
        </MarkedGroup>
      ) : null}

      {isWalkIn ? (
        <>
          <Subtitle>Walk-in customer</Subtitle>
          <TextField label="Customer’s name *" {...form.field('walkInName')} autoCapitalize="words" maxLength={120} />
          <TextField label="Mobile number (optional)" {...form.field('walkInPhone')} keyboardType="phone-pad" maxLength={20} />
          {form.locked ? null : <Button label="Choose a customer instead" variant="secondary" size="sm" onPress={() => form.set(anew({ isWalkIn: false }))} />}
        </>
      ) : (
        <CustomerField
          what="bill"
          customer={customer}
          shopId={shopId}
          disabled={form.locked}
          error={form.field('customer').error}
          onPick={(picked) => form.set(withBuyer(picked, takesWalkIn))}
          onClear={() => form.set(anew({ customer: null }))}
          onWalkIn={takesWalkIn ? () => form.set(anew({ isWalkIn: true })) : undefined}
        />
      )}

      <DayField label="Invoice date" {...form.field('invoiceDate')} onChange={(chosen) => form.set(anew({ invoiceDate: chosen }))} />

      <MarkedGroup error={form.field('lines').error}>
        <SaleLinesEditor
          lines={lines}
          onChange={(changed) => form.set(anew({ lines: changed }))}
          shopId={shopId || undefined}
          editable={!form.locked}
          newKey={() => `free-${Date.now()}-${(newLines.current += 1)}`}
          errors={(index) => ({ ...lineMarks(totals.marks, 'lines', index), ...form.lineErrors('lines')(index) })}
        />
      </MarkedGroup>

      {totals.data ? (
        <>
          <Subtitle>Totals</Subtitle>
          <ServerTotalsCard lines={totals.data.lines} totals={totals.data.totals} placeOfSupply={totals.data.placeOfSupply} pricesIncludeTax={totals.data.pricesIncludeTax} currency={totals.data.currency} stale={!totals.isCurrent} />
        </>
      ) : null}

      {limit || overLimit ? (
        <Section title="Credit limit" warning>
          <Words>{`${limit ?? overLimit}.`}</Words>
          {mayGoOver ? (
            <YesNoField
              label="Go over the credit limit for this invoice"
              value={overLimit !== ''}
              onChange={(isYes) => form.set({ overLimit: isYes ? (limit ?? overLimit) : '' })}
              error={form.field('overLimit').error}
              // Not while the words above are still about what the form was a moment ago.
              disabled={form.locked || !totals.isCurrent}
            />
          ) : <Words tone="muted">{NOT_ALLOWED}</Words>}
        </Section>
      ) : null}

      <BillTerms
        company={company}
        offered={offered}
        due={totals.data?.dueDate?.slice(0, 10) ?? null}
        from={invoiceDate}
        terms={form.field('terms')}
        dueDate={form.field('dueDate')}
        remarks={form.field('remarks')}
      />
      <CompanyFields own={company.own} value={own} onChange={form.field('own').onChange} errors={form.groupErrors('own')} disabled={form.locked} />
    </FormPage>
  );
}
