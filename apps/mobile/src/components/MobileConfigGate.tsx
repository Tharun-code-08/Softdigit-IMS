import { useEffect, type ReactElement } from 'react';
import { Redirect, useCanGoBack, type Href } from 'expo-router';
import { NotOnThisPhone, Unavailable } from '@/components/Unavailable';
import { EmptyState, Screen } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { phoneApp } from '@/lib/apps/manifest';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { forgetHrData } from '@/lib/hr/hr-data';
import { opensForHrAlone, worksOnlyForHr } from '@/lib/hr/who';
import { configRefused, gateFor, givesWay, ROUTE_RULES } from '@/lib/route-gates';
import { useAuthStore } from '@/store/authStore';

/** The way out for somebody who has no other app to go to. */
const MY_ACCOUNT = { label: 'My account', href: '/settings' as Href };

/**
 * Stands in front of a page of the signed-in app: the page opens only while its module is usable
 * and it is not switched off for phones (lib/route-gates). The page itself is not built otherwise,
 * however the person got there: a menu, a button, a notification or a link. Somebody who works only
 * for HR is led to HR from every page that is not theirs (lib/hr/who).
 */
export function MobileConfigGate({ route, children }: { route: string; children: ReactElement }) {
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  if (hrAlone && !opensForHrAlone(route)) return <Redirect href={phoneApp('hr').homeRoute} />;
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
  const canGoBack = useCanGoBack();
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const exit = hrAlone ? MY_ACCOUNT : undefined;
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const state = gateFor(route, {
    config: query.data,
    phoneOff,
    loading: query.isPending && query.fetchStatus === 'fetching',
    refused: configRefused(status, !!query.data),
  });

  const closesHr = route.split('/')[0] === 'hr' && state.kind !== 'open';
  // The HR pages are gone by then, so none of them asks again.
  useEffect(() => {
    if (closesHr) forgetHrData();
  }, [closesHr]);

  if (state.kind === 'open') return children;
  // Opened over another page, it says why it is closed. Inventory sends somebody with Accounting only there.
  if (!hrAlone && !canGoBack && givesWay(route, state)) return <Redirect href={'/(app)/(tabs)' as Href} />;
  if (state.kind === 'switched-off') return <NotOnThisPhone exit={exit} />;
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
      exit={exit}
    />
  );
}
