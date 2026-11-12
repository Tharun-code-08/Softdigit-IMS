import { type ReactNode, useEffect } from 'react';
import { usePathname } from 'expo-router';
import { View, Text } from 'react-native';
import { routeModule, useMobileConfig } from '@/hooks/use-mobile-config';
import { syncWarehouseQueue } from '@/lib/warehouse-queue';

export function MobileConfigGate({ children }: { children: ReactNode }) {
  const query = useMobileConfig();
  const path = usePathname();
  const module = routeModule(path);
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  useEffect(() => {
    const sync = () => { void syncWarehouseQueue().catch(() => undefined); };
    sync();
    const timer = setInterval(sync, 15000);
    return () => clearInterval(timer);
  }, []);
  if (path.includes('/stock-count')) return <View><Text>Mobile stock count is unavailable. Use the approved warehouse stocktake workflow on web.</Text></View>;
  if (module && ([401, 403].includes(status ?? 0) || !query.data?.modules[module]?.usable)) return <View><Text>{query.isPending ? 'Loading configuration…' : 'This module is unavailable for your account.'}</Text></View>;
  return <>{children}</>;
}
