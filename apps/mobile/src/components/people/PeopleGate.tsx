import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { Unavailable } from '@/components/Unavailable';
import { Screen } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { serverCan } from '@/lib/server-can';

/** In front of every page about the people of the company: for whoever looks after the users, and with a server that knows these pages. */
export function PeopleGate({ children }: { children: ReactNode }) {
  const settings = useMobileConfig({ passive: true });
  function page(): ReactNode {
    if (serverCan(settings.data, 'people')) return children;
    if (settings.data) return <Unavailable icon="people-outline" message="The people of your company are on the website for now, in Settings, under Users." />;
    return <Screen>{settings.isPending ? <DetailSkeleton /> : <ErrorState message="Could not load your settings." onRetry={() => void settings.refetch()} />}</Screen>;
  }
  return <PermissionGate permission="user:manage">{page()}</PermissionGate>;
}
