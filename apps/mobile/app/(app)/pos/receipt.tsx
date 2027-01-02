import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { DetailField } from '@/components/DetailField';
import { confirmWithoutEinvoice, EinvoiceNoticeCard } from '@/components/EinvoiceNotice';
import { NotUpToDate, Section, Statuses, Words } from '@/components/kit/Parts';
import { StepNotes } from '@/components/kit/StepNotes';
import { RefusalText } from '@/components/RefusalText';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { useActions } from '@/hooks/use-actions';
import { emailInvoice, invoiceStatuses, readInvoice, useInvoice, type Invoice } from '@/hooks/use-invoices';
import { usePaper, type PaperHandle } from '@/hooks/use-paper';
import { useStep } from '@/hooks/use-step';
import { paperVersion } from '@/lib/einvoice';
import { describeError } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { INVOICE_ACTIONS } from '@/lib/kit/actions/invoice';
import { paperOf, whatsAppOf, type HandOverKind } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { methodLabel } from '@/lib/pos/till';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { invoiceKeys } from '@/lib/query-keys';
import { RECEIPT_WORDS } from '@/lib/till-words';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * After a till sale: its number, the change, and the receipt to print, send or share. Printing and the next sale stand at the thumb, and the
 * change is said before the bill has been read, and also when it cannot be. `from=list`: a bill of earlier is looked at, and nothing was just sold.
 */
