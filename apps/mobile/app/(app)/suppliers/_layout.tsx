import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function SuppliersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Suppliers' }} />
      <Stack.Screen name="[id]" options={{ title: 'Supplier' }} />
      <Stack.Screen name="edit" options={{ title: 'Supplier details' }} />
    </Stack>
  );
}
