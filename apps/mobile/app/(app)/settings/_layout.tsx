import { Stack } from 'expo-router';
import { colors } from '@/theme';
import { sectionRootOptions } from '@/components/HeaderButtons';

export const unstable_settings = { initialRouteName: 'index' };

export default function SettingsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
      }}
    >
      <Stack.Screen name="index" options={{ ...sectionRootOptions, title: 'Settings' }} />
      <Stack.Screen name="security" options={{ title: 'Security' }} />
      <Stack.Screen name="password" options={{ title: 'Password' }} />
      <Stack.Screen name="devices" options={{ title: 'Notification devices' }} />
      <Stack.Screen name="app-lock" options={{ title: 'App lock' }} />
      <Stack.Screen name="phone" options={{ title: 'Mobile number' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notification preferences' }} />
      <Stack.Screen name="business" options={{ title: 'Business details' }} />
      <Stack.Screen name="delete-account" options={{ title: 'Delete my account' }} />
    </Stack>
  );
}
