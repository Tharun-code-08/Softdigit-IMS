import { useState } from 'react';
import { Alert, ScrollView, RefreshControl, View, StyleSheet } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { DetailField } from '@/components/DetailField';
import { SectionHeader } from '@/components/SectionHeader';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import {
  useSalesOrder,
  useConfirmSalesOrder,
  useFulfillSalesOrder,
  useEndSalesOrder,
} from '@/hooks/use-sales-orders';
import { invoiceFromKey, useInvoiceFrom } from '@/hooks/use-invoice-from';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useAuthStore } from '@/store/authStore';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { saveOutcome } from '@/lib/documents/save-outcome';
import { formatCurrency, formatDate } from '@/lib/format';
import { Button, Card, ListRow, Muted, Screen, Title } from '@/components/ui';
import { spacing } from '@/theme';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { serialProblem } from '@/lib/serials';

export default function SalesOrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useSalesOrder(id ?? '');
  const confirmSO = useConfirmSalesOrder();
  const fulfillSO = useFulfillSalesOrder();
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && hasPermission(user, 'shop:write');
  const so = query.data;
  // Mobile 3.2: end, deliver and invoice the order where the modules are on and the role may.
  const modules = useMobileConfig().data?.modules;
  const usable = (key: string) => modules?.[key]?.usable !== false;
  const endSO = useEndSalesOrder();
  const invoiceFrom = useInvoiceFrom();
  const liveInvoices = (so?.invoices ?? []).filter((i) => i.status !== 'VOID');
  const postedNotes = (so?.deliveryNotes ?? []).filter((n) => n.status === 'POSTED');
  const canDeliver = canWrite && usable('dispatch') && so?.status === 'CONFIRMED';
  const canInvoice =
    !readOnly && canMakeBills(user) && usable('invoices') && !!so?.customerId && (so.status === 'CONFIRMED' || so.status === 'FULFILLED') && liveInvoices.length === 0 && postedNotes.length === 0;

  // Goods issued from the order (no Dispatch): serial-numbered ones are named as they leave.
  const serialsOn = useSerialsOn();
  const [serials, setSerials] = useState<Record<string, string[]>>({});
  const canFulfill = canWrite && so?.status === 'CONFIRMED' && !usable('dispatch');
  const toShip = (item: { quantity: number; shippedQty?: number }) => Math.round((item.quantity - (item.shippedQty ?? 0)) * 1000) / 1000;
  const needsSerials = (so?.items ?? []).filter((item) => canFulfill && serialsOn && item.product?.isSerialised && toShip(item) > 0);

  function onEnd() {
    if (!so) return;
    const draft = so.status === 'DRAFT';
    confirmAlert(draft ? 'Delete draft' : 'Cancel order', draft ? 'Delete this draft order?' : 'Cancel this confirmed order? Nothing has shipped or been invoiced on it.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: draft ? 'Delete' : 'Cancel order',
        style: 'destructive',
        onPress: async () => {
          try {
            await endSO.mutateAsync({ id: so.id, draft });
            showToast(draft ? 'Draft deleted' : 'Order cancelled');
            if (draft) router.back();
          } catch (err) {
            Alert.alert('Not done', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  function onInvoice() {
    if (!so?.customerId) return;
    confirmAlert('Invoice this order', `Make the invoice for ${so.soNumber} (${formatCurrency(so.totalValue)})? Its lines, prices and GST are copied.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Make invoice',
        onPress: async () => {
          try {
            const invoice = await invoiceFrom.mutateAsync({ key: invoiceFromKey('so', so.id, (so.invoices ?? []).length), shopId: so.shopId, customerId: so.customerId!, salesOrderId: so.id });
            showToast(`Invoice ${invoice.invoiceNumber} made`);
            router.push(`/invoices/${invoice.id}` as Href);
          } catch (err) {
            if (saveOutcome(err) === 'refused') return void Alert.alert('No invoice made', getApiErrorMessage(err));
            // The same key is used again, so asking once more cannot make a second invoice.
            void query.refetch();
            Alert.alert('Not confirmed', 'We couldn’t tell whether the invoice was made. Look at the order’s invoices, or tap “Invoice this order” again: it is not made twice.');
          }
        },
      },
    ]);
  }

  function onConfirm() {
    if (!id) return;
    confirmAlert('Confirm order', 'Mark this sales order as confirmed?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        onPress: async () => {
          try {
            await confirmSO.mutateAsync(id);
            showToast('Sales order confirmed');
          } catch (err) {
            Alert.alert('Not confirmed', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  function onFulfill() {
    if (!id) return;
    // Every line is checked first: the server ships them one at a time.
    const problem = needsSerials.map((item) => serialProblem(item.product?.description ?? 'Item', toShip(item), serials[item.id] ?? [])).find(Boolean);
    if (problem) return Alert.alert('Serial numbers', problem);
    const lines = needsSerials.map((item) => ({ itemId: item.id, serialNumbers: serials[item.id] ?? [] }));
    confirmAlert('Fulfill order', 'This issues stock for all lines. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Fulfill',
        onPress: async () => {
          try {
            await fulfillSO.mutateAsync({ id, lines });
            setSerials({});
            showToast('Sales order fulfilled');
          } catch (err) {
            Alert.alert('Not fulfilled', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        <ScrollView
          refreshControl={
            <RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />
          }
        >
          {query.isLoading ? (
            <DetailSkeleton />
          ) : query.isError ? (
            <ErrorState
              message={getApiErrorMessage(query.error, 'Could not load sales order.')}
              onRetry={() => query.refetch()}
            />
          ) : !so ? (
            <ErrorState message="Sales order not found." />
          ) : (
            <>
              <Title>{so.soNumber}</Title>
              <View style={styles.badgeRow}>
                <StatusBadge status={so.status} />
              </View>

              <Card>
                <DetailField label="Customer" value={so.customer?.customerName ?? '—'} />
                <DetailField label="Order date" value={formatDate(so.orderDate)} />
                {so.expectedDate ? (
                  <DetailField label="Expected" value={formatDate(so.expectedDate)} />
                ) : null}
                <DetailField label="Shop" value={so.shop?.shopName ?? so.shopId} />
                <DetailField label="Total value" value={formatCurrency(so.totalValue)} />
                {so.remarks ? <DetailField label="Remarks" value={so.remarks} /> : null}
              </Card>

              <SectionHeader title="Lines" count={so.items.length} icon="list-outline" />
              {so.items.map((item) => (
                <Card key={item.id}>
                  <Muted>{item.product?.productCode ?? '—'}</Muted>
                  <Muted>{item.product?.description ?? ''}</Muted>
                  <DetailField label="Quantity" value={`${item.quantity}`} />
                  <DetailField label="Unit price" value={formatCurrency(item.unitPrice)} />
                  <DetailField label="Value" value={formatCurrency(item.lineValue)} />
                  {needsSerials.includes(item) ? (
                    <SerialLineButton
                      label={item.product?.description ?? 'Item'}
                      quantity={toShip(item)}
                      mode="out"
                      productId={item.productId}
                      shopId={so.shopId}
                      value={serials[item.id] ?? []}
                      disabled={fulfillSO.isPending}
                      onChange={(value) => setSerials((all) => ({ ...all, [item.id]: value }))}
                    />
                  ) : null}
                </Card>
              ))}

              {canWrite ? (
                <View style={styles.actions}>
                  {so.status === 'DRAFT' ? (
                    <Button label="Confirm" onPress={onConfirm} loading={confirmSO.isPending} />
                  ) : null}
                  {canFulfill ? (
                    <Button label="Fulfill (issue stock)" onPress={onFulfill} loading={fulfillSO.isPending} />
                  ) : null}
                  {canDeliver ? <Button label="Deliver" icon="cube-outline" onPress={() => router.push(`/delivery-notes/new?orderId=${so.id}` as Href)} /> : null}
                  {canInvoice ? <Button label="Invoice this order" icon="receipt-outline" variant="secondary" onPress={onInvoice} loading={invoiceFrom.isPending} /> : null}
                  {so.status === 'DRAFT' || so.status === 'CONFIRMED' ? (
                    <Button label={so.status === 'DRAFT' ? 'Delete draft' : 'Cancel order'} variant="danger" onPress={onEnd} loading={endSO.isPending} />
                  ) : null}
                </View>
              ) : null}

              <PdfDownloadButton url={`/documents/sales-order/${so.id}/pdf`} filename={`${so.soNumber}.pdf`} label="Share as PDF" />
              {/* The shared walk-in customer has no number of the buyer's to send to, and a cancelled order is not sent. */}
              <WhatsAppSend
                kind="sales-order"
                documentId={so.id}
                customerId={so.customer?.customerCode === WALK_IN_CUSTOMER_CODE ? null : (so.customerId ?? null)}
                sendable={so.status !== 'CANCELLED' && !!so.customerId && so.customer?.customerCode !== WALK_IN_CUSTOMER_CODE}
              />

              {so.deliveryNotes?.length ? <SectionHeader title="Deliveries" count={so.deliveryNotes.length} icon="cube-outline" /> : null}
              {(so.deliveryNotes ?? []).map((note) => (
                <Link key={note.id} href={`/delivery-notes/${note.id}` as Href} asChild>
                  <ListRow title={note.dnNumber} subtitle={note.status.toLowerCase()} />
                </Link>
              ))}
              {so.invoices?.length ? <SectionHeader title="Invoices" count={so.invoices.length} icon="receipt-outline" /> : null}
              {(so.invoices ?? []).map((inv) => (
                <Link key={inv.id} href={`/invoices/${inv.id}` as Href} asChild>
                  <ListRow title={inv.invoiceNumber} subtitle={inv.status.toLowerCase()} />
                </Link>
              ))}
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
