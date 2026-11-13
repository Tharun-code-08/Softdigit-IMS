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
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Sales Orders' }} />
      <Stack.Screen name="[id]" options={{ title: 'Sales Order' }} />
    </Stack>
  );
}
