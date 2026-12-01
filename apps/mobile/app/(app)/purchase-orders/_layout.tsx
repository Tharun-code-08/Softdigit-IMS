import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function PurchaseOrdersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Purchase orders' }} />
      <Stack.Screen name="[id]" options={{ title: 'Purchase order' }} />
      <Stack.Screen name="new" options={{ title: 'New purchase order' }} />
    </Stack>
  );
}
