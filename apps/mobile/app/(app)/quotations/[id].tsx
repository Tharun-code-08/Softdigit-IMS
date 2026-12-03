import { Alert, RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useQuotation, useQuotationAction } from '@/hooks/use-quotations';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate, formatMoney } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

type Action = 'send' | 'accept' | 'cancel' | 'convert-to-sales-order';

/** A price quote (mobile 3.2, R2): email it to the customer, mark it accepted, cancel it, or turn it into an order. */
export default function QuotationScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useQuotation(id);
  const quote = query.data;
  const act = useQuotationAction();
  const canWrite = hasPermission(user, 'shop:write');

  function run(action: Action, done: string, ask?: { title: string; message: string }) {
    if (!quote) return;
    const go = async () => {
      if (!isOnline()) return void Alert.alert('You’re offline', 'This works only while connected.');
      try {
        const updated = await act.mutateAsync({ id: quote.id, action });
        showToast(done);
        if (action === 'convert-to-sales-order' && updated.salesOrderId) router.push(`/sales-orders/${updated.salesOrderId}` as Href);
      } catch (err) {
        Alert.alert('Not done', getApiErrorMessage(err));
      }
    };
    if (!ask) return void go();
    Alert.alert(ask.title, ask.message, [
      { text: 'Back', style: 'cancel' },
      { text: 'Yes', onPress: () => void go() },
    ]);
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !quote ? (
          <ErrorState message="Could not load this quote." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{quote.quoteNumber}</Title>
            <StatusBadge status={quote.status} />
            <Card>
              <DetailField label="Customer" value={quote.customer?.customerName ?? '—'} />
              <DetailField label="Date" value={formatDate(quote.quoteDate)} />
              {quote.validUntil ? <DetailField label="Valid until" value={formatDate(quote.validUntil)} /> : null}
              <DetailField label="Total (before GST)" value={formatMoney(Number(quote.totalValue))} />
            </Card>
            <Subtitle>Lines</Subtitle>
            {(quote.items ?? []).map((item) => (
              <ListRow key={item.id} title={item.product ? `${item.product.productCode} — ${item.product.description}` : 'Line'} subtitle={`${Number(item.quantity)} ${item.uom} × ${formatMoney(Number(item.unitPrice))} = ${formatMoney(Number(item.lineValue))}`} />
            ))}
            {quote.remarks ? <Muted>{quote.remarks}</Muted> : null}

            {canWrite && quote.status === 'DRAFT' ? (
              quote.customer?.email ? (
                <Button label="Email to the customer" icon="mail-outline" loading={act.isPending} onPress={() => run('send', 'Quote emailed')} />
              ) : (
                <Muted>Add the customer’s email to send this quote.</Muted>
              )
            ) : null}
            {canWrite && quote.status === 'SENT' ? <Button label="Customer accepted" icon="checkmark" variant="secondary" onPress={() => run('accept', 'Marked accepted')} /> : null}
            {canWrite && (quote.status === 'SENT' || quote.status === 'ACCEPTED') ? (
              <Button label="Turn into a sales order" icon="cart-outline" onPress={() => run('convert-to-sales-order', 'Sales order made', { title: 'Make the sales order?', message: 'Its lines and prices become a draft order to confirm.' })} />
            ) : null}
            {canWrite && (quote.status === 'DRAFT' || quote.status === 'SENT' || quote.status === 'USER_REQUESTED') ? (
              <Button label="Cancel quote" variant="danger" onPress={() => run('cancel', 'Quote cancelled', { title: 'Cancel this quote?', message: 'It can’t be sent or turned into an order afterwards.' })} />
            ) : null}
            {quote.salesOrderId ? (
              <Link href={`/sales-orders/${quote.salesOrderId}` as Href} asChild>
                <ListRow title="Its sales order" subtitle="Open the order made from this quote" />
              </Link>
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
