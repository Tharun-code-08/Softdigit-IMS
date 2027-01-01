import { Stack } from 'expo-router';
import { sectionRootOptions } from '@/components/HeaderButtons';
import { useAppShell } from '@/hooks/use-apps';
import { colors } from '@/theme';

export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * The CRM on the phone (#1172): an app of its own beside Inventory and Accounting. Its tabs are in (tabs), and the page of a
 * lead, a deal or a chat opens over them. The gate in front of all of it closes with the module (lib/route-gates).
 */
export default function CrmLayout() {
  useAppShell('crm');
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="lead" options={{ ...sectionRootOptions, title: 'Lead' }} />
      <Stack.Screen name="lead-new" options={{ ...sectionRootOptions, title: 'Add lead' }} />
      <Stack.Screen name="deal" options={{ ...sectionRootOptions, title: 'Deal' }} />
      {/* This one puts the name of the person in place of the title. */}
      <Stack.Screen name="chat" options={{ ...sectionRootOptions, title: 'Chat' }} />
      <Stack.Screen name="tasks" options={{ ...sectionRootOptions, title: 'Tasks' }} />
      <Stack.Screen name="unsent" options={{ ...sectionRootOptions, title: 'Not sent yet' }} />
    </Stack>
  );
}
