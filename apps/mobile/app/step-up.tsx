import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Muted, Screen, Title, colors } from '@/components/ui';
import { CodeInput } from '@/components/CodeInput';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { getApiErrorMessage } from '@/lib/api-error';
import { useStepUpRequest } from '@/lib/auth/step-up';
import { spacing } from '@/theme';

type Options = { deviceKey: boolean; authenticator: boolean; emailMasked: string };
type Sent = { ticket: string; emailMasked: string; testMode: boolean };

/**
 * "Confirm it's you" with a code (mobile roadmap P10), when this phone has no key or the fingerprint
 * did not work: the authenticator code with two-step on, otherwise a code emailed to the account.
 * The action that asked for it continues once the code is accepted.
 */
export default function StepUpScreen() {
  const [options, setOptions] = useState<Options | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finished = useRef(false);

  const finish = (token: string | null) => {
    if (finished.current) return;
    finished.current = true;
    useStepUpRequest.getState().waiting?.resolve(token);
    useStepUpRequest.getState().set(null);
    if (router.canGoBack()) router.back();
  };

  useEffect(() => {
    void api
      .get('/me/step-up')
      .then((res) => setOptions(unwrapData<Options>(res.data)))
      .catch((err) => setError(getApiErrorMessage(err, 'Could not load the ways to confirm. Try again.')));
    // Leaving the screen any other way cancels the action that asked.
    return () => finish(null);
  }, []);

  async function emailCode() {
    setError(null);
    setBusy(true);
    try {
      setSent(unwrapData<Sent>((await api.post('/me/step-up/email/start')).data));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send the code. Try again.'));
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
      setError(getApiErrorMessage(err, 'That code is not correct.'));
    } finally {
      setBusy(false);
    }
  }

  const useAuthenticator = Boolean(options?.authenticator) && !sent;

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <Title style={styles.title}>Confirm it’s you</Title>
          {!options ? (
            error ? null : (
              <View style={styles.loading}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            )
          ) : useAuthenticator ? (
            <>
              <Muted style={styles.gap}>Enter the 6-digit code from your authenticator app to continue.</Muted>
              <CodeInput testID="step-up-code" accessibilityLabel="Authenticator code" value={code} onChangeText={setCode} onComplete={(v) => void submit(v)} autoFocus />
              <Button label="Continue" size="lg" loading={busy} onPress={() => void submit()} />
              <Pressable onPress={() => void emailCode()} hitSlop={8} accessibilityRole="link" style={styles.link}>
                <Text style={styles.linkText}>{`Email a code to ${options.emailMasked} instead`}</Text>
              </Pressable>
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
          ) : (
            <>
              <Muted style={styles.gap}>{`This phone can’t confirm with your fingerprint right now. We’ll email a code to ${options.emailMasked}.`}</Muted>
              <Button label="Email me a code" size="lg" loading={busy} onPress={() => void emailCode()} />
            </>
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
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingVertical: spacing.xl },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.dangerSolid, fontSize: 14, marginTop: spacing.sm, textAlign: 'center' },
  link: { alignSelf: 'center', marginTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.primaryText, fontSize: 14, fontWeight: '600' },
});
