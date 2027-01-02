import { useRef } from 'react';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { EditGate } from '@/components/forms/EditGate';
import { QuoteFields, QuoteTotals, type QuotePreview } from '@/components/forms/QuoteFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { showToast } from '@/components/Toast';
import { Subtitle } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useEditForm } from '@/hooks/use-edit-form';
import { useLinePrices } from '@/hooks/use-line-prices';
import { patchQuotation, readQuotation, stepQuotation, useQuotation, useRefreshQuotations, type Quotation } from '@/hooks/use-quotations';
import { useSaleTotals } from '@/hooks/use-sale-totals';
import { useShopScope } from '@/hooks/use-shop-scope';
import { changedLineProblems, previewOfChange, quoteEdit, quoteIsOver, quotePatch, sameQuoteLines, withSentPrices, type QuoteEdit } from '@/lib/documents/edit-draft';
import { repriceWords, sendRepriced, wishText } from '@/lib/documents/quote-form';
import { SALE_LINE_MARKS, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { isOffered } from '@/lib/kit/actions';
import { QUOTATION_ACTIONS } from '@/lib/kit/actions/sales-quotation';
import { sendOver, type Opened } from '@/lib/kit/edit-rules';
import { lineMarks } from '@/lib/kit/marks';
import { rereadRecord } from '@/lib/kit/reread';
import { quoteKeys } from '@/lib/query-keys';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders } from '@/lib/save-once';

const formOf = (id: string) => `quotation-edit:${id}`;
const openedQuote = (quote: Quotation): Opened<QuoteEdit> => ({ version: quote.updatedAt ?? '', values: quoteEdit(quote) });
const LABELS = { quoteDate: 'Quote date', validUntil: 'Valid until', remarks: 'Remarks', lines: 'Items' };

/** Changes a draft quote. One that the customer wants at another price is changed and sent again in one go. */
export default function ChangeQuotationScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useQuotation(id, { isAnew: true });
  const can = useActions(QUOTATION_ACTIONS, query.data);
  const isRepriced = isOffered(can, 'reprice');
  return (
    <PermissionGate permission="shop:write">
      <EditGate query={query} about="this price quote" form={formOf(id)} whyOver={quoteIsOver} isOffered={isRepriced || isOffered(can, 'change')}>
        {(quote) => <ChangeQuote quote={quote} isRepriced={isRepriced} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeQuote({ quote, isRepriced }: { quote: Quotation; isRepriced: boolean }) {
  const { id, quoteNumber, shopId, customer, totalValue, customerRequestNote } = quote;
  const queryClient = useQueryClient();
  const refreshQuotes = useRefreshQuotations();
  const { shops } = useShopScope();
  /** The lines as they were sent last, with the prices that the server had given them. */
  const sent = useRef<SaleLineDraft[]>([]);

  async function read(): Promise<Opened<QuoteEdit>> {
    const now = await rereadRecord(queryClient, quoteKeys.detail(id), () => readQuotation(id));
    if (!now) throw new Error('This quote is no longer there.');
    return openedQuote(now);
  }

  // The quote that is read here stays off the page: it can no longer be changed once it is sent, and the form would be gone before it
  // has closed.
  const sendAgain = () => sendRepriced({ send: () => stepQuotation(id, 'resend', idempotencyHeaders(newSaveKey())), read: () => readQuotation(id) });

  const form = useEditForm<QuoteEdit>({
    form: formOf(id),
    opened: openedQuote(quote),
    read,
    send: (change) => {
      const lines = withSentPrices(change.values.lines, sent.current);
      return sendOver(change, { read, patch: (headers) => patchQuotation(id, quotePatch({ ...change.typed, ...(change.typed.lines ? { lines } : {}) }), headers), same: { lines: sameQuoteLines } });
    },
    what: 'quote',
    saved: isRepriced ? 'New price saved' : 'Quote changed',
    // It is sent only now, when the change is known to be saved: also after an answer that was lost and looked up.
    onSaved: async () => {
      if (isRepriced) {
        const end = await sendAgain();
        showToast(repriceWords(end, quote.sendBy), end.end === 'sent' ? 'success' : 'error', 4000);
      }
      refreshQuotes();
      void queryClient.invalidateQueries({ queryKey: quoteKeys.detail(id) });
    },
    route: `/quotations/${id}` as Href,
    labels: LABELS,
    names: { items: 'lines' },
    lines: { lines: SALE_LINE_MARKS },
    stands: { lines: (typed, now) => sameQuoteLines(withSentPrices(typed, sent.current), now) },
  });
  const { values, typed } = form;

  const priced = useLinePrices({ customerId: customer?.id, shopId, date: values.quoteDate, lines: values.lines });
  const lines = priced.ready ? priced.lines : values.lines;
  const wrong = { ...(values.quoteDate ? {} : { quoteDate: 'Choose a date' }), ...changedLineProblems(typed.lines && lines, priced.ready) };
  const isComplete = Object.keys(wrong).length === 0;
  const body = isComplete && priced.ready ? previewOfChange(quotePatch({ ...typed, ...(typed.lines ? { lines } : {}) })) : null;
  const totals = useSaleTotals<QuotePreview>(`/sales-quotations/${id}/preview`, { body, isComplete, priced, offline: 'You’re offline. Your changes are kept on this phone.' });

  async function save() {
    if (!isComplete) return form.mark(wrong);
    sent.current = lines;
    await form.submit();
  }

  const wish = wishText(quote, formatMoney);
  return (
    <>
      <Stack.Screen options={{ title: `Change ${quoteNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} {...totals.foot} label={isRepriced ? 'Save and send' : 'Save changes'} onSave={() => void save()} />}>
        <Section title={customer?.customerName ?? 'Customer'} warning={wish !== null}>
          {shops.length > 1 ? <DetailField label="Shop" value={shops.find((shop) => shop.id === shopId)?.shopName} /> : null}
          {wish ? <Words tone="strong">{wish}</Words> : <Words tone="muted">To quote somebody else, delete this draft and make a new one.</Words>}
          {wish && customerRequestNote ? <Words>{customerRequestNote}</Words> : null}
        </Section>
        <QuoteFields
          shopId={shopId}
          rates={priced.rates}
          quoteDate={form.field('quoteDate')}
          validUntil={form.field('validUntil')}
          lines={form.field('lines')}
          lineErrors={(index) => ({ ...lineMarks(totals.marks, 'lines', index), ...form.lineErrors('lines')(index) })}
          remarks={form.field('remarks')}
        >
          {totals.data ? <QuoteTotals preview={totals.data} isOld={!totals.isCurrent} /> : (
            <>
              <Subtitle>Total</Subtitle>
              <Section><DetailField label={typed.lines ? 'Total before this change' : 'Total (before GST)'} value={formatMoney(totalValue)} /></Section>
            </>
          )}
        </QuoteFields>
      </FormPage>
    </>
  );
}
