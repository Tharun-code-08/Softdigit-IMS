import { useRef, useState, useEffect } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, Alert, Pressable } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Button, Input, Screen, Muted, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { BiometricSetupSheet } from '@/components/BiometricSetupSheet';
import { getApiOrigin, testApiConnection } from '@/api/client';
import { completeMfaLogin, loginWithCredentials, type MfaChallenge } from '@/lib/session';
import { isChallengeExpired, parseMfaFactor } from '@/lib/mfa';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAccessStore } from '@/store/accessStore';
import { radius, spacing, typography } from '@/theme';
import * as SecureStore from 'expo-secure-store';
import { Ionicons } from '@expo/vector-icons';
import {
  authenticateWithBiometric,
  disableBiometric,
  isBiometricAvailable,
  isBiometricEnabled,
} from '@/lib/biometric';
import { checkLoginLocked, recordFailedLogin, recordSuccessfulLogin } from '@/lib/login-protection';

export default function LoginScreen() {
  const [companyCode, setCompanyCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showBiometricSetup, setShowBiometricSetup] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [attemptingBiometric, setAttemptingBiometric] = useState(false);
  // Two-step verification: set after a correct password when the account has MFA on.
  const [mfa, setMfa] = useState<{ challenge: MfaChallenge; fromBiometric: boolean } | null>(null);
  const [mfaInput, setMfaInput] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const emailRef = useRef<TextInput>(null);
  const signedOutReason = useAccessStore((s) => s.signedOutReason);
  const passwordRef = useRef<TextInput>(null);

  // Load remember me data and check for biometric on mount
  useEffect(() => {
    const init = async () => {
      await loadRememberedCredentials();
      const available = await isBiometricAvailable();
      setBiometricAvailable(available);

      // Auto-login with biometric if available
      if (available) {
        setAttemptingBiometric(true);
        const creds = await authenticateWithBiometric();
        if (creds) {
          try {
            const result = await loginWithCredentials(creds.email, creds.password, creds.companyCode);
            if (result.status === 'mfa-required') {
              // The stored password was right; the account still needs its second step.
              setEmail(creds.email);
              setCompanyCode(creds.companyCode ?? '');
              startMfa(result.challenge, true);
              setAttemptingBiometric(false);
              return;
            }
            router.replace('/');
            return;
          } catch (err) {
            // A rejected sign-in means the stored password is out of date:
            // forget it so it is not replayed on every visit. Network errors
            // keep it for the next attempt. Either way, show the manual form.
            const status = (err as { response?: { status?: number } }).response?.status;
            // 403 is an account state (no workspace, set-up pending), not a wrong password.
            if (status === 400 || status === 401) {
              await disableBiometric();
            }
          }
        }
        setAttemptingBiometric(false);
      }
    };
    init();
  }, []);

  async function loadRememberedCredentials() {
    try {
      const saved = await SecureStore.getItemAsync('rememberMe');
      if (saved) {
        const { companyCode: cc, email: e } = JSON.parse(saved);
        setCompanyCode(cc || '');
        setEmail(e || '');
        setRememberMe(true);
      }
    } catch {
      // Ignore errors loading stored data
    }
  }

  async function saveRememberedCredentials() {
    if (rememberMe) {
      try {
        await SecureStore.setItemAsync(
          'rememberMe',
          JSON.stringify({ companyCode, email })
        );
      } catch {
        // Silently fail — just don't persist
      }
    } else {
      try {
        await SecureStore.deleteItemAsync('rememberMe');
      } catch {
        // Ignore
      }
    }
  }

  async function onTestApi() {
    setTesting(true);
    try {
      const result = await testApiConnection();
      Alert.alert(result.ok ? 'API reachable' : 'Cannot reach API', result.message);
    } finally {
      setTesting(false);
    }
  }

  async function onLogin() {
    if (!companyCode.trim()) {
      Alert.alert('Company code required', 'Enter your company code.');
      return;
    }
    if (!email.trim() || !password) {
      Alert.alert('Login', 'Enter email and password.');
      return;
    }

    // Check if account is locked
    const { locked, minutesRemaining } = await checkLoginLocked(companyCode.trim(), email.trim());
    if (locked) {
      Alert.alert(
        'Account locked',
        `Too many failed login attempts. Try again in ${minutesRemaining} minute${minutesRemaining !== 1 ? 's' : ''}.`
      );
      return;
    }

    setLoading(true);
    try {
      await saveRememberedCredentials();
      const result = await loginWithCredentials(email.trim(), password, companyCode.trim());

      // The password was right either way: clear the local failed-attempt count.
      await recordSuccessfulLogin(companyCode.trim(), email.trim());

      if (result.status === 'mfa-required') {
        startMfa(result.challenge, false);
        return;
      }
      await finishSignIn(false);
    } catch (err) {
      // Only a rejected login counts towards the local lockout; a network
      // error, timeout, 429 or server error is not a wrong password.
      const status = (err as { response?: { status?: number } }).response?.status;
      // 403 is an account state (no workspace, two-step to set up on the web), not a wrong
      // password: show the server's message without counting it towards the lockout.
      if (status !== 400 && status !== 401) {
        Alert.alert('Login failed', getApiErrorMessage(err, 'Could not reach the server. Try again.'));
        return;
      }
      await recordFailedLogin(companyCode.trim(), email.trim());

      // Check if now locked
      const { locked: nowLocked, minutesRemaining: mins } = await checkLoginLocked(
        companyCode.trim(),
        email.trim()
      );
      if (nowLocked) {
        Alert.alert(
          'Account locked',
          `Too many failed login attempts. Try again in ${mins} minute${mins !== 1 ? 's' : ''}.`
        );
      } else {
        Alert.alert('Login failed', getApiErrorMessage(err, 'Invalid credentials or company code'));
      }
    } finally {
      setLoading(false);
    }
  }

  function startMfa(challenge: MfaChallenge, fromBiometric: boolean) {
    setMfa({ challenge, fromBiometric });
    setMfaInput('');
    setUseBackupCode(false);
  }

  function cancelMfa() {
    setMfa(null);
    setMfaInput('');
    setPassword('');
  }

  /** After a full sign-in: offer biometric sign-in once, then open the app. */
  async function finishSignIn(fromBiometric: boolean) {
    if (!fromBiometric && biometricAvailable && !(await isBiometricEnabled())) {
      setShowBiometricSetup(true);
    } else {
      router.replace('/');
    }
  }

  async function onVerifyMfa() {
    if (!mfa || verifying) return;
    if (isChallengeExpired(mfa.challenge)) {
      Alert.alert('Code request expired', 'Sign in with your password again to get a new verification step.');
      cancelMfa();
      return;
    }
    const parsed = parseMfaFactor(mfaInput, useBackupCode);
    if ('error' in parsed) {
      Alert.alert('Two-step verification', parsed.error);
      return;
    }
    setVerifying(true);
    try {
      await completeMfaLogin(mfa.challenge.challengeToken, parsed.factor);
      const fromBiometric = mfa.fromBiometric;
      setMfa(null);
      await finishSignIn(fromBiometric);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      const message = getApiErrorMessage(
        err,
        status ? 'That code did not work. Try again.' : 'Could not reach the server. Try again.',
      );
      Alert.alert('Two-step verification', message);
      // A locked or expired challenge cannot be retried: go back to the password step.
      if (/too many|expired|start again|sign in again/i.test(message)) {
        cancelMfa();
      } else {
        setMfaInput('');
      }
    } finally {
      setVerifying(false);
    }
  }

  function onBiometricSetupComplete() {
    setShowBiometricSetup(false);
    router.replace('/');
  }

  function onForgotPassword() {
    if (!email.trim()) {
      Alert.alert('Email required', 'Enter your email to reset password.');
      return;
    }
    router.push({ pathname: '/(auth)/forgot-password', params: { email } });
  }

  if (attemptingBiometric) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <View style={{ alignItems: 'center' }}>
          <AppLogo height={56} />
          <Muted style={{ marginTop: spacing.lg }}>Authenticating with biometric…</Muted>
        </View>
      </Screen>
    );
  }

  const biometricSheet = (
    <BiometricSetupSheet
      visible={showBiometricSetup}
      companyCode={companyCode}
      email={email}
      password={password}
      onComplete={onBiometricSetupComplete}
    />
  );

  if (mfa) {
    const who = mfa.challenge.email ?? email.trim();
    return (
      <>
        <Screen style={{ justifyContent: 'center' }}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
              <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
                <AppLogo height={56} />
              </View>
              <Title style={{ textAlign: 'center', marginBottom: spacing.sm }}>Two-step verification</Title>
              <Muted style={{ textAlign: 'center', marginBottom: spacing.lg }}>
                {useBackupCode
                  ? 'Enter one of the backup codes you saved for ' + who + '.'
                  : 'Enter the 6-digit code from your authenticator app for ' + who + '.'}
              </Muted>
              <Input
                key={useBackupCode ? 'backup' : 'totp'}
                testID="mfa-code-input"
                accessibilityLabel={useBackupCode ? 'Backup code' : 'Authenticator code'}
                placeholder={useBackupCode ? 'Backup code (e.g. ABCD-EFGH)' : '6-digit code'}
                value={mfaInput}
                onChangeText={setMfaInput}
                autoFocus
                autoCorrect={false}
                autoCapitalize={useBackupCode ? 'characters' : 'none'}
                keyboardType={useBackupCode ? 'default' : 'number-pad'}
                textContentType="oneTimeCode"
                autoComplete={useBackupCode ? 'off' : 'one-time-code'}
                maxLength={useBackupCode ? 32 : 7}
                returnKeyType="done"
                onSubmitEditing={onVerifyMfa}
              />
              <Button label="Verify" onPress={onVerifyMfa} loading={verifying} />
              <Pressable
                testID="mfa-toggle-backup"
                onPress={() => {
                  setUseBackupCode(!useBackupCode);
                  setMfaInput('');
                }}
                style={{ marginTop: spacing.md }}
              >
                <Text style={{ textAlign: 'center', color: colors.primary, fontSize: 14 }}>
                  {useBackupCode ? 'Use authenticator code instead' : 'Use a backup code instead'}
                </Text>
              </Pressable>
              <Pressable testID="mfa-back" onPress={cancelMfa} style={{ marginTop: spacing.md }}>
                <Text style={{ textAlign: 'center', color: colors.muted, fontSize: 14 }}>Back to sign in</Text>
              </Pressable>
            </ScrollView>
          </KeyboardAvoidingView>
        </Screen>
        {biometricSheet}
      </>
    );
  }

  return (
    <>
      <Screen style={{ justifyContent: 'center' }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <View style={loginStyles.brand}>
              <AppLogo height={64} />
              <Text style={loginStyles.welcome}>Welcome back</Text>
              <Muted style={loginStyles.tagline}>Sign in to manage stock, receipts and issues.</Muted>
              {signedOutReason ? <Muted style={loginStyles.tagline}>{signedOutReason}</Muted> : null}
            </View>
            <View style={loginStyles.formCard}>
              <Input
                label="Company code"
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="e.g. HQ-CO"
                returnKeyType="next"
                value={companyCode}
                onChangeText={setCompanyCode}
                onSubmitEditing={() => emailRef.current?.focus()}
                blurOnSubmit={false}
              />
              <Input
                ref={emailRef}
                label="Email"
                autoCapitalize="none"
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
                ref={passwordRef}
                label="Password"
                placeholder="Password"
                secureToggle
                autoComplete="password"
                textContentType="password"
                returnKeyType="done"
                value={password}
                onChangeText={setPassword}
                onSubmitEditing={onLogin}
              />
              <View style={loginStyles.optionsRow}>
                <Pressable
                  style={loginStyles.remember}
                  onPress={() => setRememberMe(!rememberMe)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: rememberMe }}
                  hitSlop={8}
                >
                  <Ionicons name={rememberMe ? 'checkbox' : 'square-outline'} size={22} color={colors.primary} />
                  <Text style={loginStyles.rememberText}>Remember me</Text>
                </Pressable>
                <Pressable onPress={onForgotPassword} hitSlop={8} accessibilityRole="link">
                  <Text style={loginStyles.link}>Forgot password?</Text>
                </Pressable>
              </View>
              {__DEV__ ? (
                <Button label="Test API connection" variant="secondary" onPress={onTestApi} loading={testing} />
              ) : null}
              <Button label="Sign in" size="lg" onPress={onLogin} loading={loading} />
            </View>
            <Text style={loginStyles.footer}>
              {`Secure sign-in · v${Constants.expoConfig?.version ?? '0.0.1'}`}
            </Text>
          {__DEV__ ? (
            <>
              <Text style={{ marginTop: 16, fontSize: 12, color: colors.muted, textAlign: 'center' }}>
                API: {getApiOrigin()}/api/v1
              </Text>
              <Text style={{ marginTop: 4, fontSize: 11, color: colors.muted, textAlign: 'center' }}>
                Phone on Wi‑Fi? Use your PC IP in apps/mobile/.env — not localhost.
              </Text>
            </>
          ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </Screen>

      {biometricSheet}
    </>
  );
}

const loginStyles = StyleSheet.create({
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  welcome: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginTop: spacing.lg },
  tagline: { textAlign: 'center', marginTop: spacing.xs },
  formCard: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  // Wraps onto two lines when large text leaves no room side by side.
  optionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
    marginBottom: spacing.sm,
  },
  remember: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  rememberText: { color: colors.text, fontSize: 14 },
  link: { color: colors.primaryText, fontSize: 14, fontWeight: '600' },
  footer: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: spacing.lg },
});
