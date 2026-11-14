import { Stack } from 'expo-router';
import { colors } from '@/theme';

export default function StockTransfersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Stock Transfers' }} />
      <Stack.Screen name="new" options={{ title: 'New Transfer' }} />
      <Stack.Screen name="[id]" options={{ title: 'Stock Transfer' }} />
    </Stack>
  );
}
