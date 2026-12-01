import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** The phone till (mobile 3.1): selling, the receipt, and the till's shift. */
export default function PosLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Point of sale' }} />
      <Stack.Screen name="receipt" options={{ title: 'Sale complete', headerBackVisible: false }} />
      <Stack.Screen name="shift" options={{ title: 'Till shift' }} />
    </Stack>
  );
}
