import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Badge, Button, Card, IconCircle, Input, KeyboardAvoider, Muted, Screen, colors } from '@/components/ui';
import { CodeInput } from '@/components/CodeInput';
import { getPhoneStatus, removePhone, startAddPhone, startChangePhone, verifyAddPhone, verifyChangePhone, type PhoneStatus } from '@/lib/session';
import { confirmAlert } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { codeIsSpent, codeProblem, phoneErrorMessage, phoneProblem, resendWait, tenDigits, type CodeSent } from '@/lib/auth/phone-sign-in-rules';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { extractApiError } from '@/lib/envelope';
import { getTwoStepStatus } from '@/lib/two-step';
import { needsItsNumber } from '@/lib/two-step-rules';
import { spacing } from '@/theme';

const errorText = (err: unknown) => phoneErrorMessage((err as { response?: { status?: number } }).response?.status, extractApiError(err));

/**
 * Settings › Mobile number (mobile roadmap A3/P3b, P11): add your own number with a text-message
 * code, then sign in to this app with it. Changing or removing it asks "Confirm it's you" first;
 * the account's email is told either way.
 */
export default function PhoneNumberScreen() {
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState<{ digits: string; code: CodeSent; at: number } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  /** Changing an existing number (P11) uses the same steps as adding one. */
  const [changing, setChanging] = useState(false);
  /** The server keeps a number that is the only way to confirm a sign-in. */
  const [isNeeded, setIsNeeded] = useState(false);
  const screenOpen = useScreenOpen();

  useEffect(() => {
    void getPhoneStatus().then(setStatus).catch((err) => setLoadError(errorText(err)));
  }, []);
  useEffect(() => {
    if (!sent) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sent]);

  async function send(digitsOverride?: string) {
    const digits = digitsOverride ?? tenDigits(phone);
    if (!digits) {
      setError(phoneProblem(phone));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = changing ? await startChangePhone(digits) : await startAddPhone(digits);
      setSent({ digits, code: result, at: Date.now() });
      setCode('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    if (!sent || busy) return;
    const problem = codeProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const masked = changing ? await verifyChangePhone(sent.code.ticket, value) : await verifyAddPhone(sent.code.ticket, value);
      setStatus((s) => ({ phone: masked, canAdd: false, testMode: s?.testMode ?? false }));
      setSent(null);
      if (changing) showToast('Number changed');
      setChanging(false);
    } catch (err) {
      const message = errorText(err);
      setError(message);
      setCode('');
      if (codeIsSpent(message)) setSent((s) => (s ? { ...s, at: 0 } : s));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await removePhone();
      setStatus((st) => ({ phone: null, canAdd: true, testMode: st?.testMode ?? false }));
      showToast('Number removed');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function askToRemove() {
    setBusy(true);
    // Unknown when it cannot be read: the server then says it in its own words.
    const twoStep = await getTwoStepStatus().catch(() => null);
    setBusy(false);
    const needed = twoStep !== null && needsItsNumber(twoStep);
    setIsNeeded(needed);
    // Nothing is asked over another page.
    if (needed || !screenOpen()) return;
    confirmAlert('Remove your number?', 'It can no longer be used to sign in to your account. Your email is told.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void remove() },
    ]);
  }

  if (loadError) {
    return (
      <Screen>
        <Text style={styles.error}>{loadError}</Text>
      </Screen>
    );
  }
  if (!status) {
    return (
      <Screen>
        <Muted>Loading…</Muted>
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoider>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Card style={styles.row}>
          <IconCircle name="call-outline" tone={status.phone ? 'success' : 'default'} size={40} />
          <View style={styles.text}>
            <Text style={styles.title}>{status.phone ?? 'No mobile number yet'}</Text>
            <Muted>{status.phone ? 'You can sign in to this app with this number.' : 'Add your number to sign in with a code instead of your password.'}</Muted>
          </View>
          {status.phone ? <Badge label="Verified" tone="success" /> : null}
        </Card>

        {status.phone && !changing ? (
          <>
            <Button label="Change number" variant="secondary" onPress={() => { setChanging(true); setPhone(''); setError(null); }} />
            <Button
              label="Remove number"
              variant="ghost"
              loading={busy}
              onPress={() => void askToRemove()}
            />
            {isNeeded ? (
              <>
                <Muted>Your sign-in codes go to this number, so it cannot be removed. Change how you confirm sign-ins first, or change the number instead.</Muted>
                <Button label="Two-step verification" variant="secondary" onPress={() => router.push('/settings/security' as Href)} />
              </>
            ) : null}
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          </>
        ) : !status.canAdd && !changing ? (
          <Muted>Adding a number is not available right now (text messages are switched off). Try again later.</Muted>
        ) : !sent ? (
          <>
            <Input
              testID="settings-phone"
              label="Mobile number"
              placeholder="98765 43210"
              keyboardType="phone-pad"
              autoComplete="tel"
              maxLength={16}
              value={phone}
              onChangeText={(v) => {
                setPhone(v);
                if (error) setError(null);
              }}
              onSubmitEditing={() => void send()}
            />
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Button label="Send code" onPress={() => void send()} loading={busy} />
            <Muted>{changing ? 'Your new number gets a code. A number another account has needs SoftdigitIMS to approve it first.' : 'India only for now. A number another account has needs SoftdigitIMS to approve it first.'}</Muted>
            {changing ? <Button label="Cancel" variant="ghost" onPress={() => { setChanging(false); setError(null); }} /> : null}
          </>
        ) : (
          <>
            <Muted>{`Enter the 6-digit code we sent to ${sent.code.phoneMasked}.`}</Muted>
            {sent.code.testMode ? <Muted style={styles.small}>Test mode: no text message is sent. Use the test code.</Muted> : null}
            <CodeInput
              testID="settings-phone-code"
              accessibilityLabel="Code from the text message"
              value={code}
              onChangeText={(v) => {
                setCode(v);
                if (error) setError(null);
              }}
              onComplete={(v) => void verify(v)}
              autoComplete="sms-otp"
              autoFocus
            />
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Button label={changing ? 'Change number' : 'Add number'} onPress={() => void verify()} loading={busy} />
            <Button
              label={resendWait(sent.at, now) > 0 ? `Send a new code in ${resendWait(sent.at, now)} s` : 'Send a new code'}
              variant="ghost"
              disabled={resendWait(sent.at, now) > 0 || busy}
              onPress={() => void send(sent.digits)}
            />
            <Button label="Use a different number" variant="ghost" onPress={() => { setSent(null); setError(null); }} />
          </>
        )}
      </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, gap: spacing.xs },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  error: { color: colors.dangerSolid, fontSize: 14 },
  small: { fontSize: 12 },
});
