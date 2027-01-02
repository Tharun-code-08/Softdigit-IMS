import { Tabs } from 'expo-router';
import { hiddenUnless, tabBarOptions, tabIcon } from '@/components/TabBar';
import { useCrmSetup } from '@/hooks/use-crm';

/** The tabs of the CRM. Deals and chats are there only while the company uses them. */
export default function CrmTabs() {
  const features = useCrmSetup().doc?.features;
  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen name="index" options={{ title: 'My day', tabBarIcon: tabIcon('today', 'today-outline') }} />
      <Tabs.Screen name="leads" options={{ title: 'Leads', tabBarIcon: tabIcon('person-add', 'person-add-outline') }} />
      <Tabs.Screen name="deals" options={{ title: 'Deals', tabBarIcon: tabIcon('trending-up', 'trending-up-outline'), ...hiddenUnless(Boolean(features?.deals)) }} />
      <Tabs.Screen name="inbox" options={{ title: 'Chats', tabBarIcon: tabIcon('chatbubbles', 'chatbubbles-outline'), ...hiddenUnless(Boolean(features?.inbox)) }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: tabIcon('grid', 'grid-outline') }} />
    </Tabs>
  );
}