export default function ReceiptScreen() {
  const { invoiceId = '', change = '', from } = useLocalSearchParams<{ invoiceId?: string; change?: string; from?: string }>();
  const isFromList = from === 'list';
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useInvoice(invoiceId);
  const bill = query.data;
  const step = useStep<Invoice>({ record: bill, reread: () => rereadRecord(queryClient, invoiceKeys.detail(invoiceId), () => readInvoice(invoiceId)) });
  const email = useActions(INVOICE_ACTIONS, bill).rest.find(({ id }) => id === 'email');

  const paper = (kind: HandOverKind) =>
    bill ? paperOf(kind, { id: bill.id, number: bill.invoiceNumber, status: bill.status, version: paperVersion(bill) }, (permission) => hasPermission(user, permission)) : null;
  const [receipt, invoice] = [paper('pos-bill'), paper('invoice')];
  const slip = usePaper(receipt);
  const pdf = usePaper(invoice);
  const isBusy = slip.busy !== null || pdf.busy !== null || step.busy !== null;
  const problem = slip.problem ?? pdf.problem;

  async function hand(one: PaperHandle, way: 'print' | 'share') {
    slip.forgetProblem();
    pdf.forgetProblem();
    if (await confirmWithoutEinvoice(bill?.einvoice)) await one[way]();
  }
  const sendEmail = (one: Invoice) => email?.step && void step.take(one, { id: 'email', rules: email.step, send: (headers) => emailInvoice(one.id, headers) });

  const toGiveBack = Number(change || 0);
  const walkIn = bill?.customer?.customerCode === WALK_IN_CUSTOMER_CODE;
  const money = (value: number) => formatMoney(value, bill?.currency);
  // Only the server's bill says what was sold and for how much: a link brings the id alone.
  const number = bill?.invoiceNumber;
  const title = isFromList ? RECEIPT_WORDS.bill(number) : RECEIPT_WORDS.sold(number);
  // A void bill of earlier has nothing to print.
  const hasFoot = !isFromList || !bill || receipt !== null;
  return (
    <Screen
      footer={hasFoot ? (
        <>
          {problem ? <RefusalText refusal={{ message: problem, fields: {}, noAnswer: false }} /> : null}
          <StepNotes step={step} />
          <View style={styles.beside}>
            {receipt || !bill ? <View style={styles.half}><Button label={RECEIPT_WORDS.print} icon="print-outline" onPress={() => void hand(slip, 'print')} loading={slip.busy !== null} disabled={!bill || isBusy} /></View> : null}
            {isFromList ? null : <View style={styles.half}><Button label={RECEIPT_WORDS.newSale} icon="add" variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/pos' as Href))} /></View>}
          </View>
        </>
      ) : null}
    >
      {isFromList ? <Stack.Screen options={{ title: RECEIPT_WORDS.bill(undefined), headerBackVisible: true }} /> : null}
      <ScrollView contentContainerStyle={styles.page}>
        <NotUpToDate query={query} />
        <Card style={styles.done}>
          {isFromList ? null : <Ionicons name="checkmark-circle" size={48} color={colors.success} />}
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          {isFromList && bill ? <Statuses statuses={invoiceStatuses(bill)} /> : null}
          {bill ? <Text style={styles.total} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>{money(bill.totalValue)}</Text> : null}
          {toGiveBack > 0 ? <Text style={styles.change}>{RECEIPT_WORDS.change(money(toGiveBack))}</Text> : null}
        </Card>
        {bill ? (
          <>
            {invoice ? <EinvoiceNoticeCard einvoice={bill.einvoice} /> : null}
            <Section>
              <DetailField label={RECEIPT_WORDS.customer} value={bill.walkInName ?? bill.customer?.customerName} />
              {bill.walkInPhone ? <DetailField label={RECEIPT_WORDS.mobile} value={bill.walkInPhone} /> : null}
              {bill.payments.filter(({ reversed }) => !reversed).map((payment) => (
                <DetailField key={payment.id} label={[payment.method ? methodLabel(payment.method) : RECEIPT_WORDS.payment, payment.reference].filter(Boolean).join(' · ')} value={money(payment.amount)} />
              ))}
              {bill.creditedValue ? <DetailField label={RECEIPT_WORDS.credited} value={money(bill.creditedValue)} /> : null}
            </Section>
            {/* The shop may send till bills by itself: the history says so before anyone sends a second one. */}
            {whatsAppOf('pos-bill', bill.status) ? (
              <WhatsAppSend kind="pos-bill" documentId={bill.id} customerId={walkIn ? null : (bill.customer?.id ?? null)} walkIn={walkIn} walkInPhone={bill.walkInPhone} before={() => confirmWithoutEinvoice(bill.einvoice)} />
            ) : null}
            <View style={styles.more}>
              {invoice ? <Button label={RECEIPT_WORDS.sharePdf} icon="share-social-outline" variant="secondary" onPress={() => void hand(pdf, 'share')} loading={pdf.busy !== null} disabled={isBusy} /> : null}
              {email ? <Button label={email.label} icon={email.icon} variant="secondary" onPress={() => sendEmail(bill)} loading={step.busy !== null} disabled={isBusy} /> : null}
              <Button label={RECEIPT_WORDS.open} variant="ghost" onPress={() => router.push(`/invoices/${bill.id}` as Href)} />
            </View>
          </>
        ) : query.isError ? (
          <Section warning>
            <Words tone="strong">{isFromList ? RECEIPT_WORDS.notLoaded : RECEIPT_WORDS.savedNotLoaded}</Words>
            <Words>{describeError(query.error).message}</Words>
            <Button label={RECEIPT_WORDS.tryAgain} variant="secondary" onPress={() => void query.refetch()} loading={query.isFetching} />
          </Section>
        ) : <Muted>{RECEIPT_WORDS.loading}</Muted>}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: spacing.md, paddingBottom: spacing.xl },
  done: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg, marginBottom: 0 },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text, textAlign: 'center' },
  // On one line: a large amount would break within its number.
  total: { alignSelf: 'stretch', fontSize: typography.size['3xl'], fontWeight: '700', color: colors.text, textAlign: 'center' },
  change: { fontSize: typography.size.lg, color: colors.text, textAlign: 'center' },
  more: { gap: spacing.xs },
  beside: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // Two of them stand beside each other, as far as their words allow.
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
});
