import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { nativeVersion } from '@/lib/app-info';
import { router, useIsFocused, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { OpeningScreen } from '@/components/OpeningScreen';
import { GoogleButton } from '@/components/GoogleButton';
import { getApiOrigin } from '@/api/client';
import { comeBackByKey, getSignInOptions, loginWithCredentials, startPhoneSignIn } from '@/lib/session';
import { UNREACHED_TEXT } from '@/lib/auth/restore-rules';
import { signInErrorMessage, validateSignIn } from '@/lib/auth/sign-in-rules';
import { NUMBER_HELP, phoneErrorMessage, phoneProblem, tenDigits } from '@/lib/auth/phone-sign-in-rules';
import { extractApiError } from '@/lib/envelope';
import { getEmailHint, setEmailHint } from '@/lib/auth/legacy-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { useAuthStore } from '@/store/authStore';
import { useRestoreStore } from '@/store/restoreStore';
import { useSignInStore } from '@/store/signInStore';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { radius, spacing, typography } from '@/theme';

/**
 * Sign in (mobile roadmap P3a/P3b): the mobile number on top (only while the server sends text
 * messages), then email and password. The server opens the workspace used last (switch in
 * Settings). "Continue with Google" (P5) goes between the two while the server has Google set up.
 */
export default function SignInScreen() {
  const [phoneOn, setPhoneOn] = useState(false);
  const [googleOn, setGoogleOn] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const googleProblem = useSignInStore((s) => s.googleError);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);
  const signedOutReason = useAccessStore((s) => s.signedOutReason);
  const signUpOff = usePhoneSwitchedOff('sign-up');
  const isUnreached = useRestoreStore((s) => s.isUnreached);
  const isFound = useRestoreStore((s) => s.isFound);
  const [isTrying, setTrying] = useState(false);
  const [hasAskedGoogle, setAskedGoogle] = useState(false);
  const isInFront = useIsFocused();
  const isSigningIn = sending || loading;
  const hasStarted = isSigningIn || hasAskedGoogle || phone !== '' || email !== '' || password !== '';

  useEffect(() => {
    void getEmailHint().then((hint) => setEmail((current) => current || hint));
    // Without an answer (offline, older server) the screen shows email and password only.
    void getSignInOptions()
      .then((o) => {
        setPhoneOn(o.phone);
        setGoogleOn(o.google);
      })
      .catch(() => {
        setPhoneOn(false);
        setGoogleOn(false);
      });
  }, []);

  // A Google sign-in that came back without signing in says why here.
  useEffect(() => {
    if (!googleProblem) return;
    setGoogleError(googleProblem);
    useSignInStore.getState().setGoogleError(null);
  }, [googleProblem]);

  /** The sign-in that was carried over to this phone. What was typed stays. */
  const onTryAgain = useCallback(async () => {
    setTrying(true);
    await comeBackByKey();
    if (useAuthStore.getState().accessToken) router.replace('/');
    else setTrying(false);
  }, []);

  // A key that was found with this page open already. It is decided once, and whoever has started to sign in by hand goes on with that.
  useEffect(() => {
    if (!isFound || !isInFront) return;
    useRestoreStore.getState().setFound(false);
    if (!hasStarted) void onTryAgain();
  }, [isFound, isInFront, hasStarted, onTryAgain]);

  /** Called with null as Google opens. */
  function onGoogle(message: string | null) {
    setAskedGoogle(true);
    setGoogleError(message);
  }

  async function onSendCode() {
    const problem = phoneProblem(phone);
    if (problem) {
      setPhoneError(problem);
      return;
    }
    const digits = tenDigits(phone)!;
    setPhoneError(null);
    setSending(true);
    try {
      const sent = await startPhoneSignIn(digits);
      useSignInStore.getState().setPhone(digits, sent);
      router.push('/(auth)/code' as Href);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      setPhoneError(phoneErrorMessage(status, extractApiError(err)));
    } finally {
      setSending(false);
    }
  }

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

  // Nobody signs in by hand meanwhile: of two sign-ins on one phone the server keeps the later one.
  if (isTrying) return <OpeningScreen />;
  return (
    <Screen isBare style={{ justifyContent: 'center' }}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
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
          {isUnreached ? (
            <View style={[styles.notice, styles.tryAgain]}>
              <Text style={styles.noticeText} accessibilityRole="alert">{UNREACHED_TEXT}</Text>
              <Button label="Try again" variant="secondary" disabled={isSigningIn} onPress={() => void onTryAgain()} />
            </View>
          ) : null}
          {phoneOn ? (
            <>
              <View style={styles.card}>
                <Input
                  testID="sign-in-phone"
                  label="Mobile number"
                  placeholder="98765 43210"
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  textContentType="telephoneNumber"
                  returnKeyType="send"
                  maxLength={16}
                  value={phone}
                  onChangeText={(v) => {
                    setPhone(v);
                    if (phoneError) setPhoneError(null);
                  }}
                  onSubmitEditing={() => void onSendCode()}
                />
                {phoneError ? (
                  <Text testID="sign-in-phone-error" style={styles.error} accessibilityRole="alert">
                    {phoneError}
                  </Text>
                ) : null}
                <Button label="Send code" size="lg" onPress={() => void onSendCode()} loading={sending} />
                <Muted style={styles.help}>{NUMBER_HELP}</Muted>
                {signUpOff ? null : (
                  <Pressable onPress={() => router.push('/(auth)/create-account' as Href)} hitSlop={8} accessibilityRole="link" style={styles.forgot} testID="sign-in-create-account">
                    <Text style={styles.link}>New to SoftdigitIMS? Create an account</Text>
                  </Pressable>
                )}
              </View>
            </>
          ) : null}
          {googleOn ? (
            <>
              {phoneOn ? (
                <View style={styles.divider} accessibilityRole="text">
                  <View style={styles.rule} />
                  <Text style={styles.or}>or</Text>
                  <View style={styles.rule} />
                </View>
              ) : null}
              <GoogleButton purpose="login" onError={onGoogle} />
              {googleError ? (
                <Text testID="sign-in-google-error" style={[styles.error, styles.googleError]} accessibilityRole="alert">
                  {googleError}
                </Text>
              ) : null}
            </>
          ) : null}
          {phoneOn || googleOn ? (
            <View style={styles.divider} accessibilityRole="text">
              <View style={styles.rule} />
              <Text style={styles.or}>or use your email</Text>
              <View style={styles.rule} />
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
          <Text style={styles.footer}>{`Secure sign-in · v${nativeVersion() ?? 'unknown'}`}</Text>
          {__DEV__ ? <Text style={styles.dev}>API: {getApiOrigin()}/api/v1</Text> : null}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  welcome: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginTop: spacing.lg },
  center: { textAlign: 'center', marginTop: spacing.xs },
  notice: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.md },
  tryAgain: { gap: spacing.md },
  noticeText: { color: colors.text, fontSize: typography.size.base, textAlign: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.lg },
  error: { color: colors.danger, fontSize: typography.size.base, marginBottom: spacing.sm },
  googleError: { marginTop: spacing.sm, marginBottom: 0, textAlign: 'center' },
  forgot: { alignSelf: 'center', marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  link: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
  footer: { textAlign: 'center', color: colors.muted, fontSize: typography.size.xs, marginTop: spacing.lg },
  dev: { marginTop: spacing.sm, fontSize: typography.size.xs, color: colors.muted, textAlign: 'center' },
  help: { marginTop: spacing.md, fontSize: typography.size.sm, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.lg },
  rule: { flex: 1, height: 1, backgroundColor: colors.border },
  or: { color: colors.muted, fontSize: typography.size.sm },
});
