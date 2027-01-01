import { Stack } from 'expo-router';
import { AccountDeletion } from '@/components/AccountDeletion';
import { sectionRootOptions } from '@/components/HeaderButtons';
import { colors } from '@/theme';

/** The same page for someone who has not finished signing up, or may not use the rest of the app. */
export default function DeleteAccountScreen() {
  return (
    <>
      <Stack.Screen options={{ ...sectionRootOptions, headerShown: true, title: 'Delete my account', headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
      <AccountDeletion />
    </>
  );
}
