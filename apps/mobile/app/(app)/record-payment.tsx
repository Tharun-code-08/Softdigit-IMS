import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Input, Muted, Screen } from '@/components/ui';
import { DateField } from '@/components/DateField';
import { FilterChips } from '@/components/FilterChips';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { showToast } from '@/components/Toast';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { useFormDraft } from '@/hooks/use-form-draft';
import { invoiceBalance, useInvoice } from '@/hooks/use-master-data';
import { fetchPayment, postPayment, useEmailReceipt, usePaymentModes, useRefreshMoney } from '@/hooks/use-record-payment';
import { useSaveOnce } from '@/hooks/use-save-once';
import { billSupplierName, billToPay, useSupplierBill } from '@/hooks/use-supplier-bills';
import { useMoney } from '@/hooks/use-party-money';
import {
  accountText,
  effectiveMethod,
  emptyForm,
  formFromBody,
  isUntouched,
  parseAmount,
  paymentBody,
  paymentFieldProblems,
  paymentNumber,
  paymentPdfUrl,
  paymentProblems,
  QUICK_METHODS,
  type PaymentForm,
  type PaymentProblems,
  type PaymentSide,
} from '@/lib/payment-form';
import { getApiErrorMessage } from '@/lib/api-error';
import { haptics } from '@/lib/haptics';
import { formatDate } from '@/lib/format';
import { todayString } from '@/lib/periods';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * Receive a customer's payment against one invoice, or pay one supplier bill (mobile roadmap 2.3).
 * The number, party and open amount shown are the server's; the server checks the amount again,
 * records the payment once per save key, and asks "Confirm it's you" through the API client. Online only.
 */
