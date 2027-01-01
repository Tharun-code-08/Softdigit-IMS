import { useEffect } from 'react';
import { AppState } from 'react-native';
import { Redirect, Stack, type Href } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useAuthStore } from '@/store/authStore';
import { useAccessStore } from '@/store/accessStore';
import { HrOnlyScreen } from '@/components/HrOnlyScreen';
import { OpeningScreen } from '@/components/OpeningScreen';
import { HrCodeWindow } from '@/components/hr/HrCodeWindow';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useNotificationSetup, useNotificationListener } from '@/hooks/use-notifications';
import { colors } from '@/theme';
import { gateScreenLayout } from '@/components/MobileConfigGate';
import { syncWarehouseQueue } from '@/lib/warehouse-queue';
import { useQueryLifecycle } from '@/lib/query-lifecycle';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ReadOnlyBanner } from '@/components/ReadOnlyBanner';
import { ServiceNoticeBanner } from '@/components/ServiceNoticeBanner';
import { sectionRootOptions } from '@/components/HeaderButtons';
import { needsSetup, setupRoute } from '@/lib/auth/start-route';
import { useAppLockNotices } from '@/hooks/use-app-lock-notices';
import { useAddNumberPrompt } from '@/hooks/use-add-number-prompt';
import { useCompanyClock } from '@/hooks/use-company-clock';
import { useCrmSteps } from '@/hooks/use-crm-steps';
import { useKeptShop } from '@/hooks/use-kept-shop';
import { keptToHrApp, worksOnlyForHr } from '@/lib/hr/who';
import { removePickedCopies } from '@/lib/hr/pick-file';
import { removeHrFiles } from '@/lib/hr/share-file';

/** A file of HR that was shared, or a photo that was picked, just before the app was closed is still there, as only the app can take it away. */
function useNoFilesLeft() {
  useEffect(() => {
    removeHrFiles();
    removePickedCopies();
  }, []);
}

/**
 * "Today" is the day of the company on every page (lib/kit/clock). It stands before the pages, so that it is drawn first. The
 * pages are not built anew for another zone: what is typed in them would be lost.
 */
function CompanyClock() {
  useCompanyClock();
  return null;
}

/** What runs while someone is signed in, outside the page gates. */
function SignedInJobs() {
  useNoFilesLeft();
  useNotificationSetup();
  useNotificationListener();
  useAppLockNotices();
  useAddNumberPrompt();
  useKeptShop();
  useQueuedDocumentSync();
  useCrmSteps();
  return null;
}

/** The same for somebody who works only for HR: no stock, no documents to send later, and no number to sign in with. */
function HrAloneJobs() {
  useNoFilesLeft();
  useNotificationSetup();
  useNotificationListener();
  useAppLockNotices();
  return null;
}

/** How often a waiting document is tried again while the app stays in front. With none waiting the server is not asked. */
const RETRY_QUEUED_MS = 60_000;

/** Sends the receipts and issues saved while there was no signal: now, after a switch of company, when the app comes to
 * the front and from time to time while it stays there (a returning connection is handled in lib/query-lifecycle). */
function useQueuedDocumentSync() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  useEffect(() => {
    const sync = () => { void syncWarehouseQueue().catch(() => undefined); };
    sync();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, RETRY_QUEUED_MS);
    return () => {
      subscription.remove();
      clearInterval(retry);
    };
  }, [userId, companyId]);
}

export default function AppLayout() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const isUnconfirmed = useAuthStore((s) => s.isUnconfirmed);
  const staffCompanyId = useAccessStore((s) => s.staffCompanyId);
  useQueryLifecycle();

  if (!accessToken) {
    return <Redirect href="/(auth)/sign-in" />;
  }
  // A set-up step is pending: the server refuses the workspace until it is done.
  if (needsSetup(user)) {
    // It can be done by now, and the pages of the set-up do not look again.
    if (isUnconfirmed) return <OpeningScreen />;
    return <Redirect href={setupRoute(user?.onboardingStage) as Href} />;
  }
  // A staff login: the server refuses everything here, so no page is shown.
  if (keptToHrApp(user, staffCompanyId)) {
    return <HrOnlyScreen />;
  }
  const hrAlone = worksOnlyForHr(user);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary>
        <>
          <CompanyClock />
          {hrAlone ? <HrAloneJobs /> : <SignedInJobs />}
          {/* Navigation lives in the bottom tabs and the More tab; sections push onto this stack. Every
              page is checked as it opens (who works only for HR, module, phone switches), however the
              person got there. */}
          {/* Keyed by the company: after a switch no screen keeps what was typed in the other one. */}
          <Stack key={user?.companyId ?? 'none'} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} screenLayout={gateScreenLayout}>
            <Stack.Screen name="(tabs)" options={{ title: 'Home' }} />
            {/* Single-file routes have no stack of their own, so they take this stack's header. */}
            <Stack.Screen name="notifications" options={{ ...sectionRootOptions, title: 'Notifications', headerShown: true }} />
            <Stack.Screen name="statement" options={{ title: 'Statement', headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
            <Stack.Screen name="record-payment" options={{ title: 'Receive payment', headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
            <Stack.Screen name="alerts" options={{ ...sectionRootOptions, title: 'Low stock alerts', headerShown: true }} />
            <Stack.Screen name="assistant" options={{ ...sectionRootOptions, title: 'Ask AI', headerShown: true }} />
            <Stack.Screen name="support" options={{ ...sectionRootOptions, title: 'Support', headerShown: true }} />
            <Stack.Screen name="sync-status" options={{ ...sectionRootOptions, title: 'Sync status', headerShown: true }} />
          </Stack>
          <HrCodeWindow />
          <OfflineBanner />
          {hrAlone ? null : <ServiceNoticeBanner />}
          <ReadOnlyBanner />
        </>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
