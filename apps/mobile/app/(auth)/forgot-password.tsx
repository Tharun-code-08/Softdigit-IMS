import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { api } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { newPasswordProblem } from '@/lib/auth/sign-in-rules';
import { spacing } from '@/theme';

type Step = 'email' | 'reset' | 'success';

/** Reset a forgotten password with a 6-digit code sent by email. */
export default function ForgotPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState(params.email ?? '');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const backToSignIn = () => router.replace('/(auth)/sign-in' as Href);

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
      await api.post('/auth/password-reset/otp/complete', { email: email.trim(), otp: code.trim(), newPassword });
      setStep('success');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset the password. Try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen style={{ justifyContent: 'center' }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>

          {step === 'email' && (
            <>
              <Title style={styles.center}>Reset your password</Title>
              <Muted style={[styles.center, styles.gap]}>We will email you a 6-digit code.</Muted>
              <Input
                label="Email"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                returnKeyType="done"
                placeholder="you@company.com"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={() => void onRequestCode()}
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button label="Send code" onPress={() => void onRequestCode()} loading={loading} />
              <Button label="Back to sign in" variant="ghost" onPress={backToSignIn} />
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
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button label="Set new password" onPress={() => void onReset()} loading={loading} />
              <Button label="Send a new code" variant="ghost" onPress={() => { setStep('email'); setCode(''); setError(null); }} />
            </>
          )}

          {step === 'success' && (
            <>
              <Title style={styles.center}>Password changed</Title>
              <Muted style={[styles.center, styles.gap]}>Sign in with your new password. Other devices signed in to this account have been signed out.</Muted>
              <Button label="Sign in" onPress={backToSignIn} />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  center: { textAlign: 'center' },
  gap: { marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.dangerSolid, fontSize: 14, marginBottom: spacing.sm },
});
