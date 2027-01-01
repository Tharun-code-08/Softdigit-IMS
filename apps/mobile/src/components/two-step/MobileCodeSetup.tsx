import { useState } from 'react';
import { CodeInput } from '@/components/CodeInput';
import { SendAgain, StepText } from '@/components/two-step/parts';
import { ProofCode } from '@/components/two-step/ProofCode';
import { Button, Input, Muted } from '@/components/ui';
import { useCodeStep } from '@/hooks/use-code-step';
import { describeError } from '@/lib/errors';
import { firstChannel, sentText, type CodeChannel } from '@/lib/one-time-code';
import { confirmMobileCodes, sendMobileCodeAgain, startMobileCodes, type MobileCodesStarted } from '@/lib/two-step';
import { isSignInRefusal, isSixDigits, NUMBER_PROBLEM, numberToSend, refusesProof, type TwoStepProof, type TwoStepStatus } from '@/lib/two-step-rules';

/** `number`: as it was typed, or undefined for the one on the account. */
type Started = MobileCodesStarted & { number: string | undefined };

/**
 * Codes to a mobile: the number, then the code sent to it. With two-step on already, a code of a way that is on comes in
 * between. It is asked for after the number, because it works only once and for a short time.
 */
export function MobileCodeSetup({ status, button, finish, onSignInFirst }: {
  status: TwoStepStatus;
  button: string;
  /** Runs the last request and shows what comes after it; it throws what this step has to show. */
  finish: (work: () => Promise<string[] | null>) => Promise<void>;
  onSignInFirst: (words: string) => void;
}) {
  // While codes go to a number already, another one is wanted.
  const saved = status.mobile ? null : status.phone;
  const [useSaved, setUseSaved] = useState(saved !== null);
  const [typed, setTyped] = useState('');
  const [page, setPage] = useState<'number' | 'proof' | 'code'>('number');
  const [started, setStarted] = useState<Started | null>(null);
  /** The number is on another account and waits for SoftdigitIMS to approve it. */
  const [waitsFor, setWaitsFor] = useState<string | null>(null);
  const step = useCodeStep(onSignInFirst);

  const firstWay = firstChannel(status);
  const number = useSaved ? undefined : (numberToSend(typed) ?? undefined);
  const isReady = useSaved || number !== undefined;

  async function start(channel: CodeChannel, proof?: TwoStepProof) {
    setWaitsFor(null);
    try {
      const answer = await startMobileCodes({ phone: number, channel, proof });
      setStarted({ ...answer, number });
      setPage('code');
      step.codeSent(answer.channel);
    } catch (error) {
      const { code, message } = describeError(error);
      if (code !== 'NUMBER_NEEDS_APPROVAL') throw error;
      setWaitsFor(message);
      setPage('number');
    }
  }

  function goOn(channel: CodeChannel) {
    if (status.enabled) {
      step.clear();
      setWaitsFor(null);
      setPage('proof');
    } else void step.run('sending', () => start(channel), channel);
  }

  async function prove(channel: CodeChannel, proof: TwoStepProof) {
    try {
      await start(channel, proof);
    } catch (error) {
      if (refusesProof(error) || isSignInRefusal(describeError(error).code)) throw error;
      // The code that proves the person may be used up, so the next try asks for a new one.
      setPage('number');
      step.fail(error, channel);
    }
  }

  function anotherNumber() {
    step.clear();
    setStarted(null);
    setPage('number');
  }
  /** What was said about the one number does not stand over the other. */
  function takeSaved(isSaved: boolean) {
    setUseSaved(isSaved);
    setWaitsFor(null);
    step.clear();
  }

  if (page === 'proof' && firstWay) {
    return (
      <>
        <ProofCode status={status} button="Continue" onProof={(proof) => prove(firstWay, proof)} onSignInFirst={onSignInFirst} />
        <Button label="Use a different number" variant="ghost" onPress={anotherNumber} />
      </>
    );
  }

  if (page === 'code' && started) {
    /** Once the set-up has ended no code helps any more: it begins again with the number. */
    const whileItLasts = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        if (describeError(error).code === 'TWO_STEP_ENDED') setPage('number');
        throw error;
      }
    };
    const again = (channel: CodeChannel) =>
      void step.run('sending', () => whileItLasts(async () => {
        const answer = await sendMobileCodeAgain({ token: started.token, phone: started.number, channel });
        setStarted({ ...started, ...answer });
        step.codeSent(answer.channel);
      }), channel);
    const verify = (code: string) => {
      if (isSixDigits(code)) void step.run('checking', () => whileItLasts(() => finish(() => confirmMobileCodes({ token: started.token, phone: started.number, code }))));
    };
    return (
      <>
        <StepText>{sentText(started)}</StepText>
        {started.testCode ? <StepText>{`Test mode: the code is ${started.testCode}.`}</StepText> : null}
        <CodeInput testID="two-step-code" accessibilityLabel="Code from your mobile" autoFocus autoComplete="sms-otp" value={step.code} onChangeText={step.type} onComplete={verify} />
        {step.problem ? <StepText tone="problem">{step.problem}</StepText> : null}
        <Button label={button} size="lg" loading={step.busy === 'checking'} disabled={!isSixDigits(step.code) || step.busy !== null} onPress={() => verify(step.code)} />
        <SendAgain step={step} channel={started.channel} channels={started.channels} onSend={again} />
        <Button label="Use a different number" variant="ghost" disabled={step.busy !== null} onPress={anotherNumber} />
      </>
    );
  }

  if (!firstWay) return <StepText>Codes to a mobile cannot be sent right now. Try again later.</StepText>;
  const wait = step.wait(firstWay);
  const isWrong = !useSaved && typed.trim() !== '' && !isReady;
  return (
    <>
      {useSaved && saved ? (
        <>
          <StepText>{`Codes will go to ${saved}, the number on your account.`}</StepText>
          <Button label="Use a different number" variant="ghost" disabled={step.busy !== null} onPress={() => takeSaved(false)} />
        </>
      ) : (
        <>
          <Input
            testID="two-step-phone"
            label={status.mobile ? 'New mobile number' : 'Mobile number'}
            placeholder="98765 43210"
            keyboardType="phone-pad"
            autoComplete="tel"
            maxLength={20}
            value={typed}
            onChangeText={(next) => {
              setTyped(next);
              setWaitsFor(null);
              step.clear();
            }}
            onSubmitEditing={() => {
              if (isReady && wait === 0) goOn(firstWay);
            }}
            hint={isWrong ? NUMBER_PROBLEM : 'This also becomes the number on your account.'}
          />
          {saved ? <Button label={`Use ${saved} instead`} variant="ghost" disabled={step.busy !== null} onPress={() => takeSaved(true)} /> : null}
        </>
      )}
      {waitsFor ? <StepText tone="calm">{waitsFor}</StepText> : null}
      {step.problem ? <StepText tone="problem">{step.problem}</StepText> : null}
      <Button label={status.enabled ? 'Continue' : 'Send code'} size="lg" loading={step.busy === 'sending'} disabled={!isReady || wait > 0 || step.busy !== null} onPress={() => goOn(firstWay)} />
      {wait > 0 ? <Muted>{`You can send the next code in ${wait > 90 ? `${Math.ceil(wait / 60)} min` : `${wait} s`}.`}</Muted> : null}
    </>
  );
}
