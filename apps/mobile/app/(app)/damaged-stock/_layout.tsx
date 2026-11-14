import { Stack } from 'expo-router';
import { colors } from '@/theme';

export default function DamagedStockLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Damaged Stock' }} />
      <Stack.Screen name="new" options={{ title: 'Report Damage' }} />
      <Stack.Screen name="[id]" options={{ title: 'Damage Report' }} />
    </Stack>
  );
}
