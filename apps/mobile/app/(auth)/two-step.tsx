import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { completeMfaLogin } from '@/lib/session';
import { api } from '@/api/client';
import { canUseAuthenticator, isChallengeExpired, parseMfaFactor } from '@/lib/mfa';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSignInStore } from '@/store/signInStore';
import { radius, spacing, typography } from '@/theme';

/** Second step of a sign-in for accounts with two-step verification on. */
export default function TwoStepScreen() {
  const challenge = useSignInStore((s) => s.challenge);
  const email = useSignInStore((s) => s.email);
  const [input, setInput] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  // Mobile-code accounts with an authenticator app too: "Use another method" leads to the app (MFA).
  const [useApp, setUseApp] = useState(false);
  const [otherOpen, setOtherOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);

  if (!challenge) return <Redirect href={'/(auth)/sign-in' as Href} />;
  const who = challenge.email ?? email;
  const sms = challenge.method === 'sms';
  const canUseApp = canUseAuthenticator(challenge);
  const showMobile = sms && !useApp;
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

  /** The way this sign-in is confirmed: the main way, the authenticator app, or a backup code. */
  function chooseWay(way: 'main' | 'app' | 'backup') {
    setUseApp(way === 'app');
    setUseBackupCode(way === 'backup');
    setOtherOpen(false);
    setInput('');
    setError(null);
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
    // The way is named only when there is a choice (an older server does not know the field).
    const parsed = parseMfaFactor(input, useBackupCode, canUseApp ? (useApp ? 'totp' : 'sms') : undefined);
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
    <Screen isBare style={{ justifyContent: 'center' }}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>
          <Title style={styles.center}>Two-step verification</Title>
          <Muted style={[styles.center, styles.gap]}>
            {otherOpen
              ? 'Choose another way to confirm it’s you.'
              : useBackupCode
                ? `Enter one of the backup codes you saved for ${who}.`
                : showMobile
                  ? sentNote ?? (challenge.codeSent ? `We sent a 6-digit code ${way(challenge.channel)} to ${challenge.phone}.` : `Tap “Resend code” to get a code on ${challenge.phone}.`)
                  : `Enter the 6-digit code from your authenticator app for ${who}.`}
          </Muted>
          {showMobile && !useBackupCode && !otherOpen && !challenge.codeSent && !sentNote && challenge.sendError ? (
            <Text style={styles.error} accessibilityRole="alert">{challenge.sendError}</Text>
          ) : null}
          {otherOpen ? (
            <View>
              <Pressable testID="mfa-use-app" accessibilityRole="button" onPress={() => chooseWay('app')} style={styles.option}>
                <Text style={styles.optionTitle}>Authenticator app (MFA)</Text>
                <Text style={styles.optionHint}>Enter the 6-digit code from your app.</Text>
              </Pressable>
              <Pressable testID="mfa-use-backup" accessibilityRole="button" onPress={() => chooseWay('backup')} style={styles.option}>
                <Text style={styles.optionTitle}>Backup code</Text>
                <Text style={styles.optionHint}>One of the single-use codes you saved.</Text>
              </Pressable>
              <Pressable accessibilityRole="button" testID="mfa-back-to-mobile" onPress={() => setOtherOpen(false)} style={styles.textButton}>
                <Text style={styles.link}>Back to the code from my mobile</Text>
              </Pressable>
            </View>
          ) : (
          <>
          <Input
            key={useBackupCode ? 'backup' : useApp ? 'app' : 'totp'}
            testID="mfa-code-input"
            accessibilityLabel={useBackupCode ? 'Backup code' : showMobile ? 'Code from your mobile' : 'Authenticator code'}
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
          {showMobile && !useBackupCode ? (
            <>
              <Pressable accessibilityRole="button" testID="mfa-resend" disabled={sending} onPress={() => void resend('sms')} style={styles.textButton}>
                <Text style={styles.link}>Resend code</Text>
              </Pressable>
              {challenge.availableMethods?.includes('whatsapp') ? (
                <Pressable accessibilityRole="button" testID="mfa-whatsapp" disabled={sending} onPress={() => void resend('whatsapp')} style={styles.textButton}>
                  <Text style={styles.link}>Send on WhatsApp instead</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
          {canUseApp && !useApp && !useBackupCode ? (
            <Pressable testID="mfa-other-method" accessibilityRole="button" onPress={() => setOtherOpen(true)} style={styles.textButton}>
              <Text style={styles.link}>Use another method</Text>
            </Pressable>
          ) : (
            <>
              {useApp || (useBackupCode && canUseApp) ? (
                <Pressable accessibilityRole="button" testID="mfa-use-mobile" onPress={() => chooseWay('main')} style={styles.textButton}>
                  <Text style={styles.link}>Use the code from my mobile</Text>
                </Pressable>
              ) : null}
              {useBackupCode && canUseApp ? (
                <Pressable accessibilityRole="button" testID="mfa-use-app-link" onPress={() => chooseWay('app')} style={styles.textButton}>
                  <Text style={styles.link}>Use the authenticator app (MFA)</Text>
                </Pressable>
              ) : null}
              {!useBackupCode ? (
                <Pressable accessibilityRole="button" testID="mfa-toggle-backup" onPress={() => chooseWay('backup')} style={styles.textButton}>
                  <Text style={styles.link}>Use a backup code instead</Text>
                </Pressable>
              ) : !canUseApp ? (
                <Pressable accessibilityRole="button" testID="mfa-toggle-backup" onPress={() => chooseWay('main')} style={styles.textButton}>
                  <Text style={styles.link}>{sms ? 'Use the code from my mobile' : 'Use authenticator code instead'}</Text>
                </Pressable>
              ) : null}
            </>
          )}
          </>
          )}
          <Pressable accessibilityRole="button" testID="mfa-back" onPress={backToSignIn} style={styles.textButton}>
            <Text style={styles.muted}>Back to sign in</Text>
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
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm },
  textButton: { marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  link: { textAlign: 'center', color: colors.primary, fontSize: typography.size.base },
  muted: { textAlign: 'center', color: colors.muted, fontSize: typography.size.base },
  option: { borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  optionTitle: { color: colors.text, fontSize: typography.size.md, fontWeight: '600' },
  optionHint: { color: colors.muted, fontSize: typography.size.sm, marginTop: 2 },
});
