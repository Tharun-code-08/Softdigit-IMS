import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function CustomersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Customers' }} />
      <Stack.Screen name="[id]" options={{ title: 'Customer' }} />
      <Stack.Screen name="edit" options={{ title: 'Customer details' }} />
    </Stack>
  );
}
