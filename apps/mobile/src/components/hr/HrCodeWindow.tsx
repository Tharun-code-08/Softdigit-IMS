import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, StyleSheet, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { setHrCodeHandler } from '@/api/client';
import { CodeInput } from '@/components/CodeInput';
import { ErrorState } from '@/components/ErrorState';
import { HrButtons } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { getApiErrorMessage } from '@/lib/api-error';
import { codeProblem, codeQuestion, CODE_TEXT, firstChannel, firstMethod, lockedText, mayType, NO_CODE_PROBLEM, secondsLeft, sendAgainText, sentJustNow } from '@/lib/hr/code-form';
import { askHrAccess, confirmHrCode, sendHrCode, type HrCodeSent } from '@/lib/hr/hr-access';
import { askForHrCode, giveUpHrCode, useHrCodeAsked } from '@/lib/hr/hr-code';
import { useHrDoor, type HrCodeChannel, type HrCodeMethod, type HrTwoStep } from '@/lib/hr/hr-door';
import { isHrPage } from '@/lib/hr/hr-pages';
import { colors, spacing, typography } from '@/theme';

/** "Confirm it's you" can come before the code for the same step, and the step goes on when it closes. */
const STEP_UP = '/step-up';

/**
 * Asks for the 6-digit code when a step of HR needs one. It stands once beside all pages of the app (app/(app)/_layout), as HR
 * can be open twice: a notice from the bell opens it over the page that was there. It asks only while a page of HR is in
 * front. That page only sends its request, which goes on by itself after the code. When the page is left, HR closes or the
 * app locks, nobody types one any more, and the request ends with a refusal.
 */
export function HrCodeWindow() {
  const asked = useHrCodeAsked((s) => s.asked);
  const path = usePathname();
  const page = useRef(path);

  useEffect(() => {
    setHrCodeHandler(async (mark) => isHrPage(page.current) && askForHrCode(mark));
    return () => {
      setHrCodeHandler(null);
      giveUpHrCode();
    };
  }, []);
  useEffect(() => {
    if (path === STEP_UP || path === page.current) return;
    page.current = path;
    giveUpHrCode();
  }, [path]);

  // The page below has to hear that the keyboard goes, or it would keep the room for it.
  useEffect(() => {
    if (!asked) Keyboard.dismiss();
  }, [asked]);

  return asked ? <AskForCode /> : null;
}

function AskForCode() {
  const twoStep = useHrDoor((s) => s.access?.twoStep ?? null);
  return twoStep ? <TypeCode twoStep={twoStep} /> : <WaysToACode />;
}

/** It is not known yet how this person gets their codes. */
function WaysToACode() {
  const [error, setError] = useState<unknown>(null);
  function load() {
    setError(null);
    askHrAccess().then(({ twoStep }) => {
      if (!twoStep) setError(new Error(CODE_TEXT.failed));
    }, setError);
  }
  useEffect(load, []);
  return (
    <HrSheet title={CODE_TEXT.title} subtitle={CODE_TEXT.subtitle} onClose={giveUpHrCode} footer={<Button label={CODE_TEXT.cancel} variant="secondary" size="sm" onPress={giveUpHrCode} />}>
      {error ? <ErrorState message={getApiErrorMessage(error, CODE_TEXT.failed)} onRetry={load} /> : <ActivityIndicator color={colors.primary} style={styles.loading} />}
    </HrSheet>
  );
}

