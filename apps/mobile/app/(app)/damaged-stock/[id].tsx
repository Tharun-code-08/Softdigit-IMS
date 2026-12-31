import { Alert, RefreshControl, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card, Muted, Screen, Title } from '@/components/ui';
import { useDamagedStock, usePostDamagedStock } from '@/hooks/use-stock-movements';
import { useShops } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function DamagedStockDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useDamagedStock(id);
  const post = usePostDamagedStock();
  const shops = useShops();
  const report = query.data;
  const shopName = report
    ? (report.shop?.shopName ?? shops.data?.find((s) => s.id === report.shopId)?.shopName ?? '—')
    : '—';

  function onPost() {
    if (!report) return;
    confirmAlert(
      'Post damage report',
      `This removes ${report.damagedQuantity} ${report.product?.uom ?? ''} of ${report.product?.productCode ?? 'the product'} from stock and cannot be undone. Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post',
          style: 'destructive',
          onPress: async () => {
            try {
              await post.mutateAsync(report.id);
              showToast('Damage report posted. Stock updated.');
            } catch (err) {
              const end = await settleAction(err, async () => (await query.refetch()).data?.status === 'POSTED');
              if (end === 'done') showToast('Damage report posted. Stock updated.');
              else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
              else Alert.alert('Not posted', getApiErrorMessage(err, 'Could not post this report.'));
            }
          },
        },
      ],
    );
  }

  return (
    <PermissionGate permission="damage:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !report ? (
          <ErrorState message="Could not load this damage report." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          >
            <Title>{report.damageNumber}</Title>
            <StatusBadge status={report.status} />

            <Card>
              <DetailField
                label="Product"
                value={report.product ? `${report.product.productCode} — ${report.product.description}` : '—'}
              />
              <DetailField label="Quantity" value={`${report.damagedQuantity} ${report.product?.uom ?? ''}`.trim()} />
              <DetailField label="Reason" value={report.reason} />
              <DetailField label="Shop" value={shopName} />
              <DetailField label="Date" value={formatDate(report.damageDate)} />
              {report.postedAt ? <DetailField label="Posted" value={formatDate(report.postedAt)} /> : null}
            </Card>

            {report.remarks ? (
              <Card>
                <Muted>{report.remarks}</Muted>
              </Card>
            ) : null}

            {report.status === 'DRAFT' && hasPermission(user, 'damage:create') ? (
              <Button label="Post (remove from stock)" variant="danger" onPress={onPost} loading={post.isPending} />
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
