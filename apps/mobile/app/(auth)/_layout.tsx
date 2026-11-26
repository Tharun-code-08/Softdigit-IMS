import { Stack } from 'expo-router';
import { colors } from '@/theme';

/** Sign-in screens: sign in, two-step code, forgot password. */
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
