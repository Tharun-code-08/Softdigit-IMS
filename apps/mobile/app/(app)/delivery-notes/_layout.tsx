import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** Deliveries (mobile 3.2, R3): delivery notes from confirmed orders (dispatch module). */
export default function DeliveryNotesLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Deliveries' }} />
      <Stack.Screen name="[id]" options={{ title: 'Delivery note' }} />
      <Stack.Screen name="new" options={{ title: 'Deliver' }} />
    </Stack>
  );
}
