import { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Link, router, Stack } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { hasPermission } from '@/lib/permissions';
import { StatusBadge } from '@/components/StatusBadge';
import { useGoodsReceiptList, type GRFilters } from '@/hooks/use-goods-receipts';
import { PagedList } from '@/components/PagedList';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { ListRow, Screen, IconCircle, Button } from '@/components/ui';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { spacing } from '@/theme';
import { FilterChips } from '@/components/FilterChips';

const STATUS_TABS = ['ALL', 'DRAFT', 'POSTED'] as const;

export default function GoodsReceiptsScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filters: GRFilters = useMemo(
    () => ({
      shopId: shopId || undefined,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
    }),
    [shopId, statusFilter],
  );
  const list = useGoodsReceiptList(filters);

  return (
    <PermissionGate permission="goods_receipt:read">
      {/* A labelled header button instead of a floating "+". */}
      <Stack.Screen
        options={{
          headerRight: hasPermission(user, 'goods_receipt:create')
            ? () => <Button label="New receipt" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/goods-receipts/new')} />
            : undefined,
        }}
      />
      <Screen style={styles.screen}>
        <FilterChips options={[...STATUS_TABS]} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
        <PagedList
          list={list}
          failedMessage="Could not load goods receipts."
          empty={{ message: 'No goods receipts found.', icon: 'enter-outline' }}
          // Room under the last row.
          contentContainerStyle={{ paddingBottom: 96 }}
          renderItem={(item) => (
            <Link href={`/goods-receipts/${item.id}`} asChild>
              <ListRow
                left={<IconCircle name="enter-outline" tone="default" size={40} />}
                title={`${item.grNumber} · ${item.supplierName}`}
                subtitle={`${formatDate(item.grDate)} · ${humanizeCode(item.receiptSource)} · ${formatCurrency(item.totalValue)}`}
                right={<StatusBadge status={item.status} />}
              />
            </Link>
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});
