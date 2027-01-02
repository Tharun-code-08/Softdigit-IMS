import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { GoogleTermsNote } from '@/components/GoogleButton';
import { googleConfirmSignup } from '@/lib/session';
import { goAfterGoogle } from '@/lib/auth/google-sign-in';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSignInStore } from '@/store/signInStore';
import { NotOnThisPhone } from '@/components/Unavailable';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { spacing, typography } from '@/theme';

/**
 * Continue with Google on the sign-in screen found no account (mobile roadmap P5). Nothing is
 * created until the person says yes; then the account starts at "about you".
 */
export default function GoogleSignupScreen() {
  const step = useSignInStore((s) => s.googleStep);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signUpOff = usePhoneSwitchedOff('sign-up');

  if (!step || step.next !== 'signup-offer') return <Redirect href={'/(auth)/sign-in' as Href} />;
  if (signUpOff) return <NotOnThisPhone exit={{ label: 'Back to sign in', href: '/(auth)/sign-in' as Href }} />;
  const email = step.user?.email ?? 'this Google account';

  const back = () => {
    useSignInStore.getState().setGoogleStep(null);
    if (router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  async function onCreate() {
    if (busy || !step) return;
    setError(null);
    setBusy(true);
    try {
      const result = await googleConfirmSignup(step.ticket);
      useSignInStore.getState().setGoogleStep(null);
      goAfterGoogle(result);
    } catch (err) {
      setError(getApiErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen isBare style={{ justifyContent: 'center' }}>
      <ScrollView>
        <View style={styles.brand}>
          <AppLogo height={48} />
        </View>
        <Title style={styles.title}>Create an account?</Title>
        <Muted style={styles.gap}>{`No account uses ${email}. Create one with this Google account?`}</Muted>
        {error ? (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {step.signupAvailable ? (
          <>
            <Button label="Create my account" size="lg" onPress={() => void onCreate()} loading={busy} />
            <GoogleTermsNote />
          </>
        ) : (
          <Muted style={styles.gap}>New accounts cannot be created right now. Sign in with an existing account.</Muted>
        )}
        <Pressable onPress={back} hitSlop={8} accessibilityRole="link" style={styles.link}>
          <Text style={styles.linkText}>Use another account</Text>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm, textAlign: 'center' },
  link: { alignSelf: 'center', marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
});
