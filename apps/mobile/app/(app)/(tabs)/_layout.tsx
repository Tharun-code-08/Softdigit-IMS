import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Pressable } from 'react-native';
import { DrawerActions, useNavigation } from '@react-navigation/native';
import { useAuthStore } from '@/store/authStore';
import { useNotificationStore } from '@/store/notificationStore';
import { hasPermission } from '@/lib/permissions';
import { colors } from '@/theme';
import { FloatingTabBar, type TabBarProps } from '@/components/FloatingTabBar';

export default function TabsLayout() {
  const user = useAuthStore((s) => s.user);
  const navigation = useNavigation();
  const unreadCount = useNotificationStore((s) => s.unreadCount);

  const showProducts = hasPermission(user, 'product:read');
  const showGi = hasPermission(user, 'goods_issue:read');
  const showAlerts = hasPermission(user, 'report:view');

  return (
    <Tabs
      tabBar={(props: TabBarProps) => <FloatingTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { borderTopColor: colors.border },
        headerLeft: () => (
          <Pressable
            onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
            // 48dp target and a spoken name (the icon alone reads as nothing in TalkBack).
            style={{ marginLeft: 4, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            accessibilityRole="button"
            accessibilityLabel="Open navigation menu"
          >
            <Ionicons name="menu-outline" size={24} color={colors.text} />
          </Pressable>
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          // Home draws its own greeting header.
          headerShown: false,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'home' : 'home-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          headerShown: false,
          title: 'Products',
          href: showProducts ? undefined : null,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'cube' : 'cube-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="goods-issues"
        options={{
          headerShown: false,
          title: 'Issues',
          href: showGi ? undefined : null,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'exit' : 'exit-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Notifications',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'notifications' : 'notifications-outline'} size={size} color={color} />,
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
        }}
      />
      <Tabs.Screen
        name="alerts/index"
        options={{
          title: 'Alerts',
          href: showAlerts ? undefined : null,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'alert-circle' : 'alert-circle-outline'} size={size} color={color} />,
        }}
      />
    </Tabs>
  );
}
