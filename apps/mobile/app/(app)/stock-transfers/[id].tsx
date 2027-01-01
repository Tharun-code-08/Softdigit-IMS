import { Alert, RefreshControl, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { usePostStockTransfer, useStockTransfer } from '@/hooks/use-stock-movements';
import { useShops } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function StockTransferDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useStockTransfer(id);
  const post = usePostStockTransfer();
  const shops = useShops();
  const transfer = query.data;
  // The detail response carries shop ids only; names come from the shop list.
  const shopName = (shopId: string, fallback?: string | null) =>
    fallback ?? shops.data?.find((s) => s.id === shopId)?.shopName ?? '—';

  function onPost() {
    if (!transfer) return;
    confirmAlert(
      'Post transfer',
      `This moves the stock from ${shopName(transfer.fromShopId, transfer.fromShop?.shopName)} to ${shopName(transfer.toShopId, transfer.toShop?.shopName)} and cannot be undone. Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post',
          onPress: async () => {
            try {
              await post.mutateAsync(transfer.id);
              showToast('Transfer posted. Stock moved.');
            } catch (err) {
              const end = await settleAction(err, async () => (await query.refetch()).data?.status === 'POSTED');
              if (end === 'done') showToast('Transfer posted. Stock moved.');
              else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
              else Alert.alert('Not posted', getApiErrorMessage(err, 'Could not post this transfer.'));
            }
          },
        },
      ],
    );
  }

  return (
    <PermissionGate permission="stock_transfer:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !transfer ? (
          <ErrorState message="Could not load this transfer." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          >
            <Title>{transfer.transferNumber}</Title>
            <StatusBadge status={transfer.status} />

            <Card>
              <DetailField label="From" value={shopName(transfer.fromShopId, transfer.fromShop?.shopName)} />
              <DetailField label="To" value={shopName(transfer.toShopId, transfer.toShop?.shopName)} />
              <DetailField label="Date" value={formatDate(transfer.transferDate)} />
              {transfer.postedAt ? <DetailField label="Posted" value={formatDate(transfer.postedAt)} /> : null}
            </Card>

            {transfer.notes ? (
              <Card>
                <Muted>{transfer.notes}</Muted>
              </Card>
            ) : null}

            <Subtitle>{`Lines (${transfer.items.length})`}</Subtitle>
            {transfer.items.map((item) => (
              <Card key={item.id}>
                <DetailField
                  label={item.product ? `${item.product.productCode} — ${item.product.description}` : 'Product'}
                  value={`${item.quantity} ${item.uom}`}
                />
              </Card>
            ))}

            {transfer.status === 'DRAFT' && hasPermission(user, 'stock_transfer:create') ? (
              <Button label="Post transfer" onPress={onPost} loading={post.isPending} />
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
