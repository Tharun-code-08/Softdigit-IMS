import { Alert, ScrollView, RefreshControl, StyleSheet, Text } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { useGoodsIssue, usePostGoodsIssue } from '@/hooks/use-goods-issues';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button, Card, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { StatusBadge } from '@/components/StatusBadge';
import { DetailField } from '@/components/DetailField';
import { colors } from '@/theme';
import { formatDate } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function GoodsIssueDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useGoodsIssue(id ?? '');
  const postGi = usePostGoodsIssue();
  const canPost = hasPermission(user, 'goods_issue:create');
  const gi = query.data;

  function onPost() {
    if (!id) return;
    confirmAlert('Post goods issue', 'This will deduct stock. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Post',
        onPress: async () => {
          try {
            await postGi.mutateAsync(id);
            showToast('Goods issue posted. Stock updated.');
            query.refetch();
          } catch (err) {
            const end = await settleAction(err, async () => (await query.refetch()).data?.status === 'POSTED');
            if (end === 'done') showToast('Goods issue posted. Stock updated.');
            else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
            else Alert.alert('Not posted', getApiErrorMessage(err, 'Could not post this issue.'));
          }
        },
      },
    ]);
  }

  return (
    <PermissionGate permission="goods_issue:read">
      <Screen>
        <ScrollView refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />}>
          {query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load goods issue.')} onRetry={() => query.refetch()} />
          ) : query.isLoading || !gi ? (
            <DetailSkeleton />
          ) : (
            <>
              <Title>{gi.giNumber}</Title>
              <StatusBadge status={gi.status} />
              <Card>
                <DetailField label="Date" value={formatDate(gi.giDate)} />
                <DetailField label="Shop" value={gi.shop?.shopName ?? gi.shopId} />
                <DetailField label="Reason" value={gi.issueReason} />
                {gi.remarks ? <DetailField label="Remarks" value={gi.remarks} /> : null}
              </Card>
              <Subtitle>Lines ({gi.items.length})</Subtitle>
              {gi.items.map((line) => (
                <Card key={line.id}>
                  <Text style={styles.code}>{line.product.productCode}</Text>
                  <Muted>{line.product.description}</Muted>
                  <DetailField label="Quantity" value={`${line.quantity} ${line.uom}`} />
                </Card>
              ))}
              {gi.status === 'DRAFT' && canPost ? (
                <Button label="Post issue" onPress={onPost} loading={postGi.isPending} />
              ) : null}
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 15, fontWeight: '600', color: colors.text },
});
