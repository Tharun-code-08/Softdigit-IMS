import { Tabs } from 'expo-router';
import { plusTab, tabBarOptions, tabIcon } from '@/components/TabBar';
import { useAppShell, useJobs } from '@/hooks/use-apps';

/**
 * Accounting on the phone (mobile 2.1): its own tabs, like Inventory's. Opened from the app
 * switcher; remembered as this person's app on this phone.
 */
export default function AccountingLayout() {
  useAppShell('accounting');
  const hasJobs = useJobs('accounting').length > 0;
  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home', 'home-outline') }} />
      <Tabs.Screen name="bills" options={{ title: 'Bills', tabBarIcon: tabIcon('receipt', 'receipt-outline') }} />
      <Tabs.Screen name="create" options={plusTab('accounting', hasJobs)} />
      <Tabs.Screen name="parties" options={{ title: 'Parties', tabBarIcon: tabIcon('people', 'people-outline') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: tabIcon('grid', 'grid-outline') }} />
    </Tabs>
  );
}
