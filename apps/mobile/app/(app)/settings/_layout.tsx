import { Stack } from 'expo-router';
import { colors } from '@/theme';

export default function SettingsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Settings' }} />
      <Stack.Screen name="devices" options={{ title: 'Active Devices' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notification Preferences' }} />
    </Stack>
  );
}
