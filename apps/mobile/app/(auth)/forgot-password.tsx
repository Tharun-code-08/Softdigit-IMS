import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { showToast } from '@/components/Toast';
import { api } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { newPasswordProblem } from '@/lib/auth/sign-in-rules';
import { setEmailHint } from '@/lib/auth/legacy-cleanup';
import { completePasswordReset } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { useSignInStore } from '@/store/signInStore';
import { spacing, typography } from '@/theme';

type Step = 'email' | 'reset';

/** Reset a forgotten password with a 6-digit code sent by email, and be signed in. */
export default function ForgotPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [step, setStep] = useState<Step>('email');
  const [typedEmail, setEmail] = useState(params.email ?? '');
  // Signed in (from Settings): only that account's password. Another email would sign this person out.
  const ownEmail = useAuthStore((s) => (s.accessToken ? s.user?.email : undefined));
  const email = ownEmail || typedEmail;
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));

  // Settings opens this screen too: then Back returns there.
  const back = () => {
    if (signedIn && router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  async function onRequestCode() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter the email you sign in with.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await api.post('/auth/password-reset/request', { email: email.trim(), method: 'otp' });
      setStep('reset');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send the code. Try again.'));
    } finally {
      setLoading(false);
    }
  }

  async function onReset() {
    if (loading) return;
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    const problem = newPasswordProblem(newPassword, confirmPassword);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const result = await completePasswordReset(email.trim(), code.trim(), newPassword);
      await setEmailHint(email);
      showToast('Password changed');
      if (result.status === 'mfa-required') {
        useSignInStore.getState().setChallenge(result.challenge, email.trim());
        router.replace('/(auth)/two-step' as Href);
        return;
      }
      router.replace('/');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset the password. Try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen isBare style={{ justifyContent: 'center' }}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>

          {step === 'email' && (
            <>
              <Title style={styles.center}>Reset your password</Title>
              <Muted style={[styles.center, styles.gap]}>We will email you a 6-digit code. A new password signs your other devices out.</Muted>
              <Input
                label="Email"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                returnKeyType="done"
                placeholder="you@company.com"
                value={email}
                editable={!ownEmail}
                onChangeText={setEmail}
                onSubmitEditing={() => void onRequestCode()}
              />
              {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
              <Button label="Send code" onPress={() => void onRequestCode()} loading={loading} />
              <Button label={signedIn ? 'Back' : 'Back to sign in'} variant="ghost" onPress={back} />
            </>
          )}

          {step === 'reset' && (
            <>
              <Title style={styles.center}>Enter the code</Title>
              <Muted style={[styles.center, styles.gap]}>
                {`If ${email.trim()} has an account, a 6-digit code is on its way. It works for 10 minutes.`}
              </Muted>
              <Input
                label="Code"
                placeholder="6-digit code"
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                returnKeyType="next"
                value={code}
                onChangeText={setCode}
                onSubmitEditing={() => passwordRef.current?.focus()}
                blurOnSubmit={false}
              />
              <Input
                ref={passwordRef}
                label="New password"
                placeholder="At least 10 characters"
                secureToggle
                textContentType="newPassword"
                returnKeyType="next"
                value={newPassword}
                onChangeText={setNewPassword}
                onSubmitEditing={() => confirmRef.current?.focus()}
                blurOnSubmit={false}
              />
              <Input
                ref={confirmRef}
                label="Confirm new password"
                placeholder="Type it again"
                secureToggle
                textContentType="newPassword"
                returnKeyType="done"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                onSubmitEditing={() => void onReset()}
              />
              {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
              <Button label="Set new password" onPress={() => void onReset()} loading={loading} />
              <Button label="Send a new code" variant="ghost" onPress={() => { setStep('email'); setCode(''); setError(null); }} />
            </>
          )}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  center: { textAlign: 'center' },
  gap: { marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm },
});
