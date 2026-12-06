import { ScrollView, StyleSheet, Text } from 'react-native';
import { methodLabel } from '@/lib/pos/till';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { DetailField } from '@/components/DetailField';
import { InvoiceChase } from '@/components/InvoiceChase';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useInvoice } from '@/hooks/use-master-data';
import { formatMoney } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/** After a till sale (mobile 3.1, S1): the invoice number, the change, and the receipt to share or email. */
export default function ReceiptScreen() {
  const params = useLocalSearchParams<{ invoiceId?: string; number?: string; total?: string; change?: string }>();
  const invoiceId = params.invoiceId ?? '';
  const invoice = useInvoice(invoiceId).data;
  const change = params.change ? Number(params.change) : null;

  return (
    <Screen>
      <ScrollView>
        <Card style={styles.done}>
          <Ionicons name="checkmark-circle" size={48} color={colors.success} />
          <Text style={styles.title}>{`Sale ${params.number ?? ''} complete`}</Text>
          <Text style={styles.total}>{formatMoney(Number(params.total ?? 0))}</Text>
          {change !== null && change > 0 ? <Text style={styles.change}>{`Change to give: ${formatMoney(change)}`}</Text> : null}
        </Card>
        {invoice ? (
          <>
            <Card>
              <DetailField label="Customer" value={invoice.walkInName ?? invoice.customer?.customerName ?? '—'} />
              {invoice.walkInPhone ? <DetailField label="Mobile" value={invoice.walkInPhone} /> : null}
              {(invoice.payments ?? []).map((p) => (
                <DetailField key={p.id} label={p.method ? methodLabel(p.method) : 'Payment'} value={formatMoney(p.amount, invoice.currency)} />
              ))}
            </Card>
            <InvoiceChase invoice={{ id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status }} balance={0} />
          </>
        ) : (
          <Muted>Loading the receipt…</Muted>
        )}
        <Button label="New sale" icon="add" onPress={() => router.replace('/pos' as Href)} />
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
