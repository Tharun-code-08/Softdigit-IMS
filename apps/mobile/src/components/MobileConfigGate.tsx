import { type ReactNode, useEffect } from 'react';
import { usePathname } from 'expo-router';
import { routeModule, useMobileConfig } from '@/hooks/use-mobile-config';
import { syncWarehouseQueue } from '@/lib/warehouse-queue';
import { EmptyState, Screen } from '@/components/ui';
import { moduleBlockedMessage, type ModuleBlock } from '@/lib/auth/access-state';

export function MobileConfigGate({ children }: { children: ReactNode }) {
  const query = useMobileConfig();
  const path = usePathname();
  const module = routeModule(path);
  const response = (query.error as { response?: { status?: number } } | null)?.response;
  useEffect(() => {
    const sync = () => { void syncWarehouseQueue().catch(() => undefined); };
    sync();
    const timer = setInterval(sync, 15000);
    return () => clearInterval(timer);
  }, []);

  if (!module) return <>{children}</>;
  if (response && [401, 403].includes(response.status ?? 0)) return <Blocked />;
  if (query.data) {
    const entry = query.data.modules[module];
    return entry?.usable ? <>{children}</> : <Blocked module={entry} />;
  }
  if (query.isPending && query.fetchStatus === 'fetching') {
    return (
      <Screen>
        <EmptyState icon="hourglass-outline" message="Loading…" />
      </Screen>
    );
  }
  // The config could not be loaded and none is saved (for example offline on a
  // fresh install). The API still enforces modules, so let the screen render:
  // it shows its own offline state, and receipts/issues can still be queued.
  return <>{children}</>;
}

function Blocked({ module }: { module?: ModuleBlock }) {
  return (
    <Screen>
      <EmptyState
        icon={module?.blockedBy === 'plan' ? 'rocket-outline' : 'lock-closed-outline'}
        title={module?.blockedBy === 'plan' ? 'Upgrade to use this' : undefined}
        message={moduleBlockedMessage(module)}
      />
    </Screen>
  );
}
