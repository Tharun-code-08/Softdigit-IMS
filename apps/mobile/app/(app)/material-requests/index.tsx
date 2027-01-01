import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useMaterialRequests } from '@/hooks/use-material-requests';
import { formatDate } from '@/lib/format';
import { hasAnyPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Procurement › Material requests (mobile 3.3, T2): goods to buy or move, sent for approval. */
export default function MaterialRequestsScreen() {
  const query = useMaterialRequests();
  const canCreate = hasAnyPermission(useAuthStore((s) => s.user), 'shop:write', 'material_request:write');
  return (
    <PermissionGate permission={['shop:read', 'material_request:read']}>
      <Stack.Screen
        options={{ headerRight: canCreate ? () => <Button label="New request" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/material-requests/new' as Href)} /> : undefined }}
      />
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load material requests." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="clipboard-outline" message="No material requests yet." />}
            renderItem={({ item }) => (
              <Link href={`/material-requests/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="clipboard-outline" tone="default" size={40} />}
                  title={item.requestNumber}
                  subtitle={[formatDate(item.requestDate), item.purpose === 'TRANSFER' ? 'to move' : 'to buy', item.requiredBy ? `needed by ${formatDate(item.requiredBy)}` : null].filter(Boolean).join(' · ')}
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
