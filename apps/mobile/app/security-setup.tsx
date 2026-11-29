import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Button, Card, Muted, Screen, Subtitle, Title, colors } from '@/components/ui';
import { CodeInput } from '@/components/CodeInput';
import { showToast } from '@/components/Toast';
import { confirmTwoStepSetup, logoutSession, newBackupCodes, startTwoStepSetup, turnOffTwoStep, type TwoStepSetup } from '@/lib/session';
import { refreshStage } from '@/lib/welcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { AUTHENTICATOR_APPS, backupCodesText, canContinueFromCodes, groupedKey, isAuthenticatorLink, isSixDigits, twoStepMode } from '@/lib/two-step-rules';
import { useAuthStore } from '@/store/authStore';
import { registerStepUpKey } from '@/lib/auth/step-up';
import { spacing } from '@/theme';

/**
 * Two-step verification in the phone app (mobile roadmap P12).
 * - setup: the set-up step for roles that must use it (the server holds them here), or from
 *   Settings › Security. Open the authenticator app with the server's link, or type the key, or
 *   scan the QR from another device; confirm with a code; keep the backup codes.
 * - backup / off (from Settings): the authenticator code (after "Confirm it's you"), then new
 *   backup codes, or two-step off.
 */
export default function SecuritySetupScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode = twoStepMode(params.mode);
  const user = useAuthStore((s) => s.user);
  const atStage = user?.onboardingStage === 'SECURITY';
  const [setup, setSetup] = useState<TwoStepSetup | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'setup') return;
    void startTwoStepSetup()
      .then(setSetup)
      .catch((err) => setError(getApiErrorMessage(err, 'Could not start the set-up. Try again.')));
  }, [mode]);

  async function openApp() {
    if (!setup || !isAuthenticatorLink(setup.otpAuthUrl)) return;
    try {
      await Linking.openURL(setup.otpAuthUrl);
    } catch {
      setNote(`No authenticator app on this phone. Install ${AUTHENTICATOR_APPS} (free), then tap again, or type the key below.`);
    }
  }

  async function submit(value = code) {
    if (busy || !isSixDigits(value)) {
      if (!isSixDigits(value)) setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      if (mode === 'setup' && setup) setCodes(await confirmTwoStepSetup(setup.challengeToken, value));
      else if (mode === 'backup') setCodes(await newBackupCodes(value));
      else if (mode === 'off') {
        await turnOffTwoStep(value);
        showToast('Two-step verification is off');
        router.back();
      }
    } catch (err) {
      setCode('');
      setError(getApiErrorMessage(err, 'That code is not correct.'));
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!canContinueFromCodes(codes, saved)) return;
    if (atStage) {
      setBusy(true);
      try {
        await refreshStage();
      } finally {
        setBusy(false);
      }
      // Set-up done: now this phone may register its step-up key (one fingerprint prompt).
      if (user) void registerStepUpKey(user.id);
      router.replace('/' as Href);
      return;
    }
    showToast(mode === 'backup' ? 'New backup codes are ready' : 'Two-step verification is on');
    router.back();
  }

  const title = mode === 'off' ? 'Turn off two-step' : mode === 'backup' ? 'New backup codes' : 'Set up two-step';

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Title style={styles.center}>{codes.length ? 'Save your backup codes' : title}</Title>

          {codes.length ? (
            <>
              <Muted style={styles.center}>Each code works once, if you can’t use your authenticator app. Keep them somewhere safe; they are not shown again.</Muted>
              <Card style={styles.codes}>
                {codes.map((c) => (
                  <Text key={c} selectable style={styles.code}>{c}</Text>
                ))}
              </Card>
              <Button label="Share or save" icon="share-outline" variant="secondary" onPress={() => void Share.share({ message: backupCodesText(codes, user?.email ?? '') })} />
              <Pressable style={styles.check} onPress={() => setSaved(!saved)} accessibilityRole="checkbox" accessibilityState={{ checked: saved }} testID="two-step-saved">
                <Ionicons name={saved ? 'checkbox' : 'square-outline'} size={24} color={saved ? colors.primary : colors.muted} />
                <Text style={styles.checkText}>I’ve saved my backup codes</Text>
              </Pressable>
              <Button label="Continue" size="lg" loading={busy} disabled={!canContinueFromCodes(codes, saved)} onPress={() => void finish()} />
            </>
          ) : mode === 'setup' && !setup ? (
            error ? null : (
              <View style={styles.loading}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            )
          ) : (
            <>
              {mode === 'setup' && setup ? (
                <>
                  <Muted style={styles.center}>
                    {atStage ? 'Your role needs two-step verification. ' : ''}Add SoftdigitIMS to an authenticator app, then enter the code it shows.
                  </Muted>
                  <Button label="Open in authenticator app" icon="open-outline" size="lg" onPress={() => void openApp()} />
                  {note ? <Muted style={styles.center}>{note}</Muted> : null}
                  <Card style={styles.card}>
                    <Subtitle>Or type this key</Subtitle>
                    <Text selectable style={styles.key} testID="two-step-key">{groupedKey(setup.manualCode)}</Text>
                    <Muted style={styles.small}>Press and hold to copy.</Muted>
                    {setup.qrCodeDataUrl ? (
                      <>
                        <Subtitle>Or scan from another device</Subtitle>
                        <Image source={{ uri: setup.qrCodeDataUrl }} style={styles.qr} accessibilityLabel="QR code for your authenticator app" />
                      </>
                    ) : null}
                  </Card>
                </>
              ) : (
                <Muted style={styles.center}>
                  {mode === 'off' ? 'Sign-ins will no longer ask for an authenticator code. Enter a code from your app to turn it off.' : 'Your old backup codes stop working. Enter a code from your authenticator app.'}
                </Muted>
              )}
              <CodeInput testID="two-step-code" accessibilityLabel="Authenticator code" value={code} onChangeText={(v) => { setCode(v); if (error) setError(null); }} onComplete={(v) => void submit(v)} />
              <Button label={mode === 'off' ? 'Turn off' : 'Confirm'} size="lg" loading={busy} onPress={() => void submit()} />
            </>
          )}

          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          {atStage && !codes.length ? (
            <Button label="Sign out" variant="ghost" onPress={() => void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href))} />
          ) : !atStage && !codes.length ? (
            <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingVertical: spacing.xl },
  center: { textAlign: 'center' },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  card: { gap: spacing.sm, alignItems: 'center' },
  key: { fontSize: 18, fontWeight: '700', letterSpacing: 1, color: colors.text, textAlign: 'center' },
  small: { fontSize: 12 },
  qr: { width: 200, height: 200 },
  codes: { gap: spacing.xs, alignItems: 'center' },
  code: { fontSize: 18, fontWeight: '600', letterSpacing: 2, color: colors.text },
  check: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  checkText: { color: colors.text, fontSize: 15, flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14, textAlign: 'center' },
});
