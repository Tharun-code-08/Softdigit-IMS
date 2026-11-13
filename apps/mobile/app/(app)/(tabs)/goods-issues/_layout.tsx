import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { tabRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function GoodsIssuesLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...tabRootOptions, title: 'Goods Issues' }} />
      <Stack.Screen name="[id]" options={{ title: 'Goods Issue' }} />
      <Stack.Screen name="new" options={{ title: 'New Issue' }} />
    </Stack>
  );
}
