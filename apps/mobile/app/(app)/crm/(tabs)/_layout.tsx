import { StyleSheet } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { tabLabel } from '@/components/TabLabel';
import { useCrmSetup } from '@/hooks/use-crm';
import { iconColor } from '@/lib/icon-color';
import { colors } from '@/theme';

type Name = keyof typeof Ionicons.glyphMap;
const icon = (on: Name, off: Name) =>
  function TabIcon({ color, size, focused }: { color: Parameters<typeof iconColor>[0]; size: number; focused: boolean }) {
    return <Ionicons name={focused ? on : off} size={size} color={iconColor(color)} />;
  };

/** The tabs of the CRM. Deals and chats are there only while the company uses them. */
export default function CrmTabs() {
  const features = useCrmSetup().doc?.features;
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
      <Tabs.Screen name="index" options={{ title: 'My day', tabBarIcon: icon('today', 'today-outline') }} />
      <Tabs.Screen name="leads" options={{ title: 'Leads', tabBarIcon: icon('person-add', 'person-add-outline') }} />
      <Tabs.Screen name="deals" options={{ title: 'Deals', tabBarIcon: icon('trending-up', 'trending-up-outline'), ...(features?.deals ? {} : { href: null }) }} />
      <Tabs.Screen name="inbox" options={{ title: 'Chats', tabBarIcon: icon('chatbubbles', 'chatbubbles-outline'), ...(features?.inbox ? {} : { href: null }) }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('grid', 'grid-outline') }} />
    </Tabs>
  );
}
