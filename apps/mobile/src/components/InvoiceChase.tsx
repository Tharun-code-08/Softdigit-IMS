import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Button, Input, Muted, Subtitle } from '@/components/ui';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { showToast } from '@/components/Toast';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { canAskForPayment, canEmailInvoice, chaseAccess, invoicePdfUrl, requestBody, requestProblem, type RequestForm } from '@/lib/invoice-chase';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

const OFFLINE = 'You’re offline. Nothing was sent.';

/**
 * Chasing an invoice's payment (mobile roadmap 2.3, O3): the server emails the invoice with its PDF,
 * or a payment request; the phone shares the invoice PDF (WhatsApp is how most shops chase).
 */
export function InvoiceChase({ invoice, balance }: { invoice: { id: string; invoiceNumber: string; status: string }; balance: number }) {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const access = chaseAccess(config.data?.modules, (p) => hasPermission(user, p));
  const [asking, setAsking] = useState(false);
  const email = useMutation({
    mutationFn: async () => {
      if (!isOnline()) throw new Error(OFFLINE);
      await api.post(`/invoices/${invoice.id}/send`);
    },
  });
  const pdf = invoicePdfUrl(invoice.id);

  return (
    <View style={styles.actions}>
      {access.email && canEmailInvoice(invoice.status) ? (
        <Button
          label="Email invoice"
          icon="mail-outline"
          variant="secondary"
          loading={email.isPending}
          onPress={() =>
            email.mutate(undefined, {
              onSuccess: () => showToast('Invoice emailed to the customer'),
              onError: (err) => showToast(getApiErrorMessage(err, 'The invoice was not emailed.')),
            })
          }
        />
      ) : null}
      {access.request && canAskForPayment(invoice.status, balance) ? <Button label="Ask for payment" icon="notifications-outline" variant="secondary" onPress={() => setAsking(true)} /> : null}
      {pdf && canEmailInvoice(invoice.status) ? <PdfDownloadButton url={pdf} filename={`${invoice.invoiceNumber}.pdf`} label="Share invoice PDF" /> : null}
      <AskForPaymentSheet open={asking} invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} balance={balance} onClose={() => setAsking(false)} />
    </View>
  );
}

function AskForPaymentSheet({ open, invoiceId, invoiceNumber, balance, onClose }: { open: boolean; invoiceId: string; invoiceNumber: string; balance: number; onClose: () => void }) {
  const [form, setForm] = useState<RequestForm>({ amount: '', recipient: '', message: '' });
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: async () => {
      if (!isOnline()) throw new Error(OFFLINE);
      await api.post('/accounting/payment-requests', requestBody(invoiceId, form));
    },
  });
  const set = (patch: Partial<RequestForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (error) setError(null);
  };

  function submit() {
    const problem = requestProblem(form, balance);
    if (problem) return setError(problem);
    send.mutate(undefined, {
      onSuccess: () => {
        showToast('Payment request emailed');
        setForm({ amount: '', recipient: '', message: '' });
        onClose();
      },
      onError: (err) => setError(getApiErrorMessage(err, 'The request was not sent.')),
    });
  }

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View style={styles.card}>
          <Subtitle>{`Ask for payment · ${invoiceNumber}`}</Subtitle>
          <Muted>The customer gets an email asking them to pay. Leave the amount empty for the full balance.</Muted>
          <Input label="Amount" placeholder={balance.toFixed(2)} value={form.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" />
          <Input label="Email" placeholder="The customer’s email" value={form.recipient} onChangeText={(v) => set({ recipient: v })} keyboardType="email-address" autoCapitalize="none" />
          <Input label="Message" placeholder="Optional" value={form.message} onChangeText={(v) => set({ message: v })} multiline maxLength={1000} />
          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          <View style={styles.row}>
            <View style={styles.flex}><Button label="Cancel" variant="secondary" fullWidth onPress={onClose} /></View>
            <View style={styles.flex}><Button label="Send" fullWidth loading={send.isPending} onPress={submit} /></View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  backdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: spacing.lg, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
