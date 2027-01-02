import { useState } from 'react';
import { Tabs, useRootNavigationState, useRoute } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { tabLabel } from '@/components/TabLabel';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { useAppShell } from '@/hooks/use-apps';
import { colors } from '@/theme';
import { iconColor } from '@/lib/icon-color';

/**
 * Standard bottom navigation: neutral surface, hairline top border, no
 * floating shadow, icon + label always visible, indigo when active and grey
 * otherwise. Safe areas are handled by the tab bar itself. Each main screen
 * draws its own AppBar (title, notifications, profile).
 */
export default function TabsLayout() {
  const user = useAuthStore((s) => s.user);
  const showProducts = hasPermission(user, 'product:read');
  // Mobile 2.1: remembered as this person's app; someone with Accounting only is sent there.
  useAppShell('inventory');
  // A product that is opened from another page, such as the chat, brings tabs of its own along. Back leads from it to that page, and not to Home first.
  const { key } = useRoute();
  const { routes } = useRootNavigationState();
  const [isFirst] = useState(routes.some(({ state }) => state?.routes[0]?.key === key));

  return (
    <Tabs
      backBehavior={isFirst ? 'firstRoute' : 'history'}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primaryText,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabel: tabLabel,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          elevation: 0,
          shadowOpacity: 0,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'home' : 'home-outline'} size={size} color={iconColor(color)} />,
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          title: 'Products',
          href: showProducts ? undefined : null,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'cube' : 'cube-outline'} size={size} color={iconColor(color)} />,
        }}
      />
      <Tabs.Screen
        name="transactions"
        options={{
          title: 'Transactions',
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons name={focused ? 'swap-vertical' : 'swap-vertical-outline'} size={size} color={iconColor(color)} />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'grid' : 'grid-outline'} size={size} color={iconColor(color)} />,
        }}
      />
    </Tabs>
  );
}
