import type { ReactElement } from 'react';
import { NotOnThisPhone, Unavailable } from '@/components/Unavailable';
import { EmptyState, Screen } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { configRefused, gateFor, ROUTE_RULES } from '@/lib/route-gates';

/**
 * Stands in front of a page of the signed-in app: the page opens only while its module is usable
 * and it is not switched off for phones (lib/route-gates). The page itself is not built otherwise,
 * however the person got there: a menu, a button, a notification or a link.
 */
export function MobileConfigGate({ route, children }: { route: string; children: ReactElement }) {
  // Pages without a rule are passed straight on.
  return route.split('/')[0] in ROUTE_RULES ? <RuledPage route={route}>{children}</RuledPage> : children;
}

/** For a navigator's `screenLayout`: every one of its screens goes through the gate. */
export function gateScreenLayout({ route, children }: { route: { name: string }; children: ReactElement }) {
  return <MobileConfigGate route={route.name}>{children}</MobileConfigGate>;
}

function RuledPage({ route, children }: { route: string; children: ReactElement }) {
  const query = useMobileConfig({ passive: true });
  const phoneOff = usePhoneOff();
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const state = gateFor(route, {
    config: query.data,
    phoneOff,
    loading: query.isPending && query.fetchStatus === 'fetching',
    refused: configRefused(status, !!query.data),
  });

  if (state.kind === 'open') return children;
  if (state.kind === 'switched-off') return <NotOnThisPhone />;
  if (state.kind === 'no-till') {
    return (
      <Screen>
        <EmptyState icon="restaurant-outline" message="This business sells from its canteen menu. Make these sales on the website." />
      </Screen>
    );
  }
  if (state.kind === 'loading') {
    return (
      <Screen>
        <EmptyState icon="hourglass-outline" message="Loading…" />
      </Screen>
    );
  }
  return (
    <Unavailable
      title={state.module?.blockedBy === 'plan' ? 'Not in your plan' : undefined}
      message={moduleBlockedMessage(state.module)}
    />
  );
}
