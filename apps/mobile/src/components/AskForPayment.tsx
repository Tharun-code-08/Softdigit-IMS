import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api/client';
import { TextField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { SheetText } from '@/components/kit/Sheet';
import { SaveFooter } from '@/components/SaveFooter';
import { Button } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import type { Invoice } from '@/hooks/use-invoices';
import { unwrapData } from '@/lib/envelope';
import { formatMoney } from '@/lib/format';
import { emptyRequest, MESSAGE_MOST, requestBody, requestForm, requestProblems, type RequestBody, type RequestForm } from '@/lib/invoice-chase';
import { idempotencyHeaders } from '@/lib/save-once';
import { spacing } from '@/theme';

/** Only what was asked for: the customer is mailed once for each key. */
const postRequest = async (body: RequestBody, key: string): Promise<{ id: string }> => unwrapData<{ id: string }>((await api.post('/accounting/payment-requests', body, { headers: idempotencyHeaders(key) })).data);

/** An email to the customer that asks them to pay a bill, or a part of it. It is there only while the window is open. */
export function AskForPayment({ bill, onClose }: { bill: Pick<Invoice, 'id' | 'invoiceNumber' | 'balance' | 'currency' | 'customer'>; onClose: () => void }) {
  const { id, invoiceNumber, balance, currency, customer } = bill;
  const email = customer?.email?.trim();
  const isSent = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const form = useCreateForm<RequestForm, RequestBody, { id: string }>({
    form: `payment-request:${id}`,
    keepsDraft: false,
    start: emptyRequest,
    send: postRequest,
    shownFrom: requestForm,
    what: 'payment request',
    saved: () => 'Payment request emailed',
    onSaved: () => {
      if (isSent.current) onClose();
      // The end of an earlier visit: nobody has asked for another one yet.
      else setNote('The request of your last visit was emailed. Send another one only to ask once more.');
    },
  });

  async function send() {
    const wrong = requestProblems(form.values, { balance, email });
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    isSent.current = true;
    await form.submit(requestBody(id, form.values));
  }

  return (
    <FormSheet
      title={`Ask for payment of ${invoiceNumber}`}
      form={form}
      endIsNew={note ?? false}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          <SaveFooter {...form.foot} label="Send" onSave={() => void send()} />
          <Button label="Back" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending} />
        </View>
      }
    >
      <SheetText>The customer gets an email that asks them to pay.</SheetText>
      <TextField label="Amount" {...form.field('amount')} keyboardType="decimal-pad" placeholder={balance.toFixed(2)} hint={`Left empty: all that is open, ${formatMoney(balance, currency)}.`} />
      <TextField label={email ? 'Email' : 'Email *'} {...form.field('recipient')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} hint={email ? `Left empty: ${email}.` : 'This customer has none yet.'} />
      <TextField label="Message" {...form.field('message')} placeholder="Optional" multiline maxLength={MESSAGE_MOST} />
      {note ? <SheetText tone="info">{note}</SheetText> : null}
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
