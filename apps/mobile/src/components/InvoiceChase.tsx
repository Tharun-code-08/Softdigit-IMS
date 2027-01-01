import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppModal } from '@/components/AppModal';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, Input, Muted, Subtitle } from '@/components/ui';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { confirmWithoutEinvoice } from '@/components/EinvoiceNotice';
import type { EinvoiceSummary } from '@/lib/einvoice';
import { showToast } from '@/components/Toast';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { canAskForPayment, canEmailInvoice, chaseAccess, invoicePdfUrl, requestBody, requestProblem, type RequestForm } from '@/lib/invoice-chase';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOnline } from '@/lib/network';
import { idempotencyHeaders } from '@/lib/save-once';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

const OFFLINE = 'You’re offline. Nothing was sent.';

/**
 * Chasing an invoice's payment (mobile roadmap 2.3, O3): the server emails the invoice with its PDF,
 * or a payment request; the phone shares the invoice PDF (WhatsApp is how most shops chase).
 */
export function InvoiceChase({
  invoice,
  balance,
}: {
  invoice: { id: string; invoiceNumber: string; status: string; customer?: { email?: string | null } | null; einvoice?: EinvoiceSummary | null };
  balance: number;
}) {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const access = chaseAccess(config.data?.modules, (p) => hasPermission(user, p));
  const [asking, setAsking] = useState(false);
  const email = useMutation({
    mutationFn: async () => {
      if (!isOnline()) throw new Error(OFFLINE);
      await api.post(`/invoices/${invoice.id}/send`);
    },
  });
  const pdf = invoicePdfUrl(invoice.id);
  const checkEinvoice = () => confirmWithoutEinvoice(invoice.einvoice);
  const sendEmail = async () => {
    if (!(await checkEinvoice())) return;
    email.mutate(undefined, {
      onSuccess: () => showToast('Invoice emailed to the customer'),
      onError: (err) => showToast(getApiErrorMessage(err, 'The invoice was not emailed.'), 'error'),
    });
  };

  return (
    <View style={styles.actions}>
      {/* The server sends it to the customer's own address: with none there is nothing to press. */}
      {access.email && !readOnly && canEmailInvoice(invoice.status) && invoice.customer?.email?.trim() ? (
        <Button label="Email invoice" icon="mail-outline" variant="secondary" loading={email.isPending} onPress={() => void sendEmail()} />
      ) : null}
      {access.request && !readOnly && canAskForPayment(invoice.status, balance) ? <Button label="Ask for payment" icon="notifications-outline" variant="secondary" onPress={() => setAsking(true)} /> : null}
      {pdf && canEmailInvoice(invoice.status) ? <PdfDownloadButton url={pdf} filename={`${invoice.invoiceNumber}.pdf`} label="Share invoice PDF" before={checkEinvoice} /> : null}
      <AskForPaymentSheet open={asking} invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} balance={balance} onClose={() => setAsking(false)} />
    </View>
  );
}

const EMPTY_REQUEST: RequestForm = { amount: '', recipient: '', message: '' };

function AskForPaymentSheet({ open, invoiceId, invoiceNumber, balance, onClose }: { open: boolean; invoiceId: string; invoiceNumber: string; balance: number; onClose: () => void }) {
  const [form, setForm] = useState<RequestForm>(EMPTY_REQUEST);
  const [problem, setProblem] = useState<string | null>(null);
  // Asked once: a repeat of the key does not mail the customer twice.
  const save = useSaveOnce<Record<string, unknown>, unknown>({
    form: `payment-request:${invoiceId}`,
    quiet: true,
    send: (body, key) => api.post('/accounting/payment-requests', body, { headers: idempotencyHeaders(key) }),
    onSaved: () => {
      showToast('Payment request emailed');
      setForm(EMPTY_REQUEST);
      onClose();
    },
  });

  // The invoice stays open: the next request is a new one.
  useEffect(() => {
    if (save.phase === 'saved') save.again();
  }, [save.phase, save.again]);

  // A request from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!save.unknown) return;
    const sent = save.unknown.body;
    setForm({ amount: sent.amount === undefined ? '' : String(sent.amount), recipient: String(sent.recipient ?? ''), message: String(sent.message ?? '') });
  }, [save.unknown]);

  const set = (patch: Partial<RequestForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setProblem(null);
    save.clearRefusal();
  };

  function submit() {
    const found = requestProblem(form, balance);
    if (found) return setProblem(found);
    void save.submit(requestBody(invoiceId, form));
  }

  return (
    <AppModal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View style={styles.card}>
          <Subtitle>{`Ask for payment · ${invoiceNumber}`}</Subtitle>
          <Muted>The customer gets an email asking them to pay. Leave the amount empty for the full balance.</Muted>
          <Input label="Amount" placeholder={balance.toFixed(2)} value={form.amount} editable={!save.locked} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" />
          <Input label="Email" placeholder="The customer’s email" value={form.recipient} editable={!save.locked} onChangeText={(v) => set({ recipient: v })} keyboardType="email-address" autoCapitalize="none" />
          <Input label="Message" placeholder="Optional" value={form.message} editable={!save.locked} onChangeText={(v) => set({ message: v })} multiline maxLength={1000} />
          {problem ? <Text style={styles.error} accessibilityRole="alert">{problem}</Text> : null}
          <SaveFooter
            save={save}
            what="payment request"
            label="Send"
            onSave={submit}
            onStartOver={() => {
              setForm(EMPTY_REQUEST);
              setProblem(null);
            }}
          />
          <Button label={save.unknown ? 'Close' : 'Cancel'} variant="secondary" onPress={onClose} />
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  backdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: spacing.lg, gap: spacing.md },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
