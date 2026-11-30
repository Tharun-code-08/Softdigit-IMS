import { Redirect, Stack } from 'expo-router';
import { features } from '@/lib/feature-flags';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** Credit notes (mobile 2.4, Q2): part of customer bills (the invoices module). */
export default function CreditNotesLayout() {
  if (!features.mobileInvoices) return <Redirect href="/(app)/(tabs)" />;

  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Credit notes' }} />
      <Stack.Screen name="[id]" options={{ title: 'Credit note' }} />
      <Stack.Screen name="new" options={{ title: 'Give credit' }} />
    </Stack>
  );
}
