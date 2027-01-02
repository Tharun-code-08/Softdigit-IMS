import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { CodeInput } from '@/components/CodeInput';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { useStepUpRequest } from '@/lib/auth/step-up';
import { codeWays, type StepUpOptions } from '@/lib/auth/step-up-rules';
import { spacing, typography } from '@/theme';

type Sent = { ticket: string; emailMasked: string; testMode: boolean };

/** The server's refusal of an emailed code for an account that has an authenticator app. */
const needsAuthenticator = (error: unknown) => describeError(error).code === 'STEP_UP_USE_AUTHENTICATOR';

/**
 * "Confirm it's you" with a code (mobile roadmap P10), when this phone has no key or the fingerprint
 * did not work: the authenticator code with two-step on, otherwise a code emailed to the account.
 * The action that asked for it continues once the code is accepted.
 */
export default function StepUpScreen() {
  const [options, setOptions] = useState<StepUpOptions | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finished = useRef(false);

  /** Answers the action that asked, once. */
  const settle = (token: string | null): boolean => {
    if (finished.current) return false;
    finished.current = true;
    useStepUpRequest.getState().waiting?.resolve(token);
    useStepUpRequest.getState().set(null);
    return true;
  };

  const finish = (token: string | null) => {
    if (settle(token) && router.canGoBack()) router.back();
  };

  async function loadOptions() {
    setError(null);
    try {
      setOptions(unwrapData<StepUpOptions>((await api.get('/me/step-up')).data));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load the ways to confirm. Try again.'));
    }
  }

  useEffect(() => {
    void loadOptions();
    // Leaving the screen any other way cancels the action that asked. It has already left, so
    // nothing more is closed.
    return () => void settle(null);
    // Once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The account has an authenticator after all: back to its code. */
  async function backToTheApp(message: string) {
    setSent(null);
    setCode('');
    await loadOptions();
    setError(message);
  }

  async function emailCode() {
    setError(null);
    setBusy(true);
    try {
      setSent(unwrapData<Sent>((await api.post('/me/step-up/email/start')).data));
    } catch (err) {
      const message = getApiErrorMessage(err, 'Could not send the code. Try again.');
      if (needsAuthenticator(err)) await backToTheApp(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(value = code) {
    if (busy || !/^\d{6}$/.test(value)) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.post('/me/step-up/code', { code: value, ...(sent ? { ticket: sent.ticket } : {}) });
      const pass = unwrapData<{ token: string }>(res.data);
      finish(pass?.token ?? null);
    } catch (err) {
      setCode('');
      const message = getApiErrorMessage(err, 'That code is not correct.');
      if (needsAuthenticator(err)) await backToTheApp(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  const ways = options ? codeWays(options) : null;
  const useAuthenticator = Boolean(ways?.authenticator) && !sent;

  return (
    <Screen isBare>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <Title style={styles.title}>Confirm it’s you</Title>
          {!options || !ways ? (
            error ? (
              <Button label="Try again" variant="secondary" onPress={() => void loadOptions()} />
            ) : (
              <View style={styles.loading}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            )
          ) : useAuthenticator ? (
            <>
              <Muted style={styles.gap}>Enter the 6-digit code from your authenticator app to continue.</Muted>
              <CodeInput testID="step-up-code" accessibilityLabel="Authenticator code" value={code} onChangeText={setCode} onComplete={(v) => void submit(v)} autoFocus />
              <Button label="Continue" size="lg" loading={busy} onPress={() => void submit()} />
              {ways.email ? (
                <Pressable onPress={() => void emailCode()} hitSlop={8} accessibilityRole="link" style={styles.link}>
                  <Text style={styles.linkText}>{`Email a code to ${options.emailMasked} instead`}</Text>
                </Pressable>
              ) : null}
            </>
          ) : sent ? (
            <>
              <Muted style={styles.gap}>{`We emailed a 6-digit code to ${sent.emailMasked}. It works for 10 minutes.`}</Muted>
              {sent.testMode ? <Muted style={styles.gap}>Test mode: use the test code.</Muted> : null}
              <CodeInput testID="step-up-email-code" accessibilityLabel="Code from the email" value={code} onChangeText={setCode} onComplete={(v) => void submit(v)} autoFocus />
              <Button label="Continue" size="lg" loading={busy} onPress={() => void submit()} />
              <Pressable onPress={() => void emailCode()} hitSlop={8} accessibilityRole="link" style={styles.link}>
                <Text style={styles.linkText}>Send a new code</Text>
              </Pressable>
            </>
          ) : ways.email ? (
            <>
              <Muted style={styles.gap}>{`This phone can’t confirm with your fingerprint right now. We’ll email a code to ${options.emailMasked}.`}</Muted>
              <Button label="Email me a code" size="lg" loading={busy} onPress={() => void emailCode()} />
            </>
          ) : (
            <Muted style={styles.gap}>This phone can’t confirm it right now. Do this on the website.</Muted>
          )}
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Pressable onPress={() => finish(null)} hitSlop={8} accessibilityRole="link" style={styles.link}>
            <Text style={styles.linkText}>Cancel</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingVertical: spacing.xl },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.danger, fontSize: typography.size.base, marginTop: spacing.sm, textAlign: 'center' },
  link: { alignSelf: 'center', marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
});
