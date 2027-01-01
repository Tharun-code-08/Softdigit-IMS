import { Alert, ScrollView, RefreshControl, View, StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { DetailField } from '@/components/DetailField';
import { SectionHeader } from '@/components/SectionHeader';
import { AuditInfo } from '@/components/AuditInfo';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { usePurchaseOrder, useConfirmPO, useCancelPO, useSendPO } from '@/hooks/use-purchase-orders';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate, formatMoney } from '@/lib/format';
import { Button, Card, Muted, Screen, Title } from '@/components/ui';
import { spacing } from '@/theme';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';
import { parsePoRemarks } from '@/lib/po-document';
import { lineAmounts, savedOrderTotals, taxPercentForLine } from '@/lib/po-form';
import { emailedWords, purchaseOrderActions } from '@/lib/purchase-order-actions';

export default function PurchaseOrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = usePurchaseOrder(id ?? '');
  const confirmPO = useConfirmPO();
  const cancelPO = useCancelPO();
  const canWrite = hasPermission(user, 'purchase_order:create');
  // Confirming commits spend: the server needs purchase_order:approve (and a step-up on the phone, mobile 3.3).
  const canApprove = hasPermission(user, 'purchase_order:approve');
  const sendPO = useSendPO();
  const po = query.data;
  const can = purchaseOrderActions(po?.status ?? '', { create: canWrite, approve: canApprove });
  // The web keeps payment terms, shipping, per-line GST and the like inside the remarks; show them, not the raw text.
  const parsed = parsePoRemarks(po?.remarks);
  const doc = parsed.document;
  const totals = po ? savedOrderTotals(po.items, doc, po.totalValue) : null;

  function onSend() {
    if (!po) return;
    confirmAlert('Email to the supplier', `Send ${po.poNumber} to ${po.oneTimeSupplierName ?? po.supplier} with its PDF?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send',
        onPress: async () => {
          try {
            showToast(emailedWords(await sendPO.mutateAsync(po.id)));
          } catch (err) {
            Alert.alert('Not sent', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  function onConfirm() {
    if (!id) return;
    confirmAlert('Confirm PO', 'Mark this purchase order as confirmed?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        onPress: async () => {
          try {
            await confirmPO.mutateAsync(id);
            showToast('Purchase order confirmed');
          } catch (err) {
            Alert.alert('Not confirmed', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  function onCancel() {
    if (!id) return;
    confirmAlert('Cancel PO', 'This cannot be undone. Continue?', [
      { text: 'Back', style: 'cancel' },
      {
        text: 'Cancel PO',
        style: 'destructive',
        onPress: async () => {
          try {
            await cancelPO.mutateAsync(id);
            showToast('Purchase order cancelled');
          } catch (err) {
            Alert.alert('Not cancelled', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  return (
    <PermissionGate permission="purchase_order:read">
      <Screen>
        <ScrollView refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />}>
          {query.isLoading ? (
            <DetailSkeleton />
          ) : query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load purchase order.')} onRetry={() => query.refetch()} />
          ) : !po ? (
            <ErrorState message="Purchase order not found." />
          ) : (
            <>
              <Title>{po.poNumber}</Title>
              <View style={styles.badgeRow}>
                <StatusBadge status={po.status} />
                {po.lifecycleStatus !== po.status ? (
                  <StatusBadge status={po.lifecycleStatus} />
                ) : null}
              </View>

              <Card>
                <DetailField label="Supplier" value={po.oneTimeSupplierName ?? po.supplier} />
                {po.oneTimeSupplierName ? (
                  <DetailField label="One-time supplier" value={[po.oneTimeSupplierPhone, po.oneTimeSupplierEmail].filter(Boolean).join(' · ') || '—'} />
                ) : null}
                <DetailField label="Delivery Plant" value={po.shop?.shopName ?? po.shopId} />
                {doc.shipToAddress ? <DetailField label="Delivery address" value={doc.shipToAddress} /> : null}
                <DetailField label="PO Date" value={formatDate(po.poDate)} />
                {doc.paymentTerms ? <DetailField label="Payment Terms" value={doc.paymentTerms} /> : null}
                {doc.requisitioner ? <DetailField label="Requested By" value={doc.requisitioner} /> : null}
                {doc.department ? <DetailField label="Department" value={doc.department} /> : null}
                {doc.shipVia ? <DetailField label="Ship via" value={doc.shipVia} /> : null}
                {doc.fob ? <DetailField label="F.O.B." value={doc.fob} /> : null}
                {doc.shippingTerms ? <DetailField label="Shipping terms" value={doc.shippingTerms} /> : null}
                <DetailField label="Currency" value={po.currency} />
                {parsed.humanRemarks ? <DetailField label="Remarks" value={parsed.humanRemarks} /> : null}
              </Card>

              <SectionHeader title="Line Items" count={po.items.length} icon="list-outline" />
              {po.items.map((item, index) => {
                const gst = taxPercentForLine(doc.lineItemTaxes, item, index);
                const amounts = lineAmounts({ orderQty: String(item.orderQty), rate: String(item.rate), taxPercent: String(gst), nonTaxable: false }, doc.pricesIncludeTax === true);
                return (
                  <Card key={item.id}>
                    <Muted>{`${index + 1}. ${item.product?.productCode ?? item.lineCategory ?? '—'}`}</Muted>
                    <Muted>{item.lineDescription ?? item.product?.description ?? ''}</Muted>
                    <DetailField label="Stock" value={`${item.currentStock}`} />
                    <DetailField label="Order Qty" value={`${item.orderQty}`} />
                    <DetailField label="Rate" value={formatMoney(item.rate, po.currency)} />
                    <DetailField label="GST %" value={`${gst}`} />
                    <DetailField label="Line Total" value={formatMoney(item.lineValue != null && !gst ? item.lineValue : amounts.lineTotal, po.currency)} />
                  </Card>
                );
              })}

              {totals ? (
                <Card>
                  <DetailField label="Subtotal (Excl. GST)" value={formatMoney(totals.subtotal, po.currency)} />
                  <DetailField label="GST / Tax" value={formatMoney(totals.taxTotal, po.currency)} />
                  {totals.shippingAmount > 0 ? <DetailField label="Shipping" value={formatMoney(totals.shippingAmount, po.currency)} /> : null}
                  <DetailField label="Gross Amount" value={formatMoney(totals.grossTotal, po.currency)} />
                </Card>
              ) : null}

              {po.receiptProgress && po.receiptProgress.length > 0 ? (
                <>
                  <SectionHeader title="Receipt Progress" icon="checkmark-done-outline" />
                  {po.receiptProgress.map((rp) => (
                    <Card key={rp.productId}>
                      <Muted>{rp.productCode ?? rp.productId.slice(0, 8)}</Muted>
                      <DetailField label="Ordered" value={`${rp.orderedQty}`} />
                      <DetailField label="Received" value={`${rp.receivedQty}`} />
                      <DetailField label="Remaining" value={`${rp.remainingQty}`} />
                    </Card>
                  ))}
                </>
              ) : null}

              <AuditInfo createdAt={po.createdAt} updatedAt={po.updatedAt} />

              <View style={styles.actions}>
                <PdfDownloadButton
                  url={`/purchase-orders/${po.id}/export-pdf`}
                  filename={`${po.poNumber}.pdf`}
                />
                {can.confirm ? <Button label="Confirm" onPress={onConfirm} loading={confirmPO.isPending} /> : null}
                {can.cancel ? <Button label="Cancel PO" variant="secondary" onPress={onCancel} loading={cancelPO.isPending} /> : null}
                {can.email ? <Button label="Email to the supplier" icon="mail-outline" variant="secondary" onPress={onSend} loading={sendPO.isPending} /> : null}
                {(po.lifecycleStatus === 'CONFIRMED' || po.lifecycleStatus === 'PARTIALLY_RECEIVED') &&
                hasPermission(user, 'goods_receipt:create') ? (
                  <Button
                    label="Receive items"
                    onPress={() => router.push(`/goods-receipts/new?poId=${po.id}`)}
                  />
                ) : null}
              </View>
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  badgeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  actions: { gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing['2xl'] },
});
