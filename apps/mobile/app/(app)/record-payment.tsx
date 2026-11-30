import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Input, Muted, Screen } from '@/components/ui';
import { FilterChips } from '@/components/FilterChips';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { showToast } from '@/components/Toast';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useEmailReceipt, usePaymentModes, useRecordPayment } from '@/hooks/use-record-payment';
import { useMoney } from '@/hooks/use-party-money';
import { emptyForm, isUntouched, paymentNumber, paymentPdfUrl, paymentProblem, QUICK_METHODS, type PaymentForm, type PaymentSide } from '@/lib/payment-form';
import { newIdempotencyKey } from '@/lib/idempotency';
import { getApiErrorMessage } from '@/lib/api-error';
import { todayString } from '@/lib/periods';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * Receive a customer's payment against one invoice, or pay one supplier bill (mobile roadmap 2.3).
 * The open amount shown is the server's; the server checks the amount again, records the payment
 * once per idempotency key, and asks "Confirm it's you" through the API client. Online only.
 */
export default function RecordPaymentScreen() {
  const params = useLocalSearchParams<{ side?: string; docId?: string; number?: string; party?: string; balance?: string }>();
  const side: PaymentSide = params.side === 'supplier' ? 'supplier' : 'customer';
  const docId = params.docId ?? '';
  const balance = Number(params.balance ?? 0);
  const userId = useAuthStore((s) => s.user?.id);
  const money = useMoney();
  const today = todayString();
  const start = useMemo(() => emptyForm(today, newIdempotencyKey(), balance), [today, balance]);
  const [form, setForm] = useState<PaymentForm>(start);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  const modes = usePaymentModes(side).data ?? [];
  const record = useRecordPayment(side);
  const emailReceipt = useEmailReceipt();
  const draft = useFormDraft<PaymentForm>({
    key: userId && docId && !saved ? `record-payment:${userId}:${side}:${docId}` : null,
    value: form,
    isEmpty: (f) => isUntouched(f, start),
    restore: (f) => setForm(f),
  });

  const set = (patch: Partial<PaymentForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (error) setError(null);
  };

  async function submit() {
    const problem = paymentProblem(form, balance, today);
    if (problem) return setError(problem);
    try {
      const result = await record.mutateAsync({ documentId: docId, form });
      await draft.clear();
      setSaved(result);
    } catch (err) {
      setError(getApiErrorMessage(err, 'The payment was not recorded. Try again.'));
    }
  }

  const title = side === 'customer' ? 'Receive payment' : 'Pay supplier';
  const methodChoices = modes.length ? modes.map((m) => m.name) : QUICK_METHODS;

  if (saved) {
    const id = typeof saved.id === 'string' ? saved.id : '';
    const pdf = paymentPdfUrl(side, id);
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Payment recorded' }} />
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.done}>
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
            <Text style={styles.doneTitle} accessibilityRole="header">Payment recorded</Text>
            <Text style={styles.big}>{money(Number(saved.amount ?? form.amount))}</Text>
            <Muted>{`${paymentNumber(saved)} · ${params.number ?? ''}${params.party ? ` · ${params.party}` : ''}`}</Muted>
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
                  onError: (err) => showToast(getApiErrorMessage(err, 'The receipt was not emailed.')),
                })
              }
            />
          ) : null}
          {pdf ? <PdfDownloadButton url={pdf} filename={`${paymentNumber(saved)}.pdf`} label={side === 'customer' ? 'Share receipt PDF' : 'Share payment PDF'} /> : null}
          <Button label="Done" size="lg" onPress={() => router.back()} />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Card style={styles.card}>
          <Muted style={styles.caption}>{side === 'customer' ? 'Invoice' : 'Bill'}</Muted>
          <Text style={styles.docTitle}>{params.number ?? ''}</Text>
          {params.party ? <Muted>{params.party}</Muted> : null}
          <View style={styles.row}>
            <Muted>Open</Muted>
            <Text style={styles.open}>{money(balance)}</Text>
          </View>
        </Card>
        {draft.restored ? <Muted style={styles.note}>Your unsaved entry was kept. Check it before saving.</Muted> : null}

        <Input label="Amount" value={form.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" accessibilityLabel="Amount" testID="payment-amount" />
        <Input label="Date" placeholder="YYYY-MM-DD" value={form.date} onChangeText={(v) => set({ date: v })} keyboardType="numbers-and-punctuation" maxLength={10} />
        <View style={styles.group}>
          <Text style={styles.label}>{modes.length ? 'Paid through' : 'How it was paid'}</Text>
          <FilterChips options={methodChoices.map((m) => ({ value: m, label: m }))} value={form.method} onChange={(v) => set({ method: v === form.method ? '' : v })} />
          {!modes.length ? <Input placeholder="Or type it" value={methodChoices.includes(form.method) ? '' : form.method} onChangeText={(v) => set({ method: v })} accessibilityLabel="Payment method" /> : null}
        </View>
        <Input label="Reference" placeholder="UTR, cheque or transaction number" value={form.reference} onChangeText={(v) => set({ reference: v })} maxLength={100} />
        <Input label="Note" value={form.remarks} onChangeText={(v) => set({ remarks: v })} multiline maxLength={500} />

        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Button label="Save payment" size="lg" loading={record.isPending} onPress={() => void submit()} />
        <Muted style={styles.note}>You’ll be asked to confirm it’s you.</Muted>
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
