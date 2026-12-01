import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** Price quotes (mobile 3.2, R2). */
export default function QuotationsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Price quotes' }} />
      <Stack.Screen name="[id]" options={{ title: 'Price quote' }} />
      <Stack.Screen name="new" options={{ title: 'New price quote' }} />
    </Stack>
  );
}
