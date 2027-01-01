import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, type Href, Stack } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, ListRow, Screen, IconCircle, Button } from '@/components/ui';
import { useCustomerReturns } from '@/hooks/use-customer-returns';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { formatCurrency, formatDate } from '@/lib/format';

export default function CustomerReturnsScreen() {
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const canCreate = !readOnly && hasPermission(user, 'shop:write');
  const query = useCustomerReturns();

  return (
    <PermissionGate permission="shop:read">
      {/* A labelled header button instead of a floating "+". */}
      <Stack.Screen
        options={{
          headerRight: canCreate
            ? () => <Button label="New return" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/returns/new' as Href)} />
            : undefined,
        }}
      />
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load customer returns." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            // Room for the floating button, so it never covers the last row.
            contentContainerStyle={{ paddingBottom: 96 }}
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="return-down-back-outline" message="No customer returns yet." />}
            renderItem={({ item }) => (
              <Link href={`/returns/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="return-down-back-outline" tone="default" size={40} />}
                  title={`${item.returnNumber} · ${item.customer?.customerName ?? 'Customer'}`}
                  subtitle={[formatDate(item.returnDate), formatCurrency(item.totalValue), item.reason]
                    .filter(Boolean)
                    .join(' · ')}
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

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
