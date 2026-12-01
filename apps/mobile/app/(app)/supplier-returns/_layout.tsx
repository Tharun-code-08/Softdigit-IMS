import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** Supplier returns (mobile 3.4, V3). */
export default function SupplierReturnsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Supplier returns' }} />
      <Stack.Screen name="[id]" options={{ title: 'Supplier return' }} />
      <Stack.Screen name="new" options={{ title: 'Return to supplier' }} />
    </Stack>
  );
}
