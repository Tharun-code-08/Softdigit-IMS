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
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Goods Receipts' }} />
      <Stack.Screen name="new" options={{ title: 'New Goods Receipt' }} />
      <Stack.Screen name="[id]" options={{ title: 'Goods Receipt' }} />
    </Stack>
  );
}
