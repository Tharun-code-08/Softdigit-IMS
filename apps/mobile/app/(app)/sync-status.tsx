import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Screen, Title, Button, Card, Muted, Subtitle, Badge, EmptyState } from '@/components/ui';
import { configFingerprint, queueOwner, syncWarehouseQueue, warehouseQueue } from '@/lib/warehouse-queue';
import { fetchMobileConfig } from '@/hooks/use-mobile-config';
import { useIsOnline } from '@/lib/network';
import type { OfflineOperation } from '@/lib/offline-queue';
import { colors, spacing } from '@/theme';

const STATE_LABEL: Record<OfflineOperation['state'], string> = {
  pending: 'Waiting to send',
  conflict: 'Needs review',
  done: 'Sent',
};
const STATE_TONE: Record<OfflineOperation['state'], 'warning' | 'danger' | 'success'> = {
  pending: 'warning',
  conflict: 'danger',
  done: 'success',
};

function describe(row: OfflineOperation): { title: string; detail: string } {
  const kind = row.path === '/goods-receipts' ? 'Goods receipt' : 'Goods issue';
  const payload = row.payload as { items?: unknown[]; supplierName?: string; issueReason?: string };
  const lines = Array.isArray(payload.items) ? payload.items.length : 0;
  const who = payload.supplierName ?? payload.issueReason ?? '';
  const result = row.result as { data?: { grNumber?: string; giNumber?: string }; grNumber?: string; giNumber?: string } | undefined;
  const number = result?.data?.grNumber ?? result?.data?.giNumber ?? result?.grNumber ?? result?.giNumber;
  return {
    title: number ? `${kind} ${number}` : kind,
    detail: [who, `${lines} line${lines === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
  };
}

export default function SyncStatus() {
  const online = useIsOnline();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['warehouse-sync', queueOwner()],
    queryFn: async () => (await warehouseQueue.list()).filter((row) => row.owner === queueOwner()),
    refetchInterval: 2000,
  });

  const run = async (id?: string) => {
    setBusy(true);
    try {
      setError('');
      if (id) await warehouseQueue.retry(id, queueOwner(), configFingerprint(await fetchMobileConfig()));
      await syncWarehouseQueue();
      await query.refetch();
    } catch (err) {
      setError(
        online
          ? err instanceof Error
            ? err.message
            : 'Sync failed'
          : 'You are offline. Queued documents will be sent when the connection is back.',
      );
    } finally {
      setBusy(false);
    }
  };

  // Unsent work first, newest last within each group (queue order).
  const order: OfflineOperation['state'][] = ['conflict', 'pending', 'done'];
  const rows = [...(query.data ?? [])].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const waiting = rows.filter((row) => row.state !== 'done').length;

  return (
    <Screen style={styles.screen}>
      <Title>Warehouse sync</Title>
      <Muted style={styles.summary}>
        {waiting === 0
          ? 'Everything entered on this device has been sent.'
          : `${waiting} document${waiting === 1 ? '' : 's'} not sent yet.`}
      </Muted>
      {error ? <Muted style={styles.error}>{error}</Muted> : null}
      <Button label="Sync now" onPress={() => void run()} loading={busy} />
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        refreshControl={<RefreshControl refreshing={query.isRefetching && busy} onRefresh={() => void run()} />}
        ListEmptyComponent={
          <EmptyState icon="cloud-done-outline" message="No receipts or issues have been queued on this device." />
        }
        renderItem={({ item }) => {
          const { title, detail } = describe(item);
          return (
            <Card>
              <View style={styles.rowHeader}>
                <Subtitle style={styles.rowTitle}>{title}</Subtitle>
                <Badge label={STATE_LABEL[item.state]} tone={STATE_TONE[item.state]} />
              </View>
              {detail ? <Muted>{detail}</Muted> : null}
              {item.state !== 'done' && item.error ? <Muted style={styles.error}>{item.error}</Muted> : null}
              {item.state === 'conflict' ? (
                <Button
                  label="Reviewed — send again"
                  variant="secondary"
                  size="sm"
                  onPress={() => void run(item.id)}
                />
              ) : null}
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  summary: { marginBottom: spacing.sm },
  error: { color: colors.danger, marginVertical: spacing.xs },
  rowHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  rowTitle: { flex: 1 },
});
