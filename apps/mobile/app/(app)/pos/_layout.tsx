import { Stack } from 'expo-router';
import { useHeaderOptions } from '@/hooks/use-bar-above';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

/** The till: selling, the receipt, its shift and its bills. By hand and not with `sectionLayout`, as there is no way back from a receipt into the sale. */
export default function PosLayout() {
  const options = useHeaderOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Point of sale' }} />
      <Stack.Screen name="receipt" options={{ title: 'Sale complete', headerBackVisible: false }} />
      <Stack.Screen name="shift" options={{ title: 'Till shift' }} />
      <Stack.Screen name="sales" options={{ title: 'Today’s sales' }} />
    </Stack>
  );
}
