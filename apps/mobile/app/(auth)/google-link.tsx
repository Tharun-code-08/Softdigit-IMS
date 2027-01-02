import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { googleLink } from '@/lib/session';
import { goAfterGoogle } from '@/lib/auth/google-sign-in';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSignInStore } from '@/store/signInStore';
import { spacing, typography } from '@/theme';

/**
 * Continue with Google found an account with the same email that Google is not connected to yet
 * (mobile roadmap P5). Its password, once, connects Google; then Google signs in on its own.
 */
export default function GoogleLinkScreen() {
  const step = useSignInStore((s) => s.googleStep);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!step || step.next !== 'link') return <Redirect href={'/(auth)/sign-in' as Href} />;
  const email = step.user?.email ?? 'this email';

  const back = () => {
    useSignInStore.getState().setGoogleStep(null);
    if (router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  async function onConnect() {
    if (busy || !step) return;
    if (password.length < 8) {
      setError('Enter your password.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const result = await googleLink(step.ticket, password);
      setPassword('');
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
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <AppLogo height={48} />
          </View>
          <Title style={styles.title}>Connect Google to your account</Title>
          <Muted style={styles.gap}>{`An account already uses ${email}. Enter its password once to connect Google. After that, Continue with Google signs you in.`}</Muted>
          <Input
            testID="google-link-password"
            label="Password"
            placeholder="Password"
            secureToggle
            autoComplete="password"
            textContentType="password"
            returnKeyType="done"
            value={password}
            onChangeText={(v) => {
              setPassword(v);
              if (error) setError(null);
            }}
            onSubmitEditing={() => void onConnect()}
          />
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Button label="Connect and sign in" size="lg" onPress={() => void onConnect()} loading={busy} />
          <Pressable
            onPress={() => router.push({ pathname: '/(auth)/forgot-password', params: { email: step.user?.email ?? '' } })}
            hitSlop={8}
            accessibilityRole="link"
            style={styles.link}
          >
            <Text style={styles.linkText}>Forgot password?</Text>
          </Pressable>
          <Pressable onPress={back} hitSlop={8} accessibilityRole="link" style={styles.link}>
            <Text style={styles.linkText}>Back to sign in</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm },
  link: { alignSelf: 'center', marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
});
