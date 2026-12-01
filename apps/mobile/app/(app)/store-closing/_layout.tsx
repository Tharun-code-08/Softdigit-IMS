import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

/** Store closing (mobile 3.1, S2). */
export default function StoreClosingLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Store closing' }} />
    </Stack>
  );
}
