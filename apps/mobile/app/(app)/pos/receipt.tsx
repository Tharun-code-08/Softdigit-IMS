import { ScrollView, StyleSheet, Text } from 'react-native';
import { methodLabel } from '@/lib/pos/till';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { DetailField } from '@/components/DetailField';
import { confirmWithoutEinvoice, EinvoiceNoticeCard } from '@/components/EinvoiceNotice';
import { InvoiceChase } from '@/components/InvoiceChase';
import { PrintReceiptButton } from '@/components/PrintReceiptButton';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useInvoicePayments } from '@/hooks/use-invoice-payments';
import { useInvoice } from '@/hooks/use-master-data';
import { formatMoney } from '@/lib/format';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { colors, spacing, typography } from '@/theme';

/** After a till sale: the invoice number, the change, and the receipt to print, send or share. */
export default function ReceiptScreen() {
  const params = useLocalSearchParams<{ invoiceId?: string; change?: string }>();
  const invoiceId = params.invoiceId ?? '';
  const invoice = useInvoice(invoiceId).data;
  const payments = useInvoicePayments(invoiceId).data ?? [];
  const change = params.change ? Number(params.change) : null;
  // Only the server's bill says what was sold and for how much: a link brings the id alone.
  const number = invoice?.invoiceNumber ?? '';
  const total = invoice?.totalValue;
  const walkIn = invoice?.customer?.customerCode === WALK_IN_CUSTOMER_CODE;

  return (
    <Screen>
      <ScrollView>
        <Card style={styles.done}>
          <Ionicons name="checkmark-circle" size={48} color={colors.success} />
          <Text style={styles.title}>{number ? `Sale ${number} complete` : 'Sale complete'}</Text>
          {total !== undefined ? <Text style={styles.total}>{formatMoney(total, invoice?.currency)}</Text> : null}
          {change !== null && change > 0 ? <Text style={styles.change}>{`Change to give: ${formatMoney(change, invoice?.currency)}`}</Text> : null}
        </Card>
        {invoice ? (
          <>
            <EinvoiceNoticeCard einvoice={invoice.einvoice} />
            <Card>
              <DetailField label="Customer" value={invoice.walkInName ?? invoice.customer?.customerName ?? '—'} />
              {invoice.walkInPhone ? <DetailField label="Mobile" value={invoice.walkInPhone} /> : null}
              {payments
                .filter((p) => !p.reversed)
                .map((p) => (
                  <DetailField key={p.id} label={[p.method ? methodLabel(p.method) : 'Payment', p.reference].filter(Boolean).join(' · ')} value={formatMoney(p.amount, invoice.currency)} />
                ))}
            </Card>
            <PrintReceiptButton invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} variant="primary" before={() => confirmWithoutEinvoice(invoice.einvoice)} />
            {/* The shop may send till bills by itself: the history says so before anyone sends a second one. */}
            <WhatsAppSend
              kind="pos-bill"
              documentId={invoice.id}
              customerId={walkIn ? null : (invoice.customer?.id ?? null)}
              walkIn={walkIn}
              walkInPhone={invoice.walkInPhone}
              before={() => confirmWithoutEinvoice(invoice.einvoice)}
            />
            <InvoiceChase invoice={invoice} balance={0} />
          </>
        ) : (
          <Muted>Loading the receipt…</Muted>
        )}
        <Button label="New sale" icon="add" onPress={() => (router.canGoBack() ? router.back() : router.replace('/pos' as Href))} />
        {invoiceId ? <Button label="Open the invoice" variant="ghost" onPress={() => router.push(`/invoices/${invoiceId}` as Href)} /> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  done: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  total: { fontSize: 28, fontWeight: '700', color: colors.text },
  change: { fontSize: typography.size.lg, color: colors.text },
});
