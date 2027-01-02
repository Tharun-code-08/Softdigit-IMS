import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { CodeInput } from '@/components/CodeInput';
import { Button, Card, Input, Muted, Subtitle, colors } from '@/components/ui';
import { codeIsSpent, codeProblem, phoneProblem, resendWait, tenDigits } from '@/lib/auth/phone-sign-in-rules';
import { describeError } from '@/lib/errors';
import { sendTrialCode, verifyTrialCode } from '@/lib/welcome';
import { trialCodeProblem } from '@/lib/welcome-rules';
import { spacing, typography } from '@/theme';

const TEXT = {
  title: 'Free trial',
  intro: 'Try everything free. Confirm your mobile number with a text-message code to start.',
  number: 'Mobile number',
  send: 'Send code',
  code: 'Code from the text message',
  testMode: 'Test mode: no text message is sent. Use the test code.',
  start: 'Start free trial',
  other: 'Use a different number',
  resend: 'Send a new code',
};

type Sent = { digits: string; phoneMasked: string; testMode: boolean; at: number };

const problemOf = (error: unknown): string => {
  const refusal = describeError(error);
  const body = (error as { response?: { data?: { error?: { details?: { retryAfterSeconds?: unknown } } } } } | null)?.response?.data;
  return trialCodeProblem(refusal, body?.error?.details?.retryAfterSeconds);
};

/** The free trial for someone whose number is not confirmed yet: number, then the code. */
export function TrialByNumber({
  terms,
  termsProblem,
  onStarted,
}: {
  /** The terms checkbox, when they are still to be accepted. */
  terms: ReactNode;
  /** Why the trial may not start yet (terms not accepted), or null. */
  termsProblem: string | null;
  onStarted: () => void;
}) {
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState<Sent | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!sent) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sent]);

  async function send(digits: string | null = tenDigits(phone)) {
    if (busy) return;
    if (!digits) return setError(phoneProblem(phone));
    setBusy(true);
    setError(null);
    try {
      const result = await sendTrialCode(digits);
      setSent({ digits, ...result, at: Date.now() });
      setNow(Date.now());
      setCode('');
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function start(value = code) {
    if (!sent || busy) return;
    const problem = termsProblem ?? codeProblem(value);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await verifyTrialCode(sent.digits, value);
      onStarted();
    } catch (err) {
      const message = problemOf(err);
      setError(message);
      setCode('');
      // A spent code cannot be tried again: a new one may be asked for at once.
      if (codeIsSpent(message)) setSent((s) => (s ? { ...s, at: 0 } : s));
    } finally {
      setBusy(false);
    }
  }

  const wait = sent ? resendWait(sent.at, now) : 0;

  return (
    <Card style={styles.card}>
      <Subtitle>{TEXT.title}</Subtitle>
      <Muted>{sent ? `Enter the 6-digit code we sent to ${sent.phoneMasked}.` : TEXT.intro}</Muted>
      {!sent ? (
        <Input
          testID="trial-phone"
          label={TEXT.number}
          placeholder="98765 43210"
          keyboardType="phone-pad"
          autoComplete="tel"
          maxLength={16}
          value={phone}
          onChangeText={(v) => {
            setPhone(v);
            setError(null);
          }}
        />
      ) : (
        <>
          {sent.testMode ? <Muted style={styles.small}>{TEXT.testMode}</Muted> : null}
          <CodeInput
            testID="trial-code"
            accessibilityLabel={TEXT.code}
            value={code}
            onChangeText={(v) => {
              setCode(v);
              setError(null);
            }}
            autoComplete="sms-otp"
            autoFocus
          />
        </>
      )}
      {terms}
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      {!sent ? (
        <Button label={TEXT.send} size="lg" loading={busy} onPress={() => void send()} />
      ) : (
        <>
          <Button label={TEXT.start} size="lg" loading={busy} onPress={() => void start()} />
          <Button label={wait > 0 ? `${TEXT.resend} in ${wait} s` : TEXT.resend} variant="ghost" disabled={wait > 0 || busy} onPress={() => void send(sent.digits)} />
          <Button
            label={TEXT.other}
            variant="ghost"
            onPress={() => {
              setSent(null);
              setError(null);
            }}
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md },
  small: { fontSize: typography.size.xs },
  error: { color: colors.danger, fontSize: typography.size.base, textAlign: 'center' },
});