/** Draws the window again each second until then. */
function useTicks(until: number | null): void {
  const [, draw] = useState(0);
  useEffect(() => {
    if (until === null || until <= Date.now()) return;
    const timer = setInterval(() => {
      draw((count) => count + 1);
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
}

function TypeCode({ twoStep }: { twoStep: HrTwoStep }) {
  const [method, setMethod] = useState<HrCodeMethod>(() => firstMethod(twoStep));
  const [sent, setSent] = useState<HrCodeSent | null>(null);
  const [hasCode, setHasCode] = useState(false);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState(NO_CODE_PROBLEM);
  const [busy, setBusy] = useState<'sending' | 'opening' | null>(null);
  // The last digit and the button can both send it, before `busy` is drawn: a second try would count as a wrong one.
  const isBusy = useRef(false);
  const { text, waitUntil, lockedUntil } = problem;
  useTicks(lockedUntil ?? waitUntil);

  async function run(what: 'sending' | 'opening', work: () => Promise<void>) {
    if (isBusy.current) return;
    isBusy.current = true;
    setBusy(what);
    setProblem((now) => ({ ...now, text: '' }));
    try {
      await work();
    } catch (error) {
      setCode('');
      setProblem((now) => codeProblem(error, { now: Date.now(), waitUntil: now.waitUntil }));
    } finally {
      isBusy.current = false;
      setBusy(null);
    }
  }
  const send = (channel: HrCodeChannel) =>
    void run('sending', async () => {
      setSent(await sendHrCode(channel));
      setCode('');
      setProblem({ ...NO_CODE_PROBLEM, waitUntil: sentJustNow(Date.now()) });
    });
  const open = (typed: string) => {
    if (typed.length === 6) void run('opening', () => confirmHrCode(typed, method));
  };
  function change(next: HrCodeMethod) {
    setMethod(next);
    setCode('');
    setProblem((now) => ({ ...now, text: '' }));
  }

  const now = Date.now();
  const frame = { title: CODE_TEXT.title, subtitle: CODE_TEXT.subtitle, busy: busy === 'opening', onClose: giveUpHrCode };
  const cancel = <Button label={CODE_TEXT.cancel} variant="secondary" size="sm" disabled={busy === 'opening'} onPress={giveUpHrCode} />;
  if (lockedUntil !== null && lockedUntil > now) {
    return (
      <HrSheet {...frame} title={CODE_TEXT.lockedTitle} subtitle={undefined} footer={cancel}>
        <HrSheetText tone="problem">{lockedText(lockedUntil, now)}</HrSheetText>
      </HrSheet>
    );
  }

  const isMobile = method === 'sms';
  const way = { method, sent, hasCode };
  const canType = mayType(way);
  const { sms, whatsapp } = twoStep.channels;
  const channel = sent?.channel ?? firstChannel(twoStep);
  const wait = secondsLeft(waitUntil, now);
  const testCode = isMobile && sent ? sent.testCode ?? twoStep.testCode : null;
  const other = (label: string, onPress: () => void, waits = false) => <Button label={label} variant="ghost" size="sm" fullWidth={false} disabled={busy !== null || waits} onPress={onPress} />;

  return (
    <HrSheet
      {...frame}
      footer={
        <>
          {cancel}
          {canType ? <Button label={CODE_TEXT.submit} size="sm" loading={busy === 'opening'} disabled={code.length !== 6 || busy !== null} onPress={() => open(code)} /> : null}
          {!canType && channel ? <Button label={wait > 0 ? sendAgainText(wait) : CODE_TEXT.send} icon="phone-portrait-outline" size="sm" loading={busy === 'sending'} disabled={wait > 0} onPress={() => send(channel)} /> : null}
        </>
      }
    >
      <Text style={styles.question} accessibilityLiveRegion="polite">{codeQuestion(way, twoStep)}</Text>
      {canType ? (
        // Another way is another field, so that the keyboard offers the code from the message only there.
        <CodeInput key={method} testID="hr-code" accessibilityLabel="6-digit code" autoFocus autoComplete={isMobile ? 'sms-otp' : 'one-time-code'} value={code} onChangeText={setCode} onComplete={open} />
      ) : null}
      {/* Once the login opens again, why it was locked says nothing any more. */}
      {text && lockedUntil === null ? <HrSheetText tone="problem">{text}</HrSheetText> : null}
      {testCode ? <HrSheetText>{`Test mode: the code is ${testCode}.`}</HrSheetText> : null}
      <View>
        <HrButtons>
          {isMobile && !canType ? other(CODE_TEXT.hasCode, () => setHasCode(true)) : null}
          {isMobile && canType && channel ? other(sendAgainText(wait), () => send(channel), wait > 0) : null}
          {isMobile && sms && whatsapp ? (sent?.channel === 'whatsapp' ? other(CODE_TEXT.bySms, () => send('sms')) : other(CODE_TEXT.byWhatsApp, () => send('whatsapp'))) : null}
          {twoStep.app && twoStep.mobile ? other(isMobile ? CODE_TEXT.useApp : CODE_TEXT.useMobile, () => change(isMobile ? 'totp' : 'sms')) : null}
        </HrButtons>
      </View>
    </HrSheet>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: spacing.lg },
  question: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
});
