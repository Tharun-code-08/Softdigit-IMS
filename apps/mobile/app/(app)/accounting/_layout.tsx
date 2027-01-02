import { Tabs } from 'expo-router';
import { plusTab, tabBarOptions, tabIcon } from '@/components/TabBar';
import { useAppShell, useJobs } from '@/hooks/use-apps';
import { TAB_WORDS } from '@/lib/shell-words';

/**
 * Accounting on the phone (mobile 2.1): its own tabs, like Inventory's. Opened from the app
 * switcher; remembered as this person's app on this phone.
 */
export default function AccountingLayout() {
  useAppShell('accounting');
  const hasJobs = useJobs('accounting').length > 0;
  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen name="index" options={{ title: TAB_WORDS.home, tabBarIcon: tabIcon('home', 'home-outline') }} />
      <Tabs.Screen name="bills" options={{ title: TAB_WORDS.bills, tabBarIcon: tabIcon('receipt', 'receipt-outline') }} />
      <Tabs.Screen name="create" options={plusTab('accounting', hasJobs)} />
      <Tabs.Screen name="parties" options={{ title: TAB_WORDS.parties, tabBarIcon: tabIcon('people', 'people-outline') }} />
      <Tabs.Screen name="more" options={{ title: TAB_WORDS.more, tabBarIcon: tabIcon('grid', 'grid-outline') }} />
    </Tabs>
  );
}
