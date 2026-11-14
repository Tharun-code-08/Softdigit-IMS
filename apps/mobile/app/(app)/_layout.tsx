import { Redirect } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useAuthStore } from '@/store/authStore';
import { DrawerContent } from '@/components/DrawerContent';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useNotificationSetup, useNotificationListener } from '@/hooks/use-notifications';
import { colors } from '@/theme';
import { MobileConfigGate } from '@/components/MobileConfigGate';
import { useQueryLifecycle } from '@/lib/query-lifecycle';
import { OfflineBanner } from '@/components/OfflineBanner';
import { sectionRootOptions } from '@/components/HeaderButtons';

function NotificationInitializer() {
  useNotificationSetup();
  useNotificationListener();
  return null;
}

export default function AppLayout() {
  const accessToken = useAuthStore((s) => s.accessToken);
  useQueryLifecycle();

  if (!accessToken) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary>
        <MobileConfigGate>
        <NotificationInitializer />
        <Drawer
          drawerContent={(props) => (
            <DrawerContent onClose={() => props.navigation.closeDrawer()} />
          )}
          screenOptions={{
            headerShown: false,
            // Navigation lives in the bottom tabs (More replaces this drawer).
            swipeEnabled: false,
            drawerStyle: { width: 280, backgroundColor: colors.bg },
          }}
        >
          <Drawer.Screen name="(tabs)" options={{ title: 'Home' }} />
          <Drawer.Screen name="approvals" options={{ ...sectionRootOptions, title: 'Approvals', headerShown: true }} />
          <Drawer.Screen name="purchase-orders" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="goods-receipts" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="sales-orders" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="invoices" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="suppliers" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="customers" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="reports" options={{ drawerItemStyle: { display: 'none' } }} />
          <Drawer.Screen name="barcode-print" options={{ title: 'Print labels' }} />
          <Drawer.Screen name="search" options={{ drawerItemStyle: { display: 'none' } }} />
          {/* A single-file route has no stack of its own, so it needs the drawer's header to get back out. */}
          <Drawer.Screen name="notifications" options={{ ...sectionRootOptions, title: 'Notifications', headerShown: true }} />
          <Drawer.Screen name="alerts" options={{ ...sectionRootOptions, title: 'Low stock alerts', headerShown: true }} />
          <Drawer.Screen name="sync-status" options={{ ...sectionRootOptions, title: 'Sync status', headerShown: true }} />
        </Drawer>
        <OfflineBanner />
        </MobileConfigGate>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
