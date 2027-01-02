import { useState } from 'react';
import { Tabs, useRootNavigationState, useRoute } from 'expo-router';
import { hiddenUnless, plusTab, tabBarOptions, tabIcon } from '@/components/TabBar';
import { useAppShell, useDocumentGroups, useJobs } from '@/hooks/use-apps';
import { useDocumentsNews } from '@/hooks/use-documents-news';
import { hasPermission } from '@/lib/permissions';
import { TAB_WORDS } from '@/lib/shell-words';
import { useAuthStore } from '@/store/authStore';

/** The tabs of Inventory (components/TabBar). Each main screen draws its own AppBar (title, notifications, profile). */
export default function TabsLayout() {
  const user = useAuthStore((s) => s.user);
  const showProducts = hasPermission(user, 'product:read');
  const hasDocuments = useDocumentGroups().length > 0;
  const hasJobs = useJobs('inventory').length > 0;
  // Mobile 2.1: remembered as this person's app; someone with Accounting only is sent there.
  useAppShell('inventory');
  useDocumentsNews({ hasDocuments, hasPlus: hasJobs });
  // A product that is opened from another page, such as the chat, brings tabs of its own along. Back leads from it to that page, and not to Home first.
  const { key } = useRoute();
  const { routes } = useRootNavigationState();
  const [isFirst] = useState(routes.some(({ state }) => state?.routes[0]?.key === key));

  return (
    <Tabs
      backBehavior={isFirst ? 'firstRoute' : 'history'}
      screenOptions={tabBarOptions}
    >
      <Tabs.Screen name="index" options={{ title: TAB_WORDS.home, tabBarIcon: tabIcon('home', 'home-outline') }} />
      <Tabs.Screen name="products" options={{ title: TAB_WORDS.products, tabBarIcon: tabIcon('cube', 'cube-outline'), ...hiddenUnless(showProducts) }} />
      <Tabs.Screen name="create" options={plusTab('inventory', hasJobs)} />
      <Tabs.Screen name="documents" options={{ title: TAB_WORDS.documents, tabBarIcon: tabIcon('documents', 'documents-outline'), ...hiddenUnless(hasDocuments) }} />
      <Tabs.Screen name="more" options={{ title: TAB_WORDS.more, tabBarIcon: tabIcon('grid', 'grid-outline') }} />
    </Tabs>
  );
}
