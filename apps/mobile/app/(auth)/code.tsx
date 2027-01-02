import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { CodeInput } from '@/components/CodeInput';
import { startPhoneSignIn, verifyPhoneSignIn } from '@/lib/session';
import { codeIsSpent, codeProblem, phoneErrorMessage, resendWait } from '@/lib/auth/phone-sign-in-rules';
import { extractApiError } from '@/lib/envelope';
import { useSignInStore } from '@/store/signInStore';
import { spacing, typography } from '@/theme';

/** Number sign-in, step 2 (mobile roadmap P3b): the 6-digit code from the text message. */
export default function PhoneCodeScreen() {
  const phone = useSignInStore((s) => s.phone);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const verifying = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!phone) return <Redirect href={'/(auth)/sign-in' as Href} />;
  const wait = resendWait(phone.sentAt, now);

  const back = () => {
    useSignInStore.getState().clear();
    if (router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  async function onVerify(value = code) {
    if (!phone || verifying.current) return;
    const problem = codeProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    verifying.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await verifyPhoneSignIn(phone.sent.ticket, value);
      if (result.status === 'mfa-required') {
        useSignInStore.getState().setChallenge(result.challenge, result.challenge.email ?? '');
        router.replace('/(auth)/two-step' as Href);
        return;
      }
      if (result.status === 'email-code') {
        useSignInStore.getState().setEmailStep(result.step);
        router.replace('/(auth)/email-code' as Href);
        return;
      }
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

  async function onResend() {
    if (!phone || wait > 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sent = await startPhoneSignIn(phone.digits);
      useSignInStore.getState().setPhone(phone.digits, sent);
      setCode('');
      setSpent(false);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      setError(phoneErrorMessage(status, extractApiError(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen isBare style={{ justifyContent: 'center' }}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>
          <Title style={styles.center}>Enter the code</Title>
          <Muted style={[styles.center, styles.gap]}>
            {`We sent a 6-digit code by text message to ${phone.sent.phoneMasked}. It works for 10 minutes.`}
          </Muted>
          {phone.sent.testMode ? (
            <Muted style={[styles.center, styles.test]}>Test mode: no text message is sent. Use the test code.</Muted>
          ) : null}
          <CodeInput
            testID="phone-code-input"
            accessibilityLabel="Code from the text message"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              if (error && !spent) setError(null);
            }}
            onComplete={(v) => void onVerify(v)}
            autoComplete="sms-otp"
            autoFocus
          />
          {error ? (
            <Text testID="phone-code-error" style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Button label="Continue" size="lg" onPress={() => void onVerify()} loading={busy} disabled={spent} />
          <Pressable onPress={() => void onResend()} disabled={wait > 0 || busy} style={styles.textButton} accessibilityRole="button">
            <Text style={[styles.link, wait > 0 && styles.disabled]}>{wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}</Text>
          </Pressable>
          <Pressable onPress={back} style={styles.textButton} accessibilityRole="button">
            <Text style={styles.muted}>Use a different number or sign in another way</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  center: { textAlign: 'center' },
  gap: { marginTop: spacing.sm, marginBottom: spacing.lg },
  test: { marginTop: -spacing.sm, marginBottom: spacing.md, fontSize: typography.size.xs },
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm, textAlign: 'center' },
  textButton: { marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  link: { textAlign: 'center', color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
  disabled: { color: colors.muted, fontWeight: '400' },
  muted: { textAlign: 'center', color: colors.muted, fontSize: typography.size.base },
});
