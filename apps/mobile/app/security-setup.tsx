import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, usePreventRemove, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { Button, IconCircle, KeyboardAvoider, ListRow, Screen, Title, colors } from '@/components/ui';
import { showToast } from '@/components/Toast';
import { AppSetup } from '@/components/two-step/AppSetup';
import { BackupCodes } from '@/components/two-step/BackupCodes';
import { MobileCodeSetup } from '@/components/two-step/MobileCodeSetup';
import { SignInFirst, StepText } from '@/components/two-step/parts';
import { ProofCode } from '@/components/two-step/ProofCode';
import { useHrAsksTwoStep } from '@/hooks/use-hr-asks-two-step';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import { registerStepUpKey } from '@/lib/auth/step-up';
import { describeError } from '@/lib/errors';
import { askHrAccess } from '@/lib/hr/hr-access';
import { useHrDoor } from '@/lib/hr/hr-door';
import { hrAfterText, hrStepText } from '@/lib/hr/two-step-for-hr';
import { classifySaveError } from '@/lib/save-once';
import { logoutSession } from '@/lib/session';
import { getTwoStepStatus, newBackupCodes, removeTwoStepWay, turnOffTwoStep } from '@/lib/two-step';
import { afterVerify, AUTHENTICATOR_APPS, endOfLost, lostAnswerText, NOT_KNOWN, nothingToDo, twoStepMode, twoStepWords, TWO_STEP_DONE, type TwoStepMode, type TwoStepProof, type TwoStepStatus } from '@/lib/two-step-rules';
import { refreshStage } from '@/lib/welcome';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/** What stands in place of the step once it is done. */
type End =
  | { kind: 'codes'; codes: string[] }
  /** Two-step is on, but the answer with the backup codes was lost. They are shown only once. */
  | { kind: 'codes-lost' }
  /** The answer was lost and the server cannot be asked either. */
  | { kind: 'unknown' }
  | { kind: 'note'; text: string | null };

/** HR can be open behind this page, or closed until this very step: it says what comes next when the person goes back to it. */
function askHrAnew() {
  if (useHrDoor.getState().access) void askHrAccess().catch(() => undefined);
}

/**
 * Two-step verification in the phone app (mobile roadmap P12), by a code to the mobile or an authenticator app. It opens
 * - by itself, for roles that must use it: the server holds them here until one way is set up;
 * - from Settings › Security and from HR, with the `mode` of one change (two-step-rules).
 * A lost answer is never sent again by itself: the server is asked how two-step stands.
 */
