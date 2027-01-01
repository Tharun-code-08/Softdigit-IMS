import { useRef } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FormSection } from '@/components/FormSection';
import { PickedParty } from '@/components/forms/PickedParty';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { EmptyState, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postCreditNote, useRefreshCreditNotes, type CreditNote, type CreditNotePreview } from '@/hooks/use-credit-notes';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { invoiceBalance, invoiceLines, useInvoice } from '@/hooks/use-invoices';
import { getApiErrorMessage } from '@/lib/api-error';
import { creditBody, creditProblems, emptyCredit, isEmptyCredit, type CreditBody, type CreditForm } from '@/lib/documents/credit-form';
import { lineFromInvoice, SALE_LINE_MARKS, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * Give credit on an invoice: a price adjustment, a discount after the sale or a correction. Lines are picked from the invoice (at its
 * GST rates) or added without a product; the server works out the GST, what settles the invoice and what stays as credit. Goods
 * coming back are a return, not this.
 */
export default function GiveCreditScreen() {
  const user = useAuthStore((s) => s.user);
  const { invoiceId = '' } = useLocalSearchParams<{ invoiceId?: string }>();
  const mayCredit = canMakeBills(user);
  if (!mayCredit || !invoiceId) {
    return (
      <Screen>
        <EmptyState icon={mayCredit ? 'receipt-outline' : 'lock-closed-outline'} message={mayCredit ? 'Open the invoice the credit is for, and give it from there.' : 'Your role can’t give credit in this workspace.'} />
      </Screen>
    );
  }
  return <CreditNoteForm key={invoiceId} invoiceId={invoiceId} />;
}

function CreditNoteForm({ invoiceId }: { invoiceId: string }) {
  const isOnline = useIsOnline();
  const invoiceQuery = useInvoice(invoiceId);
  const invoice = invoiceQuery.data;
  const refreshCreditNotes = useRefreshCreditNotes();
  const lineSeq = useRef(0);

  const form = useCreateForm<CreditForm, CreditBody, CreditNote>({
    form: `credit-note:${invoiceId}`,
    start: () => emptyCredit(companyToday()),
    isEmpty: isEmptyCredit,
    send: postCreditNote,
    route: (id) => `/credit-notes/${id}` as Href,
    what: 'credit note',
    saved: (note) => (note ? `Credit note ${note.creditNumber} saved` : 'Credit note saved'),
    onSaved: refreshCreditNotes,
    names: { items: 'lines' },
    lines: { lines: SALE_LINE_MARKS },
  });
  const { lines } = form.values;

  const customerId = invoice?.customer?.id;
  const body = customerId ? creditBody(form.values, { invoiceId, customerId }) : null;
  const preview = useDocumentPreview<CreditNotePreview>('/credit-notes/preview', body);
  const isCurrent = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const isRefused = body !== null && preview.isOfNow && preview.isError;

  // An unfinished save is settled also while the invoice cannot be read.
  if (!invoice && !form.save.unknown) {
    return <Screen>{invoiceQuery.isError ? <ErrorState message={getApiErrorMessage(invoiceQuery.error, 'Could not load the invoice.')} onRetry={() => void invoiceQuery.refetch()} /> : <DetailSkeleton />}</Screen>;
  }

  async function save() {
    const wrong = creditProblems(form.values);
    // What is missing is marked in the form, all of it at once.
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    if (!body || !isCurrent || !preview.data || !invoice) return;
    const isSure = await confirmAction({ title: 'Give this credit?', message: `${formatMoney(Number(preview.data.totals.totalValue))} credit on ${invoice.invoiceNumber} for ${invoice.customer?.customerName ?? 'the customer'}.`, confirmLabel: 'Save credit note' });
    if (isSure) await form.submit(body);
  }

  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. The credit note is kept on this phone until you’re connected.';
    // The button shows what is missing.
    if (!body) return null;
    if (isRefused) return getApiErrorMessage(preview.error);
    return isCurrent ? null : 'Working out the credit…';
  }

  const money = (value: number) => formatMoney(value, invoice?.currency);
  const added = new Set(lines.map(({ key }) => key));
  /** Once, also when it is tapped twice before it is drawn. */
  const pick = (line: SaleLineDraft) => form.set((now) => (now.lines.some(({ key }) => key === line.key) ? {} : { lines: [...now.lines, line] }));
  const ofInvoice = invoice && !form.locked ? invoiceLines(invoice) : [];
  const appliesToInvoice = preview.data?.appliesToInvoice ?? null;
  const leftAsCredit = preview.data?.leftAsCredit ?? null;
  const settled = [
    ...(appliesToInvoice !== null ? [{ label: `Settles ${invoice?.invoiceNumber ?? 'the invoice'}`, value: appliesToInvoice }] : []),
    ...(leftAsCredit !== null && Number(leftAsCredit) > 0 ? [{ label: 'Left as credit for another invoice', value: leftAsCredit }] : []),
  ];

  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save credit note" onSave={() => void save()} reason={waitsFor()} wrong={isRefused} />}>
      {invoice ? <PickedParty name={invoice.invoiceNumber} detail={[invoice.walkInName ?? invoice.customer?.customerName, `still owed ${money(invoiceBalance(invoice))}`].filter(Boolean).join(' · ')} /> : null}
      <TextField label="Why the credit is given" {...form.field('reason')} placeholder="e.g. Price agreed lower after delivery" maxLength={300} />
      <DayField label="Credit date" {...form.field('creditDate')} />

      {ofInvoice.length > 0 ? (
        <FormSection title="From the invoice" hint="Change the quantity or price to credit part of a line.">
          {ofInvoice.map((line) => {
            const credited = lineFromInvoice(line);
            const isAdded = added.has(credited.key);
            return (
              <ListRow
                key={credited.key}
                title={line.description}
                subtitle={`${line.quantity} ${line.uom} × ${money(line.unitPrice)} · GST ${line.gstRate}%`}
                right={<Muted>{isAdded ? 'Added' : 'Credit'}</Muted>}
                onPress={isAdded ? undefined : () => pick(credited)}
              />
            );
          })}
        </FormSection>
      ) : null}

      <MarkedGroup error={form.field('lines').error}>
        <SaleLinesEditor
          title="Credited"
          lines={lines}
          onChange={form.field('lines').onChange}
          editable={!form.locked}
          products={false}
          newKey={() => `free-${Date.now()}-${(lineSeq.current += 1)}`}
          errors={form.lineErrors('lines')}
        />
      </MarkedGroup>

      {preview.data && body ? (
        <>
          <Subtitle>Credit</Subtitle>
          <ServerTotalsCard lines={preview.data.lines} totals={preview.data.totals} placeOfSupply={preview.data.placeOfSupply} pricesIncludeTax={preview.data.pricesIncludeTax} extra={settled} stale={!isCurrent} />
        </>
      ) : null}
    </FormPage>
  );
}
