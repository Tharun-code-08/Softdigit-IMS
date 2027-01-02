import { Redirect, Stack, type Href } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useAuthStore } from '@/store/authStore';
import { useAccessStore } from '@/store/accessStore';
import { AskAiButton } from '@/components/AskAiButton';
import { HrOnlyScreen } from '@/components/HrOnlyScreen';
import { OpeningScreen } from '@/components/OpeningScreen';
import { HrCodeWindow } from '@/components/hr/HrCodeWindow';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { colors } from '@/theme';
import { gateScreenLayout } from '@/components/MobileConfigGate';
import { useQueryLifecycle } from '@/lib/query-lifecycle';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ReadOnlyBanner } from '@/components/ReadOnlyBanner';
import { ServiceNoticeBanner } from '@/components/ServiceNoticeBanner';
import { HeaderBackButton, sectionRootOptions } from '@/components/HeaderButtons';
import { needsSetup, setupRoute } from '@/lib/auth/start-route';
import { SectionOfPage } from '@/hooks/use-ask-ai';
import { useCompanyClock } from '@/hooks/use-company-clock';
import { useHrAloneJobs, useSignedInJobs } from '@/hooks/use-signed-in-jobs';
import { ASK_WORDS } from '@/lib/assistant-words';
import { keptToHrApp, worksOnlyForHr } from '@/lib/hr/who';

/**
 * "Today" is the day of the company on every page (lib/kit/clock). It stands before the pages, so that it is drawn first. The
 * pages are not built anew for another zone: what is typed in them would be lost.
 */
function CompanyClock() {
  useCompanyClock();
  return null;
}

/** The jobs stand outside the page gates, and apart from the pages: what one of them hears draws no page anew. */
function SignedInJobs() {
  useSignedInJobs();
  return null;
}

function HrAloneJobs() {
  useHrAloneJobs();
  return null;
}

/** Every page goes through the gate, and learns which section it stands in. */
const pageLayout = (page: Parameters<typeof gateScreenLayout>[0]) => <SectionOfPage.Provider value={page.route.name}>{gateScreenLayout(page)}</SectionOfPage.Provider>;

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
          <Stack key={user?.companyId ?? 'none'} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} screenLayout={pageLayout}>
            <Stack.Screen name="(tabs)" options={{ title: 'Home' }} />
            {/* Single-file routes have no stack of their own, so they take this stack's header. */}
            <Stack.Screen name="notifications" options={{ ...sectionRootOptions, title: 'Notifications', headerShown: true }} />
            <Stack.Screen name="statement" options={{ title: 'Statement', headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
            <Stack.Screen name="record-payment" options={{ title: 'Receive payment', headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
            <Stack.Screen name="alerts" options={{ ...sectionRootOptions, title: 'Alerts', headerShown: true }} />
            <Stack.Screen name="low-stock" options={{ ...sectionRootOptions, title: 'Low stock', headerShown: true }} />
            <Stack.Screen name="stock-movements" options={{ ...sectionRootOptions, title: 'Movements', headerShown: true }} />
            <Stack.Screen name="pick-bill" options={{ ...sectionRootOptions, title: 'Receive payment', headerShown: true }} />
            {/* It comes up over the page it was opened from, which stays as it is, and goes down to it again. No `modal`: a record that is opened from an
                answer lies over it, and would become one too. */}
            <Stack.Screen name="assistant" options={{ title: 'Ask AI', headerShown: true, animation: 'slide_from_bottom', headerLeft: () => <HeaderBackButton icon="chevron-down" label={ASK_WORDS.close} /> }} />
            <Stack.Screen name="support" options={{ ...sectionRootOptions, title: 'Support', headerShown: true }} />
            <Stack.Screen name="sync-status" options={{ ...sectionRootOptions, title: 'Not sent yet', headerShown: true }} />
          </Stack>
          <HrCodeWindow />
          {/* Before the messages, which lie over it. */}
          {hrAlone ? null : <AskAiButton />}
          <OfflineBanner />
          {hrAlone ? null : <ServiceNoticeBanner />}
          <ReadOnlyBanner />
        </>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
