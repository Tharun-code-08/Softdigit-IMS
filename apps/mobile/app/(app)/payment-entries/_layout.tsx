import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export default function PaymentEntryLayout() {
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
      <Stack.Screen name="[id]" options={{ ...sectionRootOptions, title: 'Payment entry' }} />
    </Stack>
  );
}
