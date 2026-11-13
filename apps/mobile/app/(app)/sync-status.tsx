import { useQuery } from '@tanstack/react-query';
import { ScrollView, Text } from 'react-native';
import { Screen, Title, Button, Card } from '@/components/ui';
import { configFingerprint, queueOwner, syncWarehouseQueue, warehouseQueue } from '@/lib/warehouse-queue';
import { fetchMobileConfig } from '@/hooks/use-mobile-config';
import { useState } from 'react';

export default function SyncStatus() {
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['warehouse-sync', queueOwner()], queryFn: async () => (await warehouseQueue.list()).filter((row) => row.owner === queueOwner()), refetchInterval: 2000 });
  const run = async (id?: string) => {
    try {
      setError('');
      if (id) await warehouseQueue.retry(id, queueOwner(), configFingerprint(await fetchMobileConfig()));
      await syncWarehouseQueue(); await query.refetch();
    } catch (err) { setError(err instanceof Error ? err.message : 'Sync failed'); }
  };
  return <Screen><Title>Warehouse sync</Title><Text>{error}</Text><Button label="Sync now" onPress={() => void run()} /><ScrollView>{query.data?.map((row) => <Card key={row.id}><Text>{row.path} · {row.shopId}</Text><Text>{row.state}: {row.error}</Text><Text selectable>{JSON.stringify(row.payload)}</Text>{row.state === 'conflict' && <Button label="Reviewed — retry under current configuration" onPress={() => void run(row.id)} />}</Card>)}</ScrollView></Screen>;
}
