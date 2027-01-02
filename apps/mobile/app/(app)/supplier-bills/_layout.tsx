import { Stack } from 'expo-router';
import { useHeaderOptions } from '@/hooks/use-bar-above';

/** Supplier bills (mobile 2.4, Q3/Q4): the list lives in Accounting › Bills; these are a bill and the new-bill forms. */
export default function SupplierBillsLayout() {
  const options = useHeaderOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="[id]" options={{ title: 'Supplier bill' }} />
      <Stack.Screen name="new" options={{ title: 'New supplier bill' }} />
      <Stack.Screen name="from-receipt" options={{ title: 'Bill a goods receipt' }} />
    </Stack>
  );
}
