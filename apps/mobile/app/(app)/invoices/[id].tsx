import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge, Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useInvoicePayments } from '@/hooks/use-invoice-payments';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { invoiceBalance, invoiceLines, useInvoice } from '@/hooks/use-master-data';
import { useCanMakeEwayBill } from '@/hooks/use-eway-bills';
import { recordPaymentRoute, useCanRecordPayment } from '@/hooks/use-record-payment';
import { isPayable } from '@/lib/payment-form';
import { methodLabel } from '@/lib/pos/till';
import { InvoiceChase } from '@/components/InvoiceChase';
import { confirmWithoutEinvoice, EinvoiceNoticeCard } from '@/components/EinvoiceNotice';
import { PrintReceiptButton } from '@/components/PrintReceiptButton';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { useCanReturnGoods } from '@/hooks/use-customer-returns';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { returnableStatus } from '@/lib/bill-return';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { formatDate, formatMoney } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

export default function InvoiceDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useInvoice(id);
  const invoice = query.data;
  const paymentsQuery = useInvoicePayments(id);
  const payments = paymentsQuery.data ?? [];
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  // Mobile 2.4: credit on an issued invoice (the server refuses what it cannot credit, e.g. a foreign-currency one).
  const canCredit = !readOnly && canMakeBills(user) && !!invoice && invoice.status !== 'VOID' && invoice.status !== 'DRAFT';
  const money = (value: number | undefined) => formatMoney(value ?? 0, invoice?.currency);
  const canReceive = useCanRecordPayment('customer');
  // Mobile 3.4: an e-way bill for an issued invoice's goods.
  const canEway = useCanMakeEwayBill() && !!invoice && invoice.status !== 'VOID' && invoice.status !== 'DRAFT';
  const canReturn = useCanReturnGoods() && !!invoice && returnableStatus(invoice.status);
  // Neither a draft nor a voided bill is handed to the customer.
  const issued = !!invoice && invoice.status !== 'VOID' && invoice.status !== 'DRAFT';
  const walkIn = invoice?.customer?.customerCode === WALK_IN_CUSTOMER_CODE;
  const lines = invoice ? invoiceLines(invoice) : [];
  const overdue =
    !!invoice?.dueDate &&
    invoice.status !== 'PAID' &&
    invoice.status !== 'VOID' &&
    new Date(invoice.dueDate).getTime() < Date.now();

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !invoice ? (
          <ErrorState message="Could not load this invoice." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching}
                onRefresh={() => {
                  void query.refetch();
                  void paymentsQuery.refetch();
                }}
              />
            }
          >
            <Title>{invoice.invoiceNumber}</Title>
            <StatusBadge status={invoice.status} />
            {issued ? <EinvoiceNoticeCard einvoice={invoice.einvoice} /> : null}

            <Card>
              <DetailField label="Invoice date" value={formatDate(invoice.invoiceDate)} />
              <DetailField label={overdue ? 'Due date (overdue)' : 'Due date'} value={formatDate(invoice.dueDate)} />
              {invoice.currency ? <DetailField label="Currency" value={invoice.currency} /> : null}
            </Card>

            <Subtitle>Amounts</Subtitle>
            <Card>
              {invoice.discountAmount ? <DetailField label="Discount" value={money(invoice.discountAmount)} /> : null}
              {invoice.taxAmount ? <DetailField label="Tax" value={money(invoice.taxAmount)} /> : null}
              <DetailField label="Total" value={money(invoice.totalValue)} />
              <DetailField label="Paid" value={money(invoice.paidValue)} />
              {invoice.creditedValue ? <DetailField label="Credited" value={money(invoice.creditedValue)} /> : null}
              <DetailField label="Balance due" value={money(invoiceBalance(invoice))} />
            </Card>

            {lines.length ? (
              <>
                <Subtitle>{`Lines (${lines.length})`}</Subtitle>
                <Card>
                  {lines.map((line, index) => (
                    <View key={line.lineNo} style={[styles.line, index > 0 && styles.lineDivider]}>
                      <View style={styles.lineText}>
                        <Text style={styles.lineTitle}>{line.description || 'Line'}</Text>
                        <Muted>{`${line.quantity}${line.uom ? ` ${line.uom.toLowerCase()}` : ''} × ${money(line.unitPrice)} · GST ${line.gstRate}%`}</Muted>
                      </View>
                      <Text style={styles.lineValue}>{money(line.lineValue)}</Text>
                    </View>
                  ))}
                </Card>
              </>
            ) : null}

            {invoice.customer ? (
              <>
                <Subtitle>Customer</Subtitle>
                <Link href={`/customers/${invoice.customer.id}` as Href} asChild>
                  {/* A walk-in buyer by their own name; the link opens the shop's walk-in customer. */}
                  <ListRow
                    title={invoice.walkInName ?? invoice.customer.customerName}
                    subtitle={invoice.walkInName ? ['Walk-in customer', invoice.walkInPhone].filter(Boolean).join(' · ') : (invoice.customer.customerCode ?? '')}
                  />
                </Link>
              </>
            ) : null}

            {invoice.salesOrderId ? (
              <>
                <Subtitle>Sales order</Subtitle>
                <Link href={`/sales-orders/${invoice.salesOrderId}` as Href} asChild>
                  <ListRow title={invoice.salesOrder?.soNumber ?? 'View sales order'} subtitle="Open the order this invoice bills" />
                </Link>
              </>
            ) : null}

            {canReceive && isPayable(invoice.status, invoiceBalance(invoice)) ? (
              <Button
                label="Receive payment"
                icon="cash-outline"
                onPress={() => router.push(recordPaymentRoute('customer', invoice.id) as never)}
              />
            ) : null}
            <InvoiceChase invoice={invoice} balance={invoiceBalance(invoice)} />
            {issued ? <PrintReceiptButton invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} before={() => confirmWithoutEinvoice(invoice.einvoice)} /> : null}
            {canReturn ? (
              <Button label="Return goods" icon="arrow-undo-outline" variant="secondary" onPress={() => router.push(`/returns/new?invoiceId=${invoice.id}` as Href)} />
            ) : null}
            {canCredit ? (
              <Button label="Give credit" icon="return-down-back-outline" variant="secondary" onPress={() => router.push(`/credit-notes/new?invoiceId=${invoice.id}` as Href)} />
            ) : null}

            {canEway ? (
              <Button label="Make e-way bill" icon="car-outline" variant="secondary" onPress={() => router.push(`/eway-bills/new?invoiceId=${invoice.id}` as Href)} />
            ) : null}

            <WhatsAppSend
              kind="invoice"
              documentId={invoice.id}
              customerId={walkIn ? null : (invoice.customer?.id ?? null)}
              walkIn={walkIn}
              walkInPhone={invoice.walkInPhone}
              sendable={issued}
              before={() => confirmWithoutEinvoice(invoice.einvoice)}
            />

            {invoice.creditNotes && invoice.creditNotes.length > 0 ? (
              <>
                <Subtitle>Credit notes</Subtitle>
                {invoice.creditNotes.map((note) => (
                  <Link key={note.id} href={`/credit-notes/${note.id}` as Href} asChild>
                    <ListRow title={`${note.creditNumber} · ${money(note.amount)}`} subtitle={`${formatDate(note.creditDate)} · ${note.status.toLowerCase()}`} />
                  </Link>
                ))}
              </>
            ) : null}

            <Subtitle>Payments</Subtitle>
            {payments.length > 0 ? (
              payments.map((payment) => (
                <Card key={payment.id}>
                  {payment.reversed ? <Badge label="REVERSED" tone="danger" /> : null}
                  <View style={payment.reversed ? styles.reversed : undefined}>
                    <DetailField label={formatDate(payment.date)} value={money(payment.amount)} />
                  </View>
                  {payment.method || payment.reference ? (
                    <Muted>{[payment.method ? methodLabel(payment.method) : null, payment.reference].filter(Boolean).join(' · ')}</Muted>
                  ) : null}
                </Card>
              ))
            ) : (
              <Card>
                <Muted>{paymentsQuery.isError ? 'Could not load the payments. Pull down to try again.' : paymentsQuery.isLoading ? 'Loading…' : 'No payments recorded.'}</Muted>
              </Card>
            )}

            {invoice.remarks ? (
              <>
                <Subtitle>Remarks</Subtitle>
                <Card>
                  <Muted>{invoice.remarks}</Muted>
                </Card>
              </>
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  reversed: { opacity: 0.5 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.sm },
  lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  lineText: { flex: 1, gap: 2 },
  lineTitle: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  lineValue: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
