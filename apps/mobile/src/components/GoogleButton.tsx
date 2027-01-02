import { useState } from 'react';
import { Linking, StyleSheet, Text } from 'react-native';
import { Button, colors } from '@/components/ui';
import { getWebOrigin } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { openGoogle } from '@/lib/auth/google-sign-in';
import { googleErrorMessage } from '@/lib/auth/google-rules';
import { spacing, typography } from '@/theme';

/**
 * "Continue with Google" (mobile roadmap P5): opens Google in the phone's secure browser tab.
 * `purpose` login asks before creating an account; signup (the Create account screen) creates
 * one straight away. Problems are handed to `onError` in plain words.
 */
export function GoogleButton({ purpose, inviteToken, onError, label = 'Continue with Google' }: { purpose: 'login' | 'signup' | 'invite' | 'link'; inviteToken?: string; onError: (message: string | null) => void; label?: string }) {
  const [busy, setBusy] = useState(false);

  async function onPress() {
    if (busy) return;
    onError(null);
    setBusy(true);
    try {
      const outcome = await openGoogle(purpose, inviteToken);
      if (outcome === 'cancelled') onError(googleErrorMessage('cancelled'));
    } catch (err) {
      onError(getApiErrorMessage(err, 'Google sign-in could not start. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  return <Button label={label} variant="secondary" size="lg" icon="logo-google" onPress={() => void onPress()} loading={busy} />;
}

/** Shown under Google buttons that may create an account. */
export function GoogleTermsNote() {
  return (
    <Text style={styles.note}>
      By continuing with Google you agree to the{' '}
      <Text style={styles.link} accessibilityRole="link" onPress={() => void Linking.openURL(`${getWebOrigin()}/terms`)}>Terms of Service</Text> and the{' '}
      <Text style={styles.link} accessibilityRole="link" onPress={() => void Linking.openURL(`${getWebOrigin()}/privacy`)}>Privacy Policy</Text>.
    </Text>
  );
}

const styles = StyleSheet.create({
  note: { color: colors.muted, fontSize: typography.size.sm, textAlign: 'center', marginTop: spacing.sm, lineHeight: 18 },
  link: { color: colors.primaryText, fontWeight: '600' },
});
