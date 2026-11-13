import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function ReturnsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Customer Returns' }} />
      <Stack.Screen name="new" options={{ title: 'New Return' }} />
      <Stack.Screen name="[id]" options={{ title: 'Customer Return' }} />
    </Stack>
  );
}
