import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button, Card, Input, Muted, Screen, Subtitle, colors, KeyboardAvoider } from '@/components/ui';
import { confirmAlert } from '@/components/ConfirmSheet';
import { changePassword } from '@/lib/session';
import { newPasswordProblem, PASSWORD_HELP } from '@/lib/auth/invite-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/**
 * Settings › Security › Password (mobile roadmap P11). Changing it asks "Confirm it's you" first
 * and then signs every device out, this phone too. An account made with Google has no password it
 * knows: it sets one with the emailed-code reset.
 */
export default function PasswordScreen() {
  const email = useAuthStore((s) => s.user?.email ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function submit() {
    const problem = current ? newPasswordProblem(next, again) : 'Enter your current password.';
    if (problem) {
      setError(problem);
      return;
    }
    confirmAlert('Change your password?', 'Every device is signed out, this phone too. Then you sign in with the new password.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Change password',
        onPress: async () => {
          setError(null);
          setBusy(true);
          try {
            await changePassword(current, next);
            router.replace('/' as Href);
          } catch (err) {
            setError(getApiErrorMessage(err, 'That did not work. Check your current password.'));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Subtitle>Change password</Subtitle>
          <Card style={styles.card}>
            <Input testID="password-current" label="Current password" placeholder="Current password" secureToggle autoComplete="password" textContentType="password" value={current} onChangeText={setCurrent} />
            <Input testID="password-new" label="New password" placeholder="New password" secureToggle autoComplete="new-password" textContentType="newPassword" value={next} onChangeText={setNext} />
            <Input testID="password-again" label="New password again" placeholder="New password again" secureToggle autoComplete="new-password" textContentType="newPassword" value={again} onChangeText={setAgain} />
            <Muted style={styles.help}>{PASSWORD_HELP}</Muted>
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Button label="Change password" size="lg" loading={busy} onPress={submit} />
          </Card>

          {/* The code goes by email: an account made with a number has none to send it to. */}
          {email ? (
            <>
              <Subtitle>No password yet?</Subtitle>
              <Card style={styles.card}>
                <Muted>If you made your account with Google or your number, set a password with a code sent to {email}.</Muted>
                <Button label="Set a password by email" variant="secondary" onPress={() => router.push({ pathname: '/(auth)/forgot-password', params: { email } } as never)} />
              </Card>
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  card: { gap: spacing.sm },
  help: { fontSize: 13 },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
