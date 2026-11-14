import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function GoodsIssuesLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Goods issues' }} />
      <Stack.Screen name="[id]" options={{ title: 'Goods issue' }} />
      <Stack.Screen name="new" options={{ title: 'New issue' }} />
    </Stack>
  );
}
