import { Alert, RefreshControl, ScrollView } from 'react-native';
import { Link, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useCustomerReturn, usePostCustomerReturn } from '@/hooks/use-customer-returns';
import { useShops } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatCurrency, formatDate } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function CustomerReturnDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useCustomerReturn(id);
  const post = usePostCustomerReturn();
  const shops = useShops();
  const ret = query.data;

  function onPost() {
    if (!ret) return;
    confirmAlert(
      'Post return',
      'This records the return, puts sellable items back into stock and credits the customer. It cannot be undone. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post',
          onPress: async () => {
            try {
              await post.mutateAsync(ret.id);
              showToast('Return posted. Stock updated.');
            } catch (err) {
              // The refetch here reads the whole list of returns, so this one is picked out of it.
              const end = await settleAction(err, async () => (await query.refetch()).data?.find((r) => r.id === ret.id)?.status === 'POSTED');
              if (end === 'done') showToast('Return posted. Stock updated.');
              else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
              else Alert.alert('Not posted', getApiErrorMessage(err, 'Could not post this return.'));
            }
          },
        },
      ],
    );
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !ret ? (
          <ErrorState message="Could not load this return." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          >
            <Title>{ret.returnNumber}</Title>
            <StatusBadge status={ret.status} />

            <Card>
              <DetailField label="Date" value={formatDate(ret.returnDate)} />
              <DetailField label="Shop" value={shops.data?.find((s) => s.id === ret.shopId)?.shopName ?? '—'} />
              <DetailField label="Refund value" value={formatCurrency(ret.totalValue)} />
              {ret.reason ? <DetailField label="Reason" value={ret.reason} /> : null}
              {ret.postedAt ? <DetailField label="Posted" value={formatDate(ret.postedAt)} /> : null}
            </Card>

            {ret.customer ? (
              <>
                <Subtitle>Customer</Subtitle>
                <Link href={`/customers/${ret.customer.id}` as Href} asChild>
                  <ListRow title={ret.customer.customerName} subtitle={ret.customer.customerCode ?? ''} />
                </Link>
              </>
            ) : null}

            <Subtitle>Items</Subtitle>
            {ret.items && ret.items.length > 0 ? (
              ret.items.map((item) => (
                <Card key={item.id}>
                  <DetailField label="Quantity" value={`${item.quantity} ${item.uom}`} />
                  <DetailField label="Unit price" value={formatCurrency(item.unitPrice)} />
                  <DetailField label="Value" value={formatCurrency(item.lineValue)} />
                  <DetailField label="Condition" value={item.condition === 'DAMAGED' ? 'Damaged' : 'Back to stock'} />
                </Card>
              ))
            ) : (
              <Card>
                <Muted>Line details are available on the web app for returns created elsewhere.</Muted>
              </Card>
            )}

            {ret.status === 'DRAFT' && hasPermission(user, 'shop:write') ? (
              <Button label="Post return" onPress={onPost} loading={post.isPending} />
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