export default function SecuritySetupScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const user = useAuthStore((s) => s.user);
  // As it was when the page opened: a renewed sign-in may bring the next stage while the backup codes still stand here.
  const [isHeld] = useState(user?.onboardingStage === 'SECURITY');
  const [mode, setMode] = useState<TwoStepMode>(() => (isHeld ? 'choose' : twoStepMode(params.mode)));
  const [isFirst, setIsFirst] = useState(mode === 'choose');
  const [status, setStatus] = useState<TwoStepStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [signInFirst, setSignInFirst] = useState<string | null>(null);
  const [end, setEnd] = useState<End | null>(null);
  /** The last request of a step runs, or is asked about: whoever left now would not hear what came of it. */
  const [working, setWorking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  /** An answer was lost, so a refusal after it may only say that it was done already. */
  const isUnsure = useRef(false);
  /** A second tap can come before the page is gone. */
  const hasLeft = useRef(false);
  const forHr = useHrAsksTwoStep();
  const person = { hasEmail: Boolean(user?.email), isOwner: user?.role === 'OWNER' };
  const hrAfter = forHr && status ? hrAfterText(mode, status, person) : null;

  const load = () => {
    setLoadError(null);
    getTwoStepStatus().then(setStatus, (error) => setLoadError(getApiErrorMessage(error, 'Could not load two-step verification. Try again.')));
  };
  useEffect(load, []);

  // A sign-out takes the page away without a question. For whoever is held here there is no page to go back to.
  const isSignedIn = useAuthStore((s) => s.accessToken !== null);
  const screenOpen = useScreenOpen();
  const letGo = usePreventRemove(isSignedIn && !isHeld && !leaving && (working || end?.kind === 'codes'), ({ repeat }) => {
    if (working) return;
    void confirmAction({ title: 'Leave without saving your backup codes?', message: 'They are not shown again.', confirmLabel: 'Leave', cancelLabel: 'Go back', tone: 'danger' }).then((isSure) => {
      if (!isSure) return;
      setLeaving(true);
      repeat();
    });
  });

  /** Closes this page, and never another one that has opened over it or that a second tap would meet. */
  function goBack(): boolean {
    if (hasLeft.current || !screenOpen()) return false;
    hasLeft.current = true;
    setLeaving(true);
    letGo();
    if (router.canGoBack()) router.back();
    else router.replace('/' as Href);
    return true;
  }

  /** Away from this page. Whoever was held here goes on to what the server has next for them. */
  async function leave(done?: string) {
    if (hasLeft.current) return;
    if (!isHeld) {
      if (done) showToast(done);
      // Behind another page by now: it says so here when the person comes back.
      if (!goBack() && done) setEnd({ kind: 'note', text: null });
      return;
    }
    setLeaving(true);
    setLeaveError(null);
    try {
      await refreshStage();
    } catch (error) {
      setLeaveError(getApiErrorMessage(error, 'Could not go on. Try again.'));
      return;
    } finally {
      setLeaving(false);
    }
    // Set-up done: now this phone may register its step-up key (one fingerprint prompt).
    if (user) void registerStepUpKey(user.id);
    router.replace('/' as Href);
  }

  /** The step is done. */
  async function goOn(codes: string[] | null, areCodesLost: boolean) {
    askHrAnew();
    const next = afterVerify(codes);
    if (areCodesLost) setEnd({ kind: 'codes-lost' });
    else if (next !== 'done') setEnd({ kind: 'codes', codes: next.codes });
    else if (hrAfter) setEnd({ kind: 'note', text: hrAfter });
    else await leave(mode === 'choose' ? undefined : TWO_STEP_DONE[mode]);
  }

  /** The last request of a step, and what comes after it. What is thrown is shown by the step. */
  async function finish(work: () => Promise<string[] | null>) {
    if (!status) return;
    let codes: string[] | null = null;
    let areCodesLost = false;
    setWorking(true);
    try {
      codes = await work();
    } catch (error) {
      if (classifySaveError(error, false).end === 'unknown') isUnsure.current = true;
      if (!isUnsure.current) throw error;
      const { noAnswer } = describeError(error);
      const came = endOfLost(mode, status, await getTwoStepStatus().catch(() => null));
      if (came === 'unknown' && noAnswer) {
        setEnd({ kind: 'unknown' });
        return;
      }
      if (came === 'unknown' || came === 'not-done') throw noAnswer ? new Error(lostAnswerText(mode)) : error;
      areCodesLost = came === 'codes-lost';
    } finally {
      setWorking(false);
    }
    await goOn(codes, areCodesLost);
  }

  async function checkAgain() {
    if (!status) return;
    setWorking(true);
    const now = await getTwoStepStatus().catch(() => null);
    setWorking(false);
    const came = endOfLost(mode, status, now);
    if (!now || came === 'unknown') return;
    if (came !== 'not-done') {
      await goOn(null, came === 'codes-lost');
      return;
    }
    showToast('It has not been done. Try again.', 'info');
    setStatus(now);
    setEnd(null);
  }

  function chooseAgain() {
    setMode('choose');
    // It can have been turned on in the browser meanwhile, and then no way begins here any more.
    getTwoStepStatus().then(setStatus, () => undefined);
  }

  function makeNewCodes() {
    isUnsure.current = false;
    setIsFirst(false);
    setMode('backup');
    setEnd(null);
    setStatus(null);
    load();
  }

  const nothing = status && !end ? nothingToDo(mode, status) : null;
  const isUnknown = end?.kind === 'unknown';
  const words = twoStepWords(mode, status?.enabled ?? false);
  const title = end?.kind === 'codes' ? 'Save your backup codes' : end && !isUnknown && mode !== 'choose' ? TWO_STEP_DONE[mode] : words.title;
  const hrText = forHr && status && !nothing ? hrStepText(mode, status, person) : null;
  const isAtStep = status !== null && !end && !nothing && !signInFirst;

  function body() {
    if (signInFirst) return <SignInFirst words={signInFirst} />;
    if (loadError) {
      return (
        <>
          <StepText tone="problem">{loadError}</StepText>
          <Button label="Try again" variant="secondary" onPress={load} />
        </>
      );
    }
    if (!status) return <ActivityIndicator size="large" color={colors.primary} style={styles.loading} />;
    if (end?.kind === 'codes') {
      return <BackupCodes codes={end.codes} email={user?.email ?? null} note={hrAfter} busy={leaving} onDone={() => void leave(mode === 'backup' ? TWO_STEP_DONE.backup : 'Two-step verification is on')} />;
    }
    if (end?.kind === 'codes-lost') {
      return (
        <>
          <StepText tone="calm">{`Two-step verification is on, but your backup codes did not reach this phone. Make new ones${isHeld ? ' under Settings, Security' : ''}.`}</StepText>
          {isHeld ? null : <Button label="Make new backup codes" size="lg" onPress={makeNewCodes} />}
          <Button label={isHeld ? 'Continue' : 'Later'} size="lg" variant={isHeld ? 'primary' : 'ghost'} loading={leaving} onPress={() => void leave()} />
        </>
      );
    }
    if (end?.kind === 'note' || nothing) {
      const text = end?.kind === 'note' ? end.text : nothing;
      return (
        <>
          {text ? <StepText>{text}</StepText> : null}
          <Button label={isHeld ? 'Continue' : 'Done'} size="lg" loading={leaving} onPress={() => void leave()} />
        </>
      );
    }
    return (
      <>
        {isUnknown ? (
          <>
            <StepText tone="problem">{NOT_KNOWN}</StepText>
            <Button label="Check again" size="lg" loading={working} onPress={() => void checkAgain()} />
          </>
        ) : null}
        {/* Out of sight and not gone: when it has not been done, its key, its number and the typed code are still good. */}
        <View style={isUnknown ? styles.hidden : styles.step}>{step(status)}</View>
      </>
    );
  }

  function step(status: TwoStepStatus) {
    const proved = (work: (proof: TwoStepProof) => Promise<string[] | null>) => (proof: TwoStepProof) => finish(() => work(proof));
    switch (mode) {
      case 'choose':
        return <Ways channels={status.channels} onChoose={setMode} />;
      case 'mobile':
      case 'change-number':
        return <MobileCodeSetup status={status} button={words.button} finish={finish} onSignInFirst={setSignInFirst} />;
      case 'app':
        return <AppSetup status={status} button={words.button} finish={finish} onSignInFirst={setSignInFirst} />;
      case 'backup':
        return <ProofCode status={status} button={words.button} onProof={proved(newBackupCodes)} onSignInFirst={setSignInFirst} />;
      case 'remove-mobile':
        return <ProofCode status={status} button={words.button} danger onProof={proved((proof) => removeTwoStepWay('sms', proof))} onSignInFirst={setSignInFirst} />;
      case 'remove-app':
        return <ProofCode status={status} button={words.button} danger onProof={proved((proof) => removeTwoStepWay('totp', proof))} onSignInFirst={setSignInFirst} />;
      case 'off':
        return <ProofCode status={status} button={words.button} danger onProof={proved(turnOffTwoStep)} onSignInFirst={setSignInFirst} />;
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Title>{title}</Title>
          {isAtStep ? <StepText>{`${isHeld && mode === 'choose' ? 'Your role needs two-step verification. ' : ''}${words.text}`}</StepText> : null}
          {isAtStep && hrText ? <StepText>{hrText}</StepText> : null}
          {body()}
          {leaveError ? <StepText tone="problem">{leaveError}</StepText> : null}
          {isAtStep && isFirst && mode !== 'choose' ? <Button label="Choose another way" variant="ghost" disabled={working} onPress={chooseAgain} /> : null}
          {(end && !isUnknown) || (nothing && !isHeld) ? null : isHeld ? (
            <Button label="Sign out" variant="ghost" disabled={working} onPress={() => void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href))} />
          ) : (
            <Button label="Cancel" variant="ghost" disabled={working} onPress={goBack} />
          )}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

/** The two ways, mobile codes first as on the website. Where no code can be sent, only the app is offered. */
function Ways({ channels: { sms, whatsapp }, onChoose }: { channels: TwoStepStatus['channels']; onChoose: (mode: TwoStepMode) => void }) {
  const how = sms && whatsapp ? 'by text message or on WhatsApp' : whatsapp ? 'on WhatsApp' : 'by text message';
  return (
    <View style={styles.ways}>
      {sms || whatsapp ? (
        <ListRow left={<IconCircle name="phone-portrait-outline" size={36} />} title="Get codes on my mobile" subtitle={`We send a 6-digit code ${how}.`} onPress={() => onChoose('mobile')} />
      ) : null}
      <ListRow left={<IconCircle name="key-outline" size={36} />} title="Use an authenticator app" subtitle={`${AUTHENTICATOR_APPS} shows the code, also without signal.`} onPress={() => onChoose('app')} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingVertical: spacing.xl },
  loading: { paddingVertical: spacing.xl },
  step: { gap: spacing.md },
  hidden: { display: 'none' },
  ways: { borderRadius: spacing.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
});