export default function RecordPaymentScreen() {
  const params = useLocalSearchParams<{ side?: string; docId?: string }>();
  const side: PaymentSide = params.side === 'supplier' ? 'supplier' : 'customer';
  const docId = params.docId ?? '';
  // Read by id: a link says which document, never what it is called or what is owed on it.
  const invoiceQuery = useInvoice(side === 'customer' ? docId : '');
  const billQuery = useSupplierBill(side === 'supplier' ? docId : '');
  const invoice = invoiceQuery.data;
  const bill = billQuery.data;
  const doc =
    side === 'customer'
      ? invoice
        ? { number: invoice.invoiceNumber, party: invoice.customer?.customerName ?? '', open: invoiceBalance(invoice) }
        : null
      : bill
        ? { number: bill.billNumber, party: billSupplierName(bill), open: billToPay(bill) }
        : null;
  const docQuery = side === 'customer' ? invoiceQuery : billQuery;
  const balance = doc?.open ?? 0;
  const userId = useAuthStore((s) => s.user?.id);
  const money = useMoney();
  const today = todayString();
  const start = useMemo(() => emptyForm(today, balance), [today, balance]);
  const [form, setForm] = useState<PaymentForm>(start);
  const [problems, setProblems] = useState<PaymentProblems>({});
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  const sentAmount = useRef<number | null>(null);
  /** When the payment just found was sent on an earlier visit. */
  const [earlier, setEarlier] = useState<number | null>(null);
  const modesQuery = usePaymentModes(side);
  const modes = modesQuery.data ?? [];
  const refreshMoney = useRefreshMoney();
  const emailReceipt = useEmailReceipt();

  const save = useSaveOnce<Record<string, unknown>, Record<string, unknown>>({
    form: docId ? `payment:${side}:${docId}` : null,
    send: (body, key) => postPayment(side, body, key),
    onSaved: async (result) => {
      void refreshMoney();
      await draft.clear();
      if (result.via === 'send') return setSaved(result.result);
      setEarlier(result.earlierSince ?? null);
      // Found by asking: show it at once, then with the server's own number.
      setSaved({ id: result.id, amount: sentAmount.current });
      const payment = await fetchPayment(side, result.id).catch(() => null);
      if (payment) setSaved(payment);
    },
  });

  const draft = useFormDraft<PaymentForm>({
    key: userId && docId && !saved ? `record-payment:${userId}:${side}:${docId}` : null,
    value: form,
    isEmpty: (f) => isUntouched(f, start),
    restore: (f) => {
      setForm({ ...start, ...f });
      // A draft of an earlier build kept its own key, which may already have been sent.
      save.adoptKey((f as { idempotencyKey?: unknown }).idempotencyKey);
    },
  });

  // The amount starts as what is open, once the server has said it.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !doc || !draft.ready || save.locked) return;
    prefilled.current = true;
    if (!draft.restored) setForm((f) => (f.amount ? f : { ...f, amount: emptyForm(today, doc.open).amount }));
  }, [doc, draft.ready, draft.restored, save.locked, today]);

  // While the end of a save is not known, the form shows exactly what was sent.
  const sent = save.unknown ? formFromBody(save.unknown.body) : null;
  const shown = sent ?? form;
  // Every payment has a method: the one chosen, else cash.
  const method = effectiveMethod(shown.method, modes);
  const account = accountText(method, modes);
  useEffect(() => {
    if (!save.unknown) return;
    const restored = formFromBody(save.unknown.body);
    setForm(restored);
    sentAmount.current = parseAmount(restored.amount);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const set = (patch: Partial<PaymentForm>) => {
    if (save.locked) return;
    setForm((f) => ({ ...f, ...patch }));
    setProblems((p) => {
      const next = { ...p };
      for (const field of Object.keys(patch) as (keyof PaymentForm)[]) delete next[field];
      return next;
    });
    save.clearRefusal();
  };

  async function submit() {
    const filled = { ...form, method };
    const found = paymentProblems(filled, balance, today);
    setProblems(found);
    if (Object.keys(found).length) return haptics.error();
    sentAmount.current = parseAmount(filled.amount);
    await save.submit(paymentBody(side, docId, filled));
  }

  /** The next payment against the same document, for what is open now. */
  function another(): void {
    setSaved(null);
    setEarlier(null);
    setProblems({});
    setForm(emptyForm(today, balance));
    save.again();
  }

  /** After "Start a new one": nothing of that payment stays to be sent by one tap, and what is open is read again. */
  async function startOver(): Promise<void> {
    // The open amount is not filled in again: the one on screen may be from before that payment.
    prefilled.current = true;
    sentAmount.current = null;
    setProblems({});
    await draft.clear();
    setForm(emptyForm(today));
    void refreshMoney();
  }

  const title = side === 'customer' ? 'Receive payment' : 'Pay supplier';
  const methodChoices = modes.length ? modes.map((m) => m.name) : QUICK_METHODS;
  const wrong: PaymentProblems = { ...paymentFieldProblems(save.refusal?.fields ?? {}), ...problems };
  const message = save.refusal?.message ?? Object.values(problems)[0] ?? null;

  if (saved) {
    const id = typeof saved.id === 'string' ? saved.id : '';
    const pdf = paymentPdfUrl(side, id);
    const walkIn = invoice?.customer?.customerCode === WALK_IN_CUSTOMER_CODE;
    return (
      <Screen
        footer={
          <>
            <Button label="Done" size="lg" onPress={() => router.back()} />
            {earlier !== null && balance > 0 && !docQuery.isFetching ? <Button label="Record another payment" variant="secondary" onPress={another} /> : null}
          </>
        }
      >
        <Stack.Screen options={{ title: 'Payment recorded' }} />
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.done}>
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
            <Text style={styles.doneTitle} accessibilityRole="header">{earlier !== null ? 'Your earlier payment was saved' : 'Payment recorded'}</Text>
            <Text style={styles.big}>{money(Number(saved.amount ?? parseAmount(form.amount)))}</Text>
            <Muted>{`${paymentNumber(saved)}${doc ? ` · ${doc.number}${doc.party ? ` · ${doc.party}` : ''}` : ''}`}</Muted>
            {earlier !== null ? <Muted>{`Sent on ${formatDate(earlier)}. A further payment is recorded separately.`}</Muted> : null}
          </View>
          {side === 'customer' && id ? (
            <Button
              label="Email receipt"
              icon="mail-outline"
              variant="secondary"
              loading={emailReceipt.isPending}
              onPress={() =>
                emailReceipt.mutate(id, {
                  onSuccess: () => showToast('Receipt emailed to the customer'),
                  onError: (err) => showToast(getApiErrorMessage(err, 'The receipt was not emailed.'), 'error'),
                })
              }
            />
          ) : null}
          {pdf ? <PdfDownloadButton url={pdf} filename={`${paymentNumber(saved)}.pdf`} label={side === 'customer' ? 'Share receipt PDF' : 'Share payment PDF'} /> : null}
          {/* The customer's receipt only. A walk-in buyer with no number on the bill cannot be reached. */}
          {side === 'customer' && id && invoice ? (
            <WhatsAppSend kind="payment" documentId={id} customerId={walkIn ? null : (invoice.customer?.id ?? null)} walkIn={walkIn} sendable={!walkIn || !!invoice.walkInPhone} />
          ) : null}
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : null}
          {save.unknown ? (
            <UnknownSavePanel save={save} what="payment" onStartOver={startOver} />
          ) : (
            <>
              <Button label="Save payment" size="lg" loading={save.busy} disabled={!save.ready || !draft.ready || modesQuery.isLoading || !doc} onPress={() => void submit()} />
              <Muted style={styles.note}>You’ll be asked to confirm it’s you.</Muted>
            </>
          )}
        </>
      }
    >
      <Stack.Screen options={{ title }} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Card style={styles.card}>
          <Muted style={styles.caption}>{side === 'customer' ? 'Invoice' : 'Bill'}</Muted>
          {doc ? (
            <>
              <Text style={styles.docTitle}>{doc.number}</Text>
              {doc.party ? <Muted>{doc.party}</Muted> : null}
              <View style={styles.row}>
                <Muted>Open</Muted>
                <Text style={styles.open}>{money(balance)}</Text>
              </View>
            </>
          ) : docQuery.isError ? (
            <>
              <Muted>{getApiErrorMessage(docQuery.error, 'Could not load what is open.')}</Muted>
              <Button label="Try again" variant="ghost" size="sm" onPress={() => void docQuery.refetch()} />
            </>
          ) : (
            <Muted>Loading…</Muted>
          )}
        </Card>
        {draft.restored && !save.unknown ? <Muted style={styles.note}>Your unsaved entry was kept. Check it before saving.</Muted> : null}

        <Input label="Amount" value={shown.amount} editable={!save.locked} error={wrong.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" accessibilityLabel="Amount" testID="payment-amount" />
        <DateField label="Date" value={shown.date} error={wrong.date} onChange={(v) => set({ date: v })} />
        <View style={styles.group}>
          <Text style={styles.label}>{modes.length ? 'Paid through' : 'How it was paid'}</Text>
          <FilterChips options={methodChoices.map((m) => ({ value: m, label: m }))} value={method} onChange={(v) => set({ method: v })} />
          {!modes.length ? <Input placeholder="Or type it" value={methodChoices.includes(shown.method) ? '' : shown.method} editable={!save.locked} onChangeText={(v) => set({ method: v })} accessibilityLabel="Payment method" /> : null}
          {account ? <Muted>{account}</Muted> : null}
          {wrong.method ? <Text style={styles.error} accessibilityLiveRegion="polite">{wrong.method}</Text> : null}
        </View>
        <Input label="Reference" placeholder="UTR, cheque or transaction number" value={shown.reference} editable={!save.locked} error={wrong.reference} onChangeText={(v) => set({ reference: v })} maxLength={100} />
        <Input label="Note" value={shown.remarks} editable={!save.locked} error={wrong.remarks} onChangeText={(v) => set({ remarks: v })} multiline maxLength={500} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  card: { gap: spacing.xs },
  caption: { fontSize: typography.size.sm, fontWeight: '600' },
  docTitle: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.xs },
  open: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  group: { gap: spacing.sm },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.text },
  error: { color: colors.dangerSolid, fontSize: 14 },
  note: { textAlign: 'center', fontSize: typography.size.sm },
  done: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.lg },
  doneTitle: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  big: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
});
