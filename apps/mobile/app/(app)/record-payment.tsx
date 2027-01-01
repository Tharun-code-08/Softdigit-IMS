import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { FilterChips } from '@/components/FilterChips';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { invoiceBalance, useInvoice } from '@/hooks/use-invoices';
import { useMovedDraft } from '@/hooks/use-moved-draft';
import { postPayment, usePaymentModes, useRefreshMoney } from '@/hooks/use-record-payment';
import { billSupplierName, useSupplierBill } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { accountText, effectiveMethod, emptyForm, formFromBody, paymentBody, PAYMENT_NAMES, paymentProblems, QUICK_METHODS, recordedText, type PaymentForm, type PaymentSide } from '@/lib/payment-form';
import type { PaymentRecord } from '@/lib/payment-record';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** The name of the form. Drafts and unfinished saves on the phones stand under it. */
const formOf = (side: PaymentSide, docId: string) => `payment:${side}:${docId}`;

/**
 * Receive a customer's payment against one invoice, or pay one supplier bill. The number, the party and what is open come from the
 * server, and never from a link; the server checks the amount again, records the payment once per save key, and asks "Confirm it's
 * you" through the API client.
 */
export default function RecordPaymentScreen() {
  const params = useLocalSearchParams<{ side?: string; docId?: string }>();
  const side: PaymentSide = params.side === 'supplier' ? 'supplier' : 'customer';
  const docId = params.docId ?? '';
  const user = useAuthStore((s) => s.user);
  // Until this version the draft had a key of its own.
  const isMoved = useMovedDraft(`record-payment:${user?.id}:${side}:${docId}`, docId ? draftKey(formOf(side, docId), user) : null);
  const mayRecord = canMakeBills(user);

  return (
    <>
      <Stack.Screen options={{ title: side === 'customer' ? 'Receive payment' : 'Pay supplier' }} />
      {!mayRecord || !docId ? (
        <Screen>
          <EmptyState icon={mayRecord ? 'cash-outline' : 'lock-closed-outline'} message={mayRecord ? 'Open the bill that is paid, and record the payment from there.' : 'Your role can’t record payments in this workspace.'} />
        </Screen>
      ) : isMoved ? <RecordPayment key={docId} side={side} docId={docId} /> : <Screen><DetailSkeleton /></Screen>}
    </>
  );
}

/** The bill that is paid. `open`: what is still owed on it, null while that is not known. */
function usePaidBill(side: PaymentSide, docId: string) {
  const invoiceQuery = useInvoice(side === 'customer' ? docId : '');
  const billQuery = useSupplierBill(side === 'supplier' ? docId : '');
  const { data: invoice } = invoiceQuery;
  const { data: bill } = billQuery;
  const { isError, error, refetch } = side === 'customer' ? invoiceQuery : billQuery;
  const read = { isError, error, refetch };
  if (invoice) return { ...read, number: invoice.invoiceNumber, party: invoice.walkInName ?? invoice.customer?.customerName ?? '', open: invoiceBalance(invoice), currency: invoice.currency };
  if (bill) return { ...read, number: bill.billNumber, party: billSupplierName(bill), open: bill.toPay, currency: bill.currency };
  return { ...read, number: '', party: '', open: null, currency: null };
}

function RecordPayment({ side, docId }: { side: PaymentSide; docId: string }) {
  const isOnline = useIsOnline();
  const refreshMoney = useRefreshMoney();
  const { number, party, open, currency, isError, error, refetch } = usePaidBill(side, docId);
  const modesQuery = usePaymentModes(side);
  const modes = modesQuery.data ?? [];
  /** After "Start a new one" what is open was read before that payment, which may have been saved: the amount is typed then. */
  const [isAnew, setAnew] = useState(false);

  const form = useCreateForm<PaymentForm, Record<string, unknown>, PaymentRecord>({
    form: formOf(side, docId),
    start: () => emptyForm(companyToday()),
    send: (body, key) => postPayment(side, body, key),
    // An older version of the app kept only what was sent.
    shownFrom: formFromBody,
    route: (id) => `/${side === 'customer' ? 'payments' : 'supplier-payments'}/${id}` as Href,
    what: 'payment',
    saved: recordedText,
    onSaved: refreshMoney,
    names: PAYMENT_NAMES,
  });

  // It starts with all that is open, also when something else was typed before that was known. A draft keeps its own amount.
  const { isFresh, isReady, locked, broughtBack, fill } = form;
  const isToFill = !isAnew && (isFresh || (isReady && !locked && !broughtBack && form.values.amount === ''));
  useEffect(() => {
    if (isToFill && open !== null) fill({ amount: emptyForm('', open).amount });
  }, [isToFill, open, fill]);

  // Every payment has a method: the one chosen, else cash.
  const method = effectiveMethod(form.values.method, modes);
  const account = accountText(method, modes);
  const methods = modes.length > 0 ? modes.map(({ name }) => name) : QUICK_METHODS;
  const { onChange: setMethod, error: wrongMethod } = form.field('method');

  function save() {
    if (open === null) return;
    const filled = { ...form.values, method };
    void form.submit(paymentBody(side, docId, filled), paymentProblems(filled, open, companyToday()));
  }

  async function startOver() {
    setAnew(true);
    await form.startOver();
    refreshMoney();
  }

  function waitsFor(): string | null {
    if (!isOnline) return 'You’re offline. What you typed is kept on this phone until you’re connected.';
    if (open === null) return isError ? getApiErrorMessage(error, 'Could not load what is open.') : 'Loading what is open…';
    return modesQuery.isLoading ? 'Loading the ways to pay…' : null;
  }

  return (
    <FormPage
      form={form}
      foot={
        <>
          <SaveFooter {...form.foot} onStartOver={startOver} label="Save payment" onSave={save} reason={waitsFor()} wrong={isOnline && open === null && isError} />
          {form.save.unknown ? null : <Muted style={styles.note}>You’ll be asked to confirm it’s you.</Muted>}
        </>
      }
    >
      <View style={styles.bill}>
        <Section title={number || (side === 'customer' ? 'Invoice' : 'Bill')}>
          {party ? <Words>{party}</Words> : null}
          {open !== null ? <DetailField label="Open" value={formatMoney(open, currency)} /> : isError ? <Button label="Try again" variant="secondary" size="sm" onPress={() => void refetch()} /> : <Muted>Loading…</Muted>}
        </Section>
      </View>

      <TextField label="Amount" {...form.field('amount')} keyboardType="decimal-pad" testID="payment-amount" />
      <DayField label="Date" {...form.field('date')} max={companyToday()} />
      <MarkedGroup error={wrongMethod}>
        <Text style={styles.label}>{modes.length > 0 ? 'Paid through' : 'How it was paid'}</Text>
        <FilterChips options={methods.map((name) => ({ value: name, label: name }))} value={method} onChange={(name) => (form.locked ? undefined : setMethod(name))} />
        {modes.length > 0 ? null : <Input placeholder="Or type it" value={methods.includes(form.values.method) ? '' : form.values.method} editable={!form.locked} onChangeText={setMethod} accessibilityLabel="Payment method" />}
        {account ? <Muted>{account}</Muted> : null}
      </MarkedGroup>
      <TextField label="Reference" {...form.field('reference')} placeholder="UTR, cheque or transaction number" maxLength={100} />
      <TextField label="Note" {...form.field('remarks')} multiline maxLength={500} />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  bill: { marginBottom: spacing.base },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  note: { textAlign: 'center', fontSize: typography.size.sm },
});
