import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { CodeInput } from '@/components/CodeInput';
import { GoogleButton, GoogleTermsNote } from '@/components/GoogleButton';
import { getWebOrigin } from '@/api/client';
import { getSignInOptions, signupStart, signupStartPhone, signupVerifyEmail, signupVerifyPhone, type SignupPhoneSent, type SignupStarted } from '@/lib/session';
import { codeIsSpent, codeProblem, phoneErrorMessage, phoneProblem, resendWait, tenDigits } from '@/lib/auth/phone-sign-in-rules';
import { emailProblem, nameProblem } from '@/lib/welcome-rules';
import { extractApiError } from '@/lib/envelope';
import { NotOnThisPhone } from '@/components/Unavailable';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { spacing } from '@/theme';

type Step = 'details' | 'email' | 'phone' | 'sms';
type Blocked = { message: string; action: 'sign-in' | 'number' } | null;

const statusOf = (err: unknown) => (err as { response?: { status?: number } }).response?.status;
const codeOf = (err: unknown) => {
  const body = (err as { response?: { data?: { error?: { code?: string }; code?: string } } }).response?.data;
  return body?.error?.code ?? body?.code;
};

/**
 * Create an account in the phone app (mobile roadmap P4): name, email and the terms → the code
 * sent to the email → the mobile number → the text-message code → signed in at "about you".
 * The account is created only at the last step; nothing is merged into an existing account.
 */
