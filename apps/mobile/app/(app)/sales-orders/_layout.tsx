import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function SalesOrdersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Sales orders' }} />
      <Stack.Screen name="[id]" options={{ title: 'Sales order' }} />
      <Stack.Screen name="new" options={{ title: 'New sales order' }} />
    </Stack>
  );
}
