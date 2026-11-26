import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { CodeInput } from '@/components/CodeInput';
import { verifyPhoneEmailCode } from '@/lib/session';
import { codeIsSpent, codeProblem, phoneErrorMessage } from '@/lib/auth/phone-sign-in-rules';
import { extractApiError } from '@/lib/envelope';
import { useSignInStore } from '@/store/signInStore';
import { spacing } from '@/theme';

/**
 * Number sign-in on a phone the account does not remember yet (mobile roadmap A5/P3b): a code
 * sent to the account's email. After it, this phone is remembered.
 */
export default function EmailCodeScreen() {
  const step = useSignInStore((s) => s.emailStep);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [busy, setBusy] = useState(false);
  const verifying = useRef(false);

  if (!step) return <Redirect href={'/(auth)/sign-in' as Href} />;

  const startOver = () => {
    useSignInStore.getState().clear();
    router.replace('/(auth)/sign-in' as Href);
  };

  async function onVerify(value = code) {
    if (!step || verifying.current) return;
    const problem = codeProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    verifying.current = true;
    setBusy(true);
    setError(null);
    try {
      await verifyPhoneEmailCode(step.ticket, value);
      useSignInStore.getState().clear();
      router.replace('/');
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      const message = phoneErrorMessage(status, extractApiError(err));
      setError(message);
      setCode('');
      setSpent(codeIsSpent(message));
    } finally {
      verifying.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen style={{ justifyContent: 'center' }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>
          <Title style={styles.center}>Check your email</Title>
          <Muted style={[styles.center, styles.gap]}>
            {`This is the first time this phone signs in with your number. We emailed a 6-digit code to ${step.emailMasked}. After this, the phone is remembered.`}
          </Muted>
          {step.testMode ? (
            <Muted style={[styles.center, styles.test]}>Test mode: use the test code.</Muted>
          ) : null}
          <CodeInput
            testID="email-code-input"
            accessibilityLabel="Code from the email"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              if (error && !spent) setError(null);
            }}
            onComplete={(v) => void onVerify(v)}
            autoFocus
          />
          {error ? (
            <Text testID="email-code-error" style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {spent ? (
            <Button label="Start again" size="lg" onPress={startOver} />
          ) : (
            <Button label="Continue" size="lg" onPress={() => void onVerify()} loading={busy} />
          )}
          <Pressable onPress={startOver} style={styles.textButton} accessibilityRole="button">
            <Text style={styles.muted}>Back to sign in</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  center: { textAlign: 'center' },
  gap: { marginTop: spacing.sm, marginBottom: spacing.lg },
  test: { marginTop: -spacing.sm, marginBottom: spacing.md, fontSize: 12 },
  error: { color: colors.dangerSolid, fontSize: 14, marginBottom: spacing.sm, textAlign: 'center' },
  textButton: { marginTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  muted: { textAlign: 'center', color: colors.muted, fontSize: 14 },
});