export default function CreateAccountScreen() {
  const [step, setStep] = useState<Step>('details');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [started, setStarted] = useState<SignupStarted | null>(null);
  const [sent, setSent] = useState<(SignupPhoneSent & { digits: string; at: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [blocked, setBlocked] = useState<Blocked>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const verifying = useRef(false);
  const [googleOn, setGoogleOn] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const signUpOff = usePhoneSwitchedOff('sign-up');

  useEffect(() => {
    void getSignInOptions().then((o) => setGoogleOn(o.google)).catch(() => setGoogleOn(false));
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const fail = (err: unknown) => {
    const message = phoneErrorMessage(statusOf(err), extractApiError(err));
    const kind = codeOf(err);
    if (kind === 'EMAIL_HAS_ACCOUNT') setBlocked({ message, action: 'sign-in' });
    else if (kind === 'NUMBER_HAS_ACCOUNT') setBlocked({ message, action: 'number' });
    else {
      setError(message);
      setSpent(codeIsSpent(message) || /start again|expired/i.test(message));
    }
    setCode('');
  };

  const run = async (work: () => Promise<void>) => {
    if (verifying.current) return;
    verifying.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      fail(err);
    } finally {
      verifying.current = false;
      setBusy(false);
    }
  };

  const submitDetails = () => {
    const problem = nameProblem(name) ?? emailProblem(email) ?? (agreed ? null : 'Accept the terms and privacy policy to continue.');
    if (problem) return setError(problem);
    void run(async () => {
      setStarted(await signupStart({ name: name.trim(), email: email.trim(), marketingOptIn: marketing }));
      setStep('email');
    });
  };

  const submitEmailCode = (value = code) => {
    if (!started) return;
    const problem = codeProblem(value);
    if (problem) return setError(problem);
    void run(async () => {
      await signupVerifyEmail(started.ticket, value);
      setCode('');
      setStep('phone');
    });
  };

  const sendSms = (digitsOverride?: string) => {
    if (!started) return;
    const digits = digitsOverride ?? tenDigits(phone);
    if (!digits) return setError(phoneProblem(phone));
    void run(async () => {
      const result = await signupStartPhone(started.ticket, digits);
      setSent({ ...result, digits, at: Date.now() });
      setCode('');
      setSpent(false);
      setStep('sms');
    });
  };

  const submitSms = (value = code) => {
    if (!started || !sent) return;
    const problem = codeProblem(value);
    if (problem) return setError(problem);
    void run(async () => {
      await signupVerifyPhone(started.ticket, sent.phoneTicket, value);
      router.replace('/' as Href);
    });
  };

  const back = () => {
    setError(null);
    setCode('');
    if (step === 'sms') setStep('phone');
    else if (router.canGoBack()) router.back();
    else router.replace('/(auth)/sign-in' as Href);
  };

  const startOver = () => {
    setStep('details');
    setStarted(null);
    setSent(null);
    setCode('');
    setError(null);
    setSpent(false);
    setBlocked(null);
  };

  if (signUpOff) return <NotOnThisPhone exit={{ label: 'Back to sign in', href: '/(auth)/sign-in' as Href }} />;

  if (blocked) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <View style={styles.brand}>
          <AppLogo height={56} />
        </View>
        <Title style={styles.center}>{blocked.action === 'sign-in' ? 'You already have an account' : 'This number has an account'}</Title>
        <Muted style={[styles.center, styles.gap]}>{blocked.message}</Muted>
        <Button label="Go to sign in" size="lg" onPress={() => router.replace('/(auth)/sign-in' as Href)} />
      </Screen>
    );
  }

  const wait = sent ? resendWait(sent.at, now) : 0;
  const errorText = error ? (
    <Text testID="create-account-error" style={styles.error} accessibilityRole="alert">
      {error}
    </Text>
  ) : null;

  return (
    <Screen style={{ justifyContent: 'center' }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <AppLogo height={56} />
          </View>

          {step === 'details' ? (
            <>
              <Title style={styles.center}>Create your account</Title>
              {googleOn ? (
                <>
                  <GoogleButton purpose="signup" onError={setGoogleError} />
                  {googleError ? (
                    <Text style={[styles.checkText, styles.center, { color: colors.dangerSolid, marginTop: spacing.sm }]} accessibilityRole="alert">
                      {googleError}
                    </Text>
                  ) : null}
                  <GoogleTermsNote />
                  <Muted style={[styles.center, styles.gap]}>Or create one with your email: name and email first, then we’ll confirm your email and your mobile number.</Muted>
                </>
              ) : (
                <Muted style={[styles.center, styles.gap]}>Your name and email first. Next we’ll confirm your email and your mobile number.</Muted>
              )}
              <Input testID="create-name" label="Your name" placeholder="Asha Rao" autoComplete="name" textContentType="name" value={name} onChangeText={setName} maxLength={100} />
              <Input
                testID="create-email"
                label="Email"
                placeholder="you@company.com"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                value={email}
                onChangeText={setEmail}
              />
              <Pressable style={styles.check} onPress={() => setAgreed(!agreed)} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} testID="create-terms">
                <Ionicons name={agreed ? 'checkbox' : 'square-outline'} size={24} color={agreed ? colors.primary : colors.muted} />
                <Text style={styles.checkText}>
                  I agree to the{' '}
                  <Text style={styles.link} onPress={() => void Linking.openURL(`${getWebOrigin()}/terms`)}>Terms of Service</Text> and the{' '}
                  <Text style={styles.link} onPress={() => void Linking.openURL(`${getWebOrigin()}/privacy`)}>Privacy Policy</Text>.
                </Text>
              </Pressable>
              <Pressable style={styles.check} onPress={() => setMarketing(!marketing)} accessibilityRole="checkbox" accessibilityState={{ checked: marketing }}>
                <Ionicons name={marketing ? 'checkbox' : 'square-outline'} size={24} color={marketing ? colors.primary : colors.muted} />
                <Text style={styles.checkText}>Send me product news by email (optional).</Text>
              </Pressable>
              {errorText}
              <Button label="Continue" size="lg" onPress={submitDetails} loading={busy} />
            </>
          ) : null}

          {step === 'email' && started ? (
            <>
              <Title style={styles.center}>Check your email</Title>
              <Muted style={[styles.center, styles.gap]}>{`We emailed a 6-digit code to ${started.emailMasked}. It works for 10 minutes.`}</Muted>
              {started.testMode ? <Muted style={[styles.center, styles.test]}>Test mode: use the test code.</Muted> : null}
              <CodeInput testID="create-email-code" accessibilityLabel="Code from the email" value={code} onChangeText={(v) => { setCode(v); if (error && !spent) setError(null); }} onComplete={submitEmailCode} autoFocus />
              {errorText}
              {spent ? <Button label="Start again" size="lg" onPress={startOver} /> : <Button label="Continue" size="lg" onPress={() => submitEmailCode()} loading={busy} />}
            </>
          ) : null}

          {step === 'phone' ? (
            <>
              <Title style={styles.center}>Your mobile number</Title>
              <Muted style={[styles.center, styles.gap]}>We’ll send a code by text message. You can then sign in with this number.</Muted>
              <Input
                testID="create-phone"
                label="Mobile number"
                placeholder="98765 43210"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                maxLength={16}
                value={phone}
                onChangeText={(v) => { setPhone(v); if (error) setError(null); }}
                onSubmitEditing={() => sendSms()}
              />
              {errorText}
              {spent ? <Button label="Start again" size="lg" onPress={startOver} /> : <Button label="Send code" size="lg" onPress={() => sendSms()} loading={busy} />}
              <Muted style={styles.help}>India only for now.</Muted>
            </>
          ) : null}

          {step === 'sms' && sent ? (
            <>
              <Title style={styles.center}>Enter the code</Title>
              <Muted style={[styles.center, styles.gap]}>{`We sent a 6-digit code by text message to ${sent.phoneMasked}.`}</Muted>
              {sent.testMode ? <Muted style={[styles.center, styles.test]}>Test mode: no text message is sent. Use the test code.</Muted> : null}
              <CodeInput testID="create-sms-code" accessibilityLabel="Code from the text message" value={code} onChangeText={(v) => { setCode(v); if (error && !spent) setError(null); }} onComplete={submitSms} autoComplete="sms-otp" autoFocus />
              {errorText}
              <Button label="Create account" size="lg" onPress={() => submitSms()} loading={busy} disabled={spent} />
              <Pressable onPress={() => sendSms(sent.digits)} disabled={wait > 0 || busy} style={styles.textButton} accessibilityRole="button">
                <Text style={[styles.linkButton, wait > 0 && styles.disabled]}>{wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}</Text>
              </Pressable>
            </>
          ) : null}

          <Pressable onPress={back} style={styles.textButton} accessibilityRole="button">
            <Text style={styles.muted}>{step === 'sms' ? 'Use a different number' : 'Back to sign in'}</Text>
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
  test: { marginTop: -spacing.sm, marginBottom: spacing.md, fontSize: 12 },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginBottom: spacing.md, minHeight: 44 },
  checkText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20 },
  link: { color: colors.primaryText, fontWeight: '600' },
  error: { color: colors.dangerSolid, fontSize: 14, marginBottom: spacing.sm, textAlign: 'center' },
  help: { marginTop: spacing.md, fontSize: 13, textAlign: 'center' },
  textButton: { marginTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  linkButton: { textAlign: 'center', color: colors.primaryText, fontSize: 14, fontWeight: '600' },
  disabled: { color: colors.muted, fontWeight: '400' },
  muted: { textAlign: 'center', color: colors.muted, fontSize: 14 },
});
