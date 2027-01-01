import { useState } from 'react';
import { CodeInput } from '@/components/CodeInput';
import { SendAgain, StepText } from '@/components/two-step/parts';
import { Button, Subtitle } from '@/components/ui';
import { useCodeStep } from '@/hooks/use-code-step';
import { codeQuestion, CODE_WORDS, firstChannel, firstMethod, mayType, sendAgainText, type CodeChannel, type CodeMethod } from '@/lib/one-time-code';
import { sendProofCode, type CodeSent } from '@/lib/two-step';
import { isSixDigits, proofMethod, type TwoStepProof, type TwoStepStatus } from '@/lib/two-step-rules';

/**
 * "First confirm it's you" before two-step is changed: a code of a way that is on. It works for one request, so `onProof`
 * sends it at once and it is kept nowhere. What `onProof` throws is shown here, and the person types another.
 */
export function ProofCode({ status, button, danger = false, onProof, onSignInFirst }: {
  status: TwoStepStatus;
  button: string;
  danger?: boolean;
  onProof: (proof: TwoStepProof) => Promise<void>;
  onSignInFirst: (words: string) => void;
}) {
  const [method, setMethod] = useState<CodeMethod>(() => firstMethod(status));
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [hasCode, setHasCode] = useState(false);
  const step = useCodeStep(onSignInFirst);

  const send = (channel: CodeChannel) =>
    void step.run('sending', async () => {
      const answer = await sendProofCode(channel);
      setSent(answer);
      step.codeSent(answer.channel);
    }, channel);
  const submit = (typed: string) => {
    if (isSixDigits(typed)) void step.run('checking', () => onProof({ code: typed, method: proofMethod(status, method) }));
  };
  function change(next: CodeMethod) {
    setMethod(next);
    step.clear();
  }

  const isMobile = method === 'sms';
  const way = { method, sent, hasCode };
  const canType = mayType(way);
  const channel = sent?.channel ?? firstChannel(status);
  const wait = channel ? step.wait(channel) : 0;
  const testCode = isMobile && sent ? sent.testCode : null;

  return (
    <>
      <Subtitle>First confirm it’s you</Subtitle>
      <StepText>{codeQuestion(way, status)}</StepText>
      {canType ? (
        // Another way is another field, so that the keyboard offers the code from the message only there.
        <CodeInput
          key={method}
          testID="two-step-proof"
          accessibilityLabel={isMobile ? 'Code from your mobile' : 'Authenticator code'}
          autoFocus
          autoComplete={isMobile ? 'sms-otp' : 'one-time-code'}
          value={step.code}
          onChangeText={step.type}
          onComplete={submit}
        />
      ) : null}
      {testCode ? <StepText>{`Test mode: the code is ${testCode}.`}</StepText> : null}
      {step.problem ? <StepText tone="problem">{step.problem}</StepText> : null}
      {canType ? (
        <Button label={button} size="lg" variant={danger ? 'danger' : 'primary'} loading={step.busy === 'checking'} disabled={!isSixDigits(step.code) || step.busy !== null} onPress={() => submit(step.code)} />
      ) : channel ? (
        <Button label={wait > 0 ? sendAgainText(wait) : status.phone ? `Send code to ${status.phone}` : CODE_WORDS.send} size="lg" loading={step.busy === 'sending'} disabled={wait > 0 || step.busy !== null} onPress={() => send(channel)} />
      ) : null}
      {isMobile && canType && channel ? <SendAgain step={step} channel={channel} channels={status.channels} onSend={send} /> : null}
      {isMobile && !canType ? <Button label={CODE_WORDS.hasCode} variant="ghost" disabled={step.busy !== null} onPress={() => setHasCode(true)} /> : null}
      {status.mobile && status.app ? <Button label={isMobile ? CODE_WORDS.useApp : CODE_WORDS.useMobile} variant="ghost" disabled={step.busy !== null} onPress={() => change(isMobile ? 'totp' : 'sms')} /> : null}
    </>
  );
}
