import { Stack } from 'expo-router';
import { useHeaderOptions } from '@/hooks/use-bar-above';
import { sectionRootOptions } from '@/components/HeaderButtons';

export default function PaymentEntryLayout() {
  const options = useHeaderOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="[id]" options={{ ...sectionRootOptions, title: 'Payment entry' }} />
    </Stack>
  );
}
