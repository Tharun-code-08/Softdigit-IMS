import { Stack } from 'expo-router';
import { colors } from '@/theme';

/** Accounting reports, opened from Accounting › More › Reports. They have no page of their own on top. */
export default function FinanceReportsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="aging" options={{ title: 'Ageing' }} />
      <Stack.Screen name="profit-and-loss" options={{ title: 'Profit and loss' }} />
      <Stack.Screen name="balance-sheet" options={{ title: 'Balance sheet' }} />
    </Stack>
  );
}
