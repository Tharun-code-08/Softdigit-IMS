import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { completeMfaLogin } from '@/lib/session';
import { api } from '@/api/client';
import { isChallengeExpired, parseMfaFactor } from '@/lib/mfa';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSignInStore } from '@/store/signInStore';
import { spacing } from '@/theme';

/** Second step of a sign-in for accounts with two-step verification on. */
export default function TwoStepScreen() {
  const challenge = useSignInStore((s) => s.challenge);
  const email = useSignInStore((s) => s.email);
  const [input, setInput] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);

  if (!challenge) return <Redirect href={'/(auth)/sign-in' as Href} />;
  const who = challenge.email ?? email;
  const sms = challenge.method === 'sms';
  const way = (channel: 'sms' | 'whatsapp' | null | undefined) => (channel === 'whatsapp' ? 'on WhatsApp' : 'by text message');

  /** Accounts on mobile codes: send the code again, by text or on WhatsApp. */
  async function resend(channel: 'sms' | 'whatsapp') {
    if (!challenge || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await api.post('/auth/mfa/login/send', { challengeToken: challenge.challengeToken, channel });
      const sent = (res.data?.data ?? res.data) as { channel: 'sms' | 'whatsapp'; phone: string };
      setSentNote(`We sent a new code ${way(sent.channel)} to ${sent.phone}.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send the code. Try again.'));
    } finally {
      setSending(false);
    }
  }

  const backToSignIn = () => {
    useSignInStore.getState().clear();
    if (router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  async function onVerify() {
    if (!challenge || verifying) return;
    if (isChallengeExpired(challenge)) {
      setError('This step has expired. Sign in again.');
      return;
    }
    const parsed = parseMfaFactor(input, useBackupCode);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setVerifying(true);
    try {
      await completeMfaLogin(challenge.challengeToken, parsed.factor);
      useSignInStore.getState().clear();
      router.replace('/');
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      const message = getApiErrorMessage(err, status ? 'That code did not work. Try again.' : 'Could not reach the server. Try again.');
      setError(message);
      setInput('');
      // A locked or expired challenge cannot be retried: the password step has to run again.
      if (/too many|expired|start again|sign in again/i.test(message)) {
        useSignInStore.getState().setChallenge({ ...challenge, expiresAt: new Date(0).toISOString() }, email);
      }
    } finally {
      setVerifying(false);
    }
  }

  return (
    <Screen style={{ justifyContent: 'center' }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>
          <Title style={styles.center}>Two-step verification</Title>
          <Muted style={[styles.center, styles.gap]}>
            {useBackupCode
              ? `Enter one of the backup codes you saved for ${who}.`
              : sms
                ? sentNote ?? (challenge.codeSent ? `We sent a 6-digit code ${way(challenge.channel)} to ${challenge.phone}.` : `Tap Resend to get a code on ${challenge.phone}.`)
                : `Enter the 6-digit code from your authenticator app for ${who}.`}
          </Muted>
          {sms && !useBackupCode && !challenge.codeSent && !sentNote && challenge.sendError ? (
            <Text style={styles.error}>{challenge.sendError}</Text>
          ) : null}
          <Input
            key={useBackupCode ? 'backup' : 'totp'}
            testID="mfa-code-input"
            accessibilityLabel={useBackupCode ? 'Backup code' : sms ? 'Code from your mobile' : 'Authenticator code'}
            placeholder={useBackupCode ? 'Backup code (e.g. ABCD-EFGH)' : '6-digit code'}
            value={input}
            onChangeText={setInput}
            autoFocus
            autoCorrect={false}
            autoCapitalize={useBackupCode ? 'characters' : 'none'}
            keyboardType={useBackupCode ? 'default' : 'number-pad'}
            textContentType="oneTimeCode"
            autoComplete={useBackupCode ? 'off' : 'one-time-code'}
            maxLength={useBackupCode ? 32 : 7}
            returnKeyType="done"
            onSubmitEditing={() => void onVerify()}
          />
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Button label="Verify" onPress={() => void onVerify()} loading={verifying} />
          {sms && !useBackupCode ? (
            <>
              <Pressable testID="mfa-resend" disabled={sending} onPress={() => void resend('sms')} style={styles.textButton}>
                <Text style={styles.link}>Resend code</Text>
              </Pressable>
              {challenge.availableMethods?.includes('whatsapp') ? (
                <Pressable testID="mfa-whatsapp" disabled={sending} onPress={() => void resend('whatsapp')} style={styles.textButton}>
                  <Text style={styles.link}>Send on WhatsApp instead</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
          <Pressable
            testID="mfa-toggle-backup"
            onPress={() => {
              setUseBackupCode(!useBackupCode);
              setInput('');
              setError(null);
            }}
            style={styles.textButton}
          >
            <Text style={styles.link}>{useBackupCode ? (sms ? 'Use the code from my mobile' : 'Use authenticator code instead') : 'Use a backup code instead'}</Text>
          </Pressable>
          <Pressable testID="mfa-back" onPress={backToSignIn} style={styles.textButton}>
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
  error: { color: colors.dangerSolid, fontSize: 14, marginBottom: spacing.sm },
  textButton: { marginTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  link: { textAlign: 'center', color: colors.primary, fontSize: 14 },
  muted: { textAlign: 'center', color: colors.muted, fontSize: 14 },
});
