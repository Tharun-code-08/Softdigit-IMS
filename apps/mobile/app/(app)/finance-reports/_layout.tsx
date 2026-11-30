import { Stack } from 'expo-router';
import { colors } from '@/theme';

/** Accounting reports on the phone (mobile 2.2, N2), opened from Accounting › More › Reports. */
export default function FinanceReportsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="aging" options={{ title: 'Ageing' }} />
      <Stack.Screen name="profit-and-loss" options={{ title: 'Profit and loss' }} />
      <Stack.Screen name="balance-sheet" options={{ title: 'Balance sheet' }} />
    </Stack>
  );
}
