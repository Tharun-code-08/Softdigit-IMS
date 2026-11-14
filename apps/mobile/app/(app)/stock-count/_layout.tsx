import { Redirect, Stack } from 'expo-router';
import { features } from '@/lib/feature-flags';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function StockCountLayout() {
  if (!features.mobileStockCount) return <Redirect href="/(app)/(tabs)" />;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Stock counts' }} />
      <Stack.Screen name="new" options={{ title: 'New count' }} />
      <Stack.Screen name="[sessionId]/index" options={{ title: 'Count' }} />
      <Stack.Screen name="[sessionId]/review" options={{ title: 'Review' }} />
    </Stack>
  );
}
