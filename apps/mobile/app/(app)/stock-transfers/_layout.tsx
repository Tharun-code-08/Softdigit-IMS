import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function StockTransfersLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Stock transfers' }} />
      <Stack.Screen name="new" options={{ title: 'New transfer' }} />
      <Stack.Screen name="[id]" options={{ title: 'Stock transfer' }} />
    </Stack>
  );
}
