import { useEffect, useState } from 'react';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { bootstrapSession } from '@/lib/session';
import { asyncStoragePersister, OFFLINE_KEPT_MS, queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';
// expo-router 56 has its own copy of the navigation theme (it no longer works with @react-navigation).
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { colors, isDark } from '@/theme';
import { ConfirmHost } from '@/components/ConfirmSheet';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ToastHost } from '@/components/Toast';
import { AppLockGate } from '@/components/AppLockGate';
import { installGlobalErrorHandlers } from '@/lib/error-reporting';
import { startCrashReporting } from '@/lib/crash-reporting';
import { TestBadge } from '@/components/TestBadge';
import { UpdateGate } from '@/components/UpdateGate';
import { EmptyState } from '@/components/ui';
import { currentVariant } from '@/lib/app-info';
import { lacksPracticeServer } from '@/lib/build-variant';

// Before anything renders, so errors during startup are captured too.
installGlobalErrorHandlers();
startCrashReporting();

/** A test build without a practice server and website address would use the live ones: it does not start. */
const noPracticeServer = lacksPracticeServer(currentVariant(), process.env.EXPO_PUBLIC_API_URL, process.env.EXPO_PUBLIC_WEB_URL);

/** Navigation colours (headers, drawer, screen backgrounds) from the app's tokens. */
const navigationTheme: Theme = {
  ...(isDark ? DarkTheme : DefaultTheme),
  colors: {
    ...(isDark ? DarkTheme : DefaultTheme).colors,
    primary: colors.primary,
    background: colors.bg,
    card: colors.card,
    text: colors.text,
    border: colors.border,
    notification: colors.dangerSolid,
  },
};

// mobile-config is saved too, so module access is known when the app starts offline; storage locations, because a
// goods receipt made offline needs one on every line.
const PERSISTED_KEYS = ['dashboard', 'products', 'alerts', 'shops', 'storage-locations', 'mobile-config'];

export default function RootLayout() {
  const [booting, setBooting] = useState(true);
  const initialized = useAuthStore((s) => s.initialized);

  useEffect(() => {
    if (noPracticeServer) return;
    bootstrapSession().finally(() => setBooting(false));
  }, []);

  if (noPracticeServer) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <EmptyState icon="construct-outline" title="Test build" message="This test build has no practice server set, so it does not start. Ask for a new one." />
        <TestBadge />
      </View>
    );
  }

  if (booting || !initialized) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: asyncStoragePersister,
        // Without this the saved copy is thrown away after a day.
        maxAge: OFFLINE_KEPT_MS,
        dehydrateOptions: {
          shouldDehydrateQuery: (query) => {
            const key = query.queryKey[0];
            // Keep data from an earlier success even if the latest refetch failed
            // (offline), or one failed refetch would wipe the saved copy.
            return query.state.data !== undefined && PERSISTED_KEYS.includes(key as string);
          },
        },
      }}
    >
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={isDark ? "light" : "dark"} />
        {/* "Update the app" lies over everything when this build is too old. Outside the error boundary,
            so an old build that fails on a screen can still be told to update. */}
        <UpdateGate>
          {/* Catches render errors on the sign-in screens and anything the (app) boundary misses. */}
          <ErrorBoundary>
            {/* The app lock covers every signed-in screen (not the sign-in screens). */}
            <AppLockGate>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="finish-setup" />
                <Stack.Screen name="welcome" />
                <Stack.Screen name="(app)" />
              </Stack>
            </AppLockGate>
          </ErrorBoundary>
        </UpdateGate>
        <TestBadge />
        <ConfirmHost />
        <ToastHost />
      </ThemeProvider>
    </PersistQueryClientProvider>
  );
}
