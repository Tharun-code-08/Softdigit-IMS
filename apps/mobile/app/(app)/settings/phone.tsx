import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { CodeInput } from '@/components/CodeInput';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SheetText } from '@/components/kit/Sheet';
import { showToast } from '@/components/Toast';
import { Badge, Button, Card, IconCircle, Input, KeyboardAvoider, Muted, Screen, colors } from '@/components/ui';
import { useHrAsksTwoStep } from '@/hooks/use-hr-asks-two-step';
import { usePageEnd } from '@/hooks/use-page-end';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useTicks } from '@/hooks/use-ticks';
import { codeIsSpent, codeProblem, phoneErrorMessage, phoneProblem, RESEND_AFTER_SECONDS, resendWait, tenDigits, type CodeSent } from '@/lib/auth/phone-sign-in-rules';
import { extractApiError } from '@/lib/envelope';
import { askHrAnew } from '@/lib/hr/hr-access';
import { hrAfterText } from '@/lib/hr/two-step-for-hr';
import { changeNumberText, removeNumberText } from '@/lib/number-change';
import { getPhoneStatus, removePhone, startAddPhone, startChangePhone, verifyAddPhone, verifyChangePhone, type PhoneStatus } from '@/lib/session';
import { getTwoStepStatus } from '@/lib/two-step';
import { needsItsNumber, type TwoStepStatus } from '@/lib/two-step-rules';
import { useAuthStore } from '@/store/authStore';
import { spacing, typography } from '@/theme';

const errorText = (err: unknown) => phoneErrorMessage((err as { response?: { status?: number } }).response?.status, extractApiError(err));

/**
 * Settings › Mobile number: your own number, added with a text-message code, to sign in to this app with. Changing or removing it asks
 * "Confirm it's you" first, and the account's email is told. Codes that confirm a sign-in hang on the number too, so the page says what
 * becomes of them and of HR. Neither the number nor a code is kept on the phone.
 */
export default function PhoneNumberScreen() {
  const end = usePageEnd();
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Null while it is not known. */
  const [twoStep, setTwoStep] = useState<TwoStepStatus | null>(null);
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState<{ digits: string; code: CodeSent; at: number } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Changing an existing number uses the same steps as adding one. */
  const [changing, setChanging] = useState(false);
  /** The server keeps a number that is the only way to confirm a sign-in. */
  const [isNeeded, setIsNeeded] = useState(false);
  /** How HR opens again after the number was changed. */
  const [hrNote, setHrNote] = useState<string | null>(null);
  const screenOpen = useScreenOpen();
  const hasEmail = useAuthStore((s) => Boolean(s.user?.email));
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const person = useHrAsksTwoStep() ? { hasEmail, isOwner } : null;
  useTicks(sent ? sent.at + RESEND_AFTER_SECONDS * 1000 : null);

  const load = useCallback(() => {
    setLoadError(null);
    getPhoneStatus().then(setStatus, (err) => setLoadError(errorText(err)));
  }, []);
  useEffect(load, [load]);
  // Two-step can be changed on the page that this one leads to.
  useFocusEffect(
    useCallback(() => {
      getTwoStepStatus().then(setTwoStep, () => undefined);
    }, []),
  );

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
      if (changing) {
        showToast('Number changed');
        setHrNote(person && twoStep?.mobile ? hrAfterText('change-number', twoStep, person) : null);
        askHrAnew();
      }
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
      setHrNote(null);
      showToast('Number removed');
      askHrAnew();
      getTwoStepStatus().then(setTwoStep, () => undefined);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function askToRemove() {
    setBusy(true);
    // Unknown when it cannot be read: the server then says it in its own words.
    const ways = await getTwoStepStatus().catch(() => null);
    setBusy(false);
    setTwoStep(ways);
    const needed = ways !== null && needsItsNumber(ways);
    setIsNeeded(needed);
    // Nothing is asked over another page.
    if (needed || !screenOpen()) return;
    const isSure = await confirmAction({ title: 'Remove your number?', message: removeNumberText(ways, hasEmail), confirmLabel: 'Remove', tone: 'danger', icon: 'trash-outline' });
    if (isSure) await remove();
  }

  if (!status) return <Screen>{loadError ? <ErrorState message={loadError} onRetry={load} /> : <DetailSkeleton />}</Screen>;

  const wait = sent ? resendWait(sent.at, Date.now()) : 0;
  const changeText = changing ? changeNumberText(twoStep, person) : null;
  const problem = error ? <SheetText tone="problem">{error}</SheetText> : null;
  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={[styles.body, { paddingBottom: end }]} keyboardShouldPersistTaps="handled">
          <Card style={styles.row}>
            <IconCircle name="call-outline" tone={status.phone ? 'success' : 'default'} size={40} />
            <View style={styles.text}>
              <Text style={styles.title}>{status.phone ?? 'No mobile number yet'}</Text>
              <Muted>{status.phone ? 'You can sign in to this app with this number.' : 'Add your number to sign in with a code instead of your password.'}</Muted>
              {status.phone ? <Badge label="Verified" tone="success" /> : null}
            </View>
          </Card>
          {hrNote ? <SheetText tone="warning">{hrNote}</SheetText> : null}

          {status.phone && !changing ? (
            <>
              <Button label="Change number" variant="secondary" onPress={() => { setChanging(true); setPhone(''); setError(null); setHrNote(null); }} />
              <Button label="Remove number" variant="ghost" loading={busy} onPress={() => void askToRemove()} />
              {isNeeded ? (
                <>
                  <Muted>Your sign-in codes go to this number, so it cannot be removed. Change how you confirm sign-ins first, or change the number instead.</Muted>
                  <Button label="Two-step verification" variant="secondary" onPress={() => router.push('/settings/security' as Href)} />
                </>
              ) : null}
              {problem}
            </>
          ) : !status.canAdd && !changing ? (
            <Muted>Adding a number is not available right now (text messages are switched off). Try again later.</Muted>
          ) : !sent ? (
            <>
              {changeText ? <SheetText tone="warning">{changeText}</SheetText> : null}
              <Input
                testID="settings-phone"
                label={changing ? 'New mobile number' : 'Mobile number'}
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
              {problem}
              <Button label="Send code" onPress={() => void send()} loading={busy} />
              <Muted>{`${changing ? 'Your new number gets a code.' : 'India only for now.'} A number another account has needs SoftdigitIMS to approve it first.`}</Muted>
              {changing ? <Button label="Cancel" variant="ghost" onPress={() => { setChanging(false); setError(null); }} /> : null}
            </>
          ) : (
            <>
              <Muted>{`Enter the 6-digit code we sent to ${sent.code.phoneMasked}.`}</Muted>
              {sent.code.testMode ? <Muted>Test mode: no text message is sent. Use the test code.</Muted> : null}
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
              {problem}
              <Button label={changing ? 'Change number' : 'Add number'} onPress={() => void verify()} loading={busy} />
              <Button label={wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'} variant="ghost" disabled={wait > 0 || busy} onPress={() => void send(sent.digits)} />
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
  title: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text },
});
