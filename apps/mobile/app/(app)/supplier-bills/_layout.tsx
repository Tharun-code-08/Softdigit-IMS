import { Stack } from 'expo-router';
import { colors } from '@/theme';

/** Supplier bills (mobile 2.4, Q3/Q4): the list lives in Accounting › Bills; these are a bill and the new-bill forms. */
export default function SupplierBillsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="[id]" options={{ title: 'Supplier bill' }} />
      <Stack.Screen name="new" options={{ title: 'New supplier bill' }} />
      <Stack.Screen name="from-receipt" options={{ title: 'Bill a goods receipt' }} />
    </Stack>
  );
}
