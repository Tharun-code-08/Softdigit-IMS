import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { getApiOrigin } from '@/api/client';
import { loginWithCredentials } from '@/lib/session';
import { signInErrorMessage, validateSignIn } from '@/lib/auth/sign-in-rules';
import { getEmailHint, setEmailHint } from '@/lib/auth/legacy-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { useSignInStore } from '@/store/signInStore';
import { radius, spacing, typography } from '@/theme';

/**
 * Sign in (mobile roadmap P3a): email and password. The server opens the workspace used last
 * (switch in Settings). The mobile number (P3b) and "Continue with Google" (P5) are added
 * above the password form when their server parts exist.
 */
export default function SignInScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<TextInput>(null);
  const signedOutReason = useAccessStore((s) => s.signedOutReason);

  useEffect(() => {
    void getEmailHint().then((hint) => setEmail((current) => current || hint));
  }, []);

  async function onSignIn() {
    const problem = validateSignIn(email, password);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const result = await loginWithCredentials(email.trim(), password);
      await setEmailHint(email);
      setPassword('');
      if (result.status === 'mfa-required') {
        useSignInStore.getState().setChallenge(result.challenge, email.trim());
        router.push('/(auth)/two-step' as Href);
        return;
      }
      router.replace('/');
    } catch (err) {
      setError(signInErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen style={{ justifyContent: 'center' }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.brand}>
            <AppLogo height={64} />
            <Text style={styles.welcome}>Welcome back</Text>
            <Muted style={styles.center}>Sign in to manage stock, sales and purchases.</Muted>
          </View>
          {signedOutReason ? (
            <View style={styles.notice} accessibilityRole="alert">
              <Text style={styles.noticeText}>{signedOutReason}</Text>
            </View>
          ) : null}
          <View style={styles.card}>
            <Input
              testID="sign-in-email"
              label="Email"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              keyboardType="email-address"
              returnKeyType="next"
              placeholder="you@company.com"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={() => passwordRef.current?.focus()}
              blurOnSubmit={false}
            />
            <Input
              testID="sign-in-password"
              ref={passwordRef}
              label="Password"
              placeholder="Password"
              secureToggle
              autoComplete="password"
              textContentType="password"
              returnKeyType="done"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={() => void onSignIn()}
            />
            {error ? (
              <Text testID="sign-in-error" style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
            <Button label="Sign in" size="lg" onPress={() => void onSignIn()} loading={loading} />
            <Pressable
              onPress={() => router.push({ pathname: '/(auth)/forgot-password', params: { email: email.trim() } })}
              hitSlop={8}
              accessibilityRole="link"
              style={styles.forgot}
            >
              <Text style={styles.link}>Forgot password?</Text>
            </Pressable>
          </View>
          <Text style={styles.footer}>{`Secure sign-in · v${Constants.expoConfig?.version ?? '0.0.1'}`}</Text>
          {__DEV__ ? <Text style={styles.dev}>API: {getApiOrigin()}/api/v1</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  welcome: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginTop: spacing.lg },
  center: { textAlign: 'center', marginTop: spacing.xs },
  notice: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.md },
  noticeText: { color: colors.text, fontSize: 14, textAlign: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.lg },
  error: { color: colors.dangerSolid, fontSize: 14, marginBottom: spacing.sm },
  forgot: { alignSelf: 'center', marginTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  link: { color: colors.primaryText, fontSize: 14, fontWeight: '600' },
  footer: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: spacing.lg },
  dev: { marginTop: spacing.sm, fontSize: 11, color: colors.muted, textAlign: 'center' },
});
