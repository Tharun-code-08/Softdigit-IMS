import { Stack } from 'expo-router';
import { useHeaderOptions } from '@/hooks/use-bar-above';

/** Accounting reports, opened from Accounting › More › Reports. They have no page of their own on top. */
export default function FinanceReportsLayout() {
  const options = useHeaderOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="aging" options={{ title: 'Ageing' }} />
      <Stack.Screen name="profit-and-loss" options={{ title: 'Profit and loss' }} />
      <Stack.Screen name="balance-sheet" options={{ title: 'Balance sheet' }} />
    </Stack>
  );
}
