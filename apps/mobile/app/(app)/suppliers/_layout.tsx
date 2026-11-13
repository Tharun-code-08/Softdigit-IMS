import { Redirect, Stack } from 'expo-router';
import { features } from '@/lib/feature-flags';
import { colors } from '@/theme';

export default function SuppliersLayout() {
  // The drawer hides this module, but links and router.push could still reach it.
  if (!features.mobileSuppliers) return <Redirect href="/(app)/(tabs)" />;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Suppliers' }} />
      <Stack.Screen name="[id]" options={{ title: 'Supplier' }} />
    </Stack>
  );
}
