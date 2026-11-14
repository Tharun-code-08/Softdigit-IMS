import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function DamagedStockLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Damaged stock' }} />
      <Stack.Screen name="new" options={{ title: 'Report damage' }} />
      <Stack.Screen name="[id]" options={{ title: 'Damage report' }} />
    </Stack>
  );
}
