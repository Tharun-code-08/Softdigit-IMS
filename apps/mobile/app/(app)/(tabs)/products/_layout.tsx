import { Stack } from 'expo-router';
import { colors } from '@/theme';

export const unstable_settings = { initialRouteName: 'index' };

export default function ProductsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      {/* The list draws the shared AppBar. */}
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Products' }} />
      <Stack.Screen name="[id]" options={{ title: 'Product' }} />
      <Stack.Screen name="new" options={{ title: 'New product' }} />
    </Stack>
  );
}
