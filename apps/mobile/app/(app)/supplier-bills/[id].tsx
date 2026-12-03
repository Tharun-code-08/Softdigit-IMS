import { RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { recordPaymentRoute, useCanRecordPayment } from '@/hooks/use-record-payment';
import { isPayable } from '@/lib/payment-form';
import { billToPay, useSupplierBill } from '@/hooks/use-supplier-bills';
import { formatDate, formatMoney } from '@/lib/format';

/** A supplier bill: what it charges, what is still owed, its lines and PDF (mobile 2.4, Q3). */
export default function SupplierBillScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useSupplierBill(id);
  const bill = query.data;
  // Mobile 2.3's payment screen, for what is still owed on this bill.
  const canPay = useCanRecordPayment('supplier');
  const money = (v: number | undefined) => formatMoney(v ?? 0, bill?.currency);
  const overdue = !!bill?.dueDate && bill.status !== 'PAID' && bill.status !== 'VOID' && new Date(bill.dueDate).getTime() < Date.now();

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !bill ? (
          <ErrorState message="Could not load this bill." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{bill.billNumber}</Title>
            <StatusBadge status={bill.status} />
            <Card>
              <DetailField label="Bill date" value={formatDate(bill.billDate)} />
              <DetailField label={overdue ? 'Due date (overdue)' : 'Due date'} value={formatDate(bill.dueDate)} />
              {bill.supplierInvoiceNumber ? <DetailField label="Supplier's invoice" value={`${bill.supplierInvoiceNumber}${bill.supplierInvoiceDate ? ` · ${formatDate(bill.supplierInvoiceDate)}` : ''}`} /> : null}
              {bill.reverseCharge ? <DetailField label="Reverse charge" value="You pay the GST" /> : null}
            </Card>

            <Subtitle>Amounts</Subtitle>
            <Card>
              <DetailField label="Total" value={money(bill.totalValue)} />
              {bill.tdsAmount ? <DetailField label="TDS deducted" value={money(bill.tdsAmount)} /> : null}
              <DetailField label="Paid" value={money(bill.paidValue)} />
              {bill.debitedValue ? <DetailField label="Returns set against it" value={money(bill.debitedValue)} /> : null}
              <DetailField label="Still to pay" value={money(billToPay(bill))} />
            </Card>

            {canPay && isPayable(bill.status, billToPay(bill)) ? (
              <Button
                label="Pay this bill"
                icon="cash-outline"
                onPress={() => router.push(recordPaymentRoute('supplier', { id: bill.id, number: bill.billNumber, open: billToPay(bill).toFixed(2) }, bill.supplier?.supplierName) as never)}
              />
            ) : null}

            {bill.items?.length ? (
              <>
                <Subtitle>Lines</Subtitle>
                <ServerTotalsCard
                  currency={bill.currency}
                  lines={bill.items.map((line) => ({ ...line, description: line.description ?? line.product?.productCode ?? null }))}
                  totals={{
                    totalValue: bill.totalValue,
                    taxableValue: bill.taxableValue ?? 0,
                    totalCgst: bill.totalCgst ?? 0,
                    totalSgst: bill.totalSgst ?? 0,
                    totalIgst: bill.totalIgst ?? 0,
                    totalCess: bill.totalCess ?? 0,
                  }}
                />
                {bill.items.some((l) => l.account) ? (
                  <Muted>{`Charged to ${[...new Set(bill.items.map((l) => (l.account ? `${l.account.code} ${l.account.name}` : null)).filter(Boolean))].join(', ')}`}</Muted>
                ) : null}
              </>
            ) : null}

            {bill.supplier ? (
              <>
                <Subtitle>Supplier</Subtitle>
                <Link href={`/suppliers/${bill.supplier.id}` as Href} asChild>
                  <ListRow title={bill.supplier.supplierName} subtitle={bill.supplier.supplierCode ?? ''} />
                </Link>
              </>
            ) : null}
            {bill.goodsReceipt ? (
              <>
                <Subtitle>Goods receipt</Subtitle>
                <Link href={`/goods-receipts/${bill.goodsReceipt.id}` as Href} asChild>
                  <ListRow title={bill.goodsReceipt.grNumber} subtitle="The goods this bill is for" />
                </Link>
              </>
            ) : null}
            {bill.remarks ? <Muted>{bill.remarks}</Muted> : null}

            <PdfDownloadButton url={`/documents/supplier-bill/${bill.id}/pdf`} filename={`${bill.billNumber}.pdf`} label="Share as PDF" />
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
