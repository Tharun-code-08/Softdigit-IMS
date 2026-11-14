import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { bootstrapSession } from '@/lib/session';
import { asyncStoragePersister, queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';
import { colors } from '@/theme';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ToastHost } from '@/components/Toast';
import { installGlobalErrorHandlers } from '@/lib/error-reporting';

// Before anything renders, so errors during startup are captured too.
installGlobalErrorHandlers();

// mobile-config is saved too, so module access is known when the app starts offline.
const PERSISTED_KEYS = ['dashboard', 'products', 'alerts', 'shops', 'mobile-config'];

export default function RootLayout() {
  const [booting, setBooting] = useState(true);
  const initialized = useAuthStore((s) => s.initialized);

  useEffect(() => {
    bootstrapSession().finally(() => setBooting(false));
  }, []);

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
      <StatusBar style="dark" />
      {/* Catches render errors on the sign-in screens and anything the (app) boundary misses. */}
      <ErrorBoundary>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)/login" />
          <Stack.Screen name="(app)" />
        </Stack>
      </ErrorBoundary>
      <ToastHost />
    </PersistQueryClientProvider>
  );
}
