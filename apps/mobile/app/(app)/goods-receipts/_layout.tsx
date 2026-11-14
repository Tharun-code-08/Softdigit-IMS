import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function GoodsReceiptsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Goods receipts' }} />
      <Stack.Screen name="new" options={{ title: 'New goods receipt' }} />
      <Stack.Screen name="[id]" options={{ title: 'Goods receipt' }} />
    </Stack>
  );
}
