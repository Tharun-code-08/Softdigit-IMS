import { Redirect, Stack } from 'expo-router';
import { features } from '@/lib/feature-flags';
import { colors } from '@/theme';

export default function StockCountLayout() {
  // The drawer hides this module, but links and router.push could still reach it.
  if (!features.mobileStockCount) return <Redirect href="/(app)/(tabs)" />;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Stock Count' }} />
      <Stack.Screen name="[sessionId]/index" options={{ title: 'Count Session' }} />
      <Stack.Screen name="[sessionId]/review" options={{ title: 'Variance Review' }} />
      <Stack.Screen name="[sessionId]/result" options={{ title: 'Adjustment Posted' }} />
    </Stack>
  );
}
