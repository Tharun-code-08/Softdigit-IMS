import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** Material requests (mobile 3.3, T2). */
export default function MaterialRequestsLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Material requests' }} />
      <Stack.Screen name="[id]" options={{ title: 'Material request' }} />
      <Stack.Screen name="new" options={{ title: 'New material request' }} />
    </Stack>
  );
}
