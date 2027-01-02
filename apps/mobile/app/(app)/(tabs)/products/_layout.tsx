import { Stack } from 'expo-router';
import { MobileConfigGate } from '@/components/MobileConfigGate';
import { useHeaderOptions } from '@/hooks/use-bar-above';

export const unstable_settings = { initialRouteName: 'index' };

export default function ProductsLayout() {
  const options = useHeaderOptions();
  return (
    <MobileConfigGate route="products">
      <Stack screenOptions={options}>
        {/* The list draws the shared AppBar. */}
        <Stack.Screen name="index" options={{ headerShown: false, title: 'Products' }} />
        <Stack.Screen name="[id]" options={{ title: 'Product' }} />
        <Stack.Screen name="new" options={{ title: 'New product' }} />
        <Stack.Screen name="edit" options={{ title: 'Change product' }} />
      </Stack>
    </MobileConfigGate>
  );
}
