import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** E-way bills (mobile 3.4, V4). */
export default function EwayBillsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'E-way bills' }} />
      <Stack.Screen name="[id]" options={{ title: 'E-way bill' }} />
      <Stack.Screen name="new" options={{ title: 'New e-way bill' }} />
    </Stack>
  );
}
