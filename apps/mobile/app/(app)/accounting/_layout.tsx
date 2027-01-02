import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { tabLabel } from '@/components/TabLabel';
import { useAppShell } from '@/hooks/use-apps';
import { colors } from '@/theme';
import { iconColor } from '@/lib/icon-color';

/**
 * Accounting on the phone (mobile 2.1): its own tabs, like Inventory's. Opened from the app
 * switcher; remembered as this person's app on this phone.
 */
export default function AccountingLayout() {
  useAppShell('accounting');
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primaryText,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabel: tabLabel,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, elevation: 0, shadowOpacity: 0 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'home' : 'home-outline'} size={size} color={iconColor(color)} /> }} />
      <Tabs.Screen name="bills" options={{ title: 'Bills', tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'receipt' : 'receipt-outline'} size={size} color={iconColor(color)} /> }} />
      <Tabs.Screen name="parties" options={{ title: 'Parties', tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'people' : 'people-outline'} size={size} color={iconColor(color)} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'grid' : 'grid-outline'} size={size} color={iconColor(color)} /> }} />
    </Tabs>
  );
}
