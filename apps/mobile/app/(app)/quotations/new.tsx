import { useEffect } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerField } from '@/components/forms/CustomerField';
import { QuoteFields, QuoteTotals, type QuotePreview } from '@/components/forms/QuoteFields';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { EmptyState, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useCustomer } from '@/hooks/use-customers';
import { useLinePrices } from '@/hooks/use-line-prices';
import { postQuotation, useRefreshQuotations, type Quotation } from '@/hooks/use-quotations';
import { useSaleTotals } from '@/hooks/use-sale-totals';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { pickedCustomer } from '@/lib/customer-choice';
import { withCustomer } from '@/lib/documents/order-form';
import { emptyQuote, isEmptyQuote, quoteCore, quoteExtras, quoteProblems, type QuoteBody, type QuoteForm } from '@/lib/documents/quote-form';
import { SALE_LINE_MARKS } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { lineMarks } from '@/lib/kit/marks';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Sales › New price quote: products in, the server's prices and total out, saved once as a draft. */
export default function NewQuotationScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const scope = useShopScope();
  const refreshQuotes = useRefreshQuotations();

  const form = useCreateForm<QuoteForm, QuoteBody, Quotation>({
    form: 'quotation-new',
    start: () => emptyQuote(scope.shopId, companyToday()),
    isEmpty: isEmptyQuote,
    send: postQuotation,
    route: (id) => `/quotations/${id}` as Href,
    what: 'quote',
    saved: (quote) => (quote ? `Quote ${quote.quoteNumber} saved as a draft` : 'Quote saved as a draft'),
    onSaved: refreshQuotes,
    names: { items: 'lines', customerId: 'customer' },
    lines: { lines: SALE_LINE_MARKS },
  });
  const { shopId, customer, quoteDate, lines } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked, isGiven: Boolean(customer?.shopId) }, (id) => form.fillOver({ shopId: id }));

  // Opened from a customer's page: that customer, unless something is in the form already.
  const { data: linked } = useCustomer(params.customerId ?? '');
  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && linked) fill(withCustomer(pickedCustomer(linked)));
  }, [isFresh, linked, fill]);

  // A line with no typed price is priced by the server for this customer (price lists).
  const priced = useLinePrices({ customerId: customer?.id, shopId: shopId || undefined, date: quoteDate, lines });
  const wrong = quoteProblems({ ...form.values, lines: priced.ready ? priced.lines : lines }, priced.ready);
  const isComplete = Object.keys(wrong).length === 0;
  const core = priced.ready ? quoteCore({ ...form.values, lines: priced.lines }) : null;
  const totals = useSaleTotals<QuotePreview>('/sales-quotations/preview', { body: core, isComplete, priced, offline: 'You’re offline. The quote is kept on this phone until you’re connected.' });

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make price quotes in this workspace." />
      </Screen>
    );
  }

  async function save() {
    // What is missing is marked in the form, all of it at once.
    if (!isComplete) return form.mark(wrong);
    if (!core || !totals.isCurrent || !totals.data || !customer) return;
    const isSure = await confirmAction({ title: 'Save this quote?', message: `${formatMoney(Number(totals.data.totals.totalValue))} for ${customer.customerName}, as a draft to send.`, confirmLabel: 'Save quote' });
    if (isSure) await form.submit({ ...core, ...quoteExtras(form.values) });
  }

  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} {...totals.foot} label="Save quote" onSave={() => void save()} />}>
      <CustomerField what="quote" customer={customer} shopId={shopId} disabled={form.locked} error={form.field('customer').error} onPick={(picked) => form.set(withCustomer(picked))} onClear={() => form.set({ customer: null })} />
      <QuoteFields
        shopId={shopId}
        rates={priced.rates}
        quoteDate={form.field('quoteDate')}
        validUntil={form.field('validUntil')}
        lines={form.field('lines')}
        lineErrors={(index) => ({ ...lineMarks(totals.marks, 'lines', index), ...form.lineErrors('lines')(index) })}
        remarks={form.field('remarks')}
      >
        {totals.data ? <QuoteTotals preview={totals.data} isOld={!totals.isCurrent} /> : null}
      </QuoteFields>
    </FormPage>
  );
}
