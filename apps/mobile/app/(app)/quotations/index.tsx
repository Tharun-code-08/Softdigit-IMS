import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useQuotations } from '@/hooks/use-quotations';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { formatDate, formatMoney } from '@/lib/format';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Sales › Price quotes (mobile 3.2, R2). */
export default function QuotationsScreen() {
  const query = useQuotations();
  const readOnly = useReadOnlyPlan();
  const canCreate = hasPermission(useAuthStore((s) => s.user), 'shop:write') && !readOnly;
  return (
    <PermissionGate permission="shop:read">
      <Stack.Screen
        options={{ headerRight: canCreate ? () => <Button label="New quote" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/quotations/new' as Href)} /> : undefined }}
      />
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load price quotes." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="pricetag-outline" message="No price quotes yet." />}
            renderItem={({ item }) => (
              <Link href={`/quotations/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="pricetag-outline" tone="default" size={40} />}
                  title={`${item.quoteNumber} · ${item.customer?.customerName ?? 'Customer'}`}
                  subtitle={`${formatDate(item.quoteDate)} · ${formatMoney(Number(item.totalValue))}`}
                  right={<StatusBadge status={item.status} />}
                />
              </Link>
            )}
          />
        )}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 } });
