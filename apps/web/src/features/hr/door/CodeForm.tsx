import { useCallback, useEffect, useRef, useState } from 'react';
import { channelWords, useCountdown } from '@/components/auth/PhoneCodeSetup';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { closeDoorBy, doorCodeOf, useHrDoor, type HrCodeChannel, type HrCodeMethod, type HrTwoStep } from '@/lib/hr-door';
import { Banner, Button, LoadProblem, Note } from '../ui/basics';
import { TextField } from '../ui/fields';
import { askHrAccess, openWithCode, sendHrCode } from './hr-access';

type Props = { submitLabel: string; onCancel?: () => void };

/** Asks for the code of the person's two-step: from the authenticator app, or sent to their mobile. */
export function CodeForm(props: Props) {
  const twoStep = useHrDoor((s) => s.access?.twoStep ?? null);
  return twoStep ? <TypeCode twoStep={twoStep} {...props} /> : <WaysToACode />;
}

/** A request was refused before it was known how this person gets their codes. */
function WaysToACode() {
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => {
    setError(null);
    askHrAccess().catch(setError);
  }, []);
  useEffect(load, [load]);
  if (error) return <LoadProblem what="question for your code" error={error} onRetry={load} />;
  return <div role="status" aria-label="Loading" className="h-10 animate-pulse rounded-hr-control bg-hr-subtle" />;
}

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const retryAfter = (error: unknown) =>
  (error as { response?: { data?: { error?: { details?: { retryAfterSeconds?: number } } } } }).response?.data?.error?.details?.retryAfterSeconds;

function whatWentWrong(error: unknown): string {
  // With CODE_LIMIT the server says how long to wait.
  if ((error as { response?: { status?: number } }).response?.status === 429 && getApiErrorCode(error) !== 'CODE_LIMIT') return 'That was too often in a short time. Wait a minute, then try again.';
  return getApiErrorMessage(error, 'That did not work. Try again.');
}

function TypeCode({ twoStep, submitLabel, onCancel }: Props & { twoStep: HrTwoStep }) {
  const [method, setMethod] = useState<HrCodeMethod>(twoStep.method ?? (twoStep.app ? 'totp' : 'sms'));
  const [sent, setSent] = useState<{ phone: string; channel: HrCodeChannel; testCode: string | null } | null>(null);
  /** Sent before this form was open, for example before the page was reloaded. */
  const [hasCode, setHasCode] = useState(false);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<'sending' | 'opening' | null>(null);
  const [wait, startWait] = useCountdown();
  /** The code that was sent cannot be used any more, so nobody has to wait for a new one. */
  const [hasEnded, setHasEnded] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (lockedUntil === null) return;
    const timer = window.setTimeout(() => setLockedUntil(null), lockedUntil - Date.now());
    return () => window.clearTimeout(timer);
  }, [lockedUntil]);

  async function run(what: 'sending' | 'opening', work: () => Promise<unknown>) {
    setBusy(what);
    setProblem('');
    try {
      await work();
    } catch (error: unknown) {
      const door = doorCodeOf(error);
      const reason = getApiErrorCode(error);
      const seconds = retryAfter(error);
      setHasEnded(reason === 'CODE_ENDED' || reason === 'CODE_TRIES_USED');
      if (door) closeDoorBy(door);
      else if (reason === 'LOGIN_LOCKED' && seconds) setLockedUntil(Date.now() + seconds * 1000);
      else setProblem(whatWentWrong(error));
      setCode('');
      form.current?.querySelector('input')?.focus();
    } finally {
      setBusy(null);
    }
  }

  const send = (channel: HrCodeChannel) => run('sending', async () => {
    setSent(await sendHrCode(channel));
    setHasEnded(false);
    setCode('');
    startWait();
  });
  const open = () => run('opening', () => openWithCode(code, method));
  const change = (next: HrCodeMethod) => { setMethod(next); setCode(''); setProblem(''); };

  if (lockedUntil !== null) {
    return <Banner tone="danger" icon="lock" title="Your login is locked for a while" message={`There were too many wrong codes. Try again after ${clock(lockedUntil)}.`} />;
  }
  const isMobile = method === 'sms';
  const mayType = !isMobile || sent !== null || hasCode;
  const { sms, whatsapp } = twoStep.channels;
  const firstChannel: HrCodeChannel | null = sms ? 'sms' : whatsapp ? 'whatsapp' : null;
  const channel = sent?.channel ?? firstChannel;
  const phone = twoStep.phone ?? 'your mobile';
  const testCode = isMobile && (sent?.testCode ?? twoStep.testCode);
  return (
    <form ref={form} noValidate className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (mayType && code.length === 6 && !busy) void open(); }}>
      <p className="hr-body" role="status">
        {!isMobile ? 'Open your authenticator app and type the 6-digit code it shows now.'
          : sent ? `We sent a 6-digit code ${channelWords(sent.channel)} to ${sent.phone}.`
            : hasCode ? `Type the 6-digit code we sent to ${phone}.`
              : firstChannel ? `We send a 6-digit code to ${phone}.`
                : `We cannot send codes right now. ${twoStep.app ? 'Use your authenticator app.' : 'Reload the page later and try again.'}`}
      </p>
      {mayType ? (
        <TextField
          key={method}
          label="6-digit code"
          name="hr-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={code}
          onChange={(typed) => { setCode(typed.replace(/\D/g, '').slice(0, 6)); setProblem(''); }}
          error={problem}
        />
      ) : problem && <Banner tone="danger" title={problem} />}
      {sent && testCode && <Note icon="info">Test mode: the code is {testCode}.</Note>}
      <div className="flex flex-wrap gap-3">
        {onCancel && <Button look="secondary" disabled={busy === 'opening'} onClick={onCancel}>Cancel</Button>}
        {mayType
          ? <Button type="submit" disabled={code.length !== 6} busy={busy === 'opening' && 'Checking'}>{submitLabel}</Button>
          : firstChannel && <Button icon="smartphone" autoFocus busy={busy === 'sending' && 'Sending'} onClick={() => void send(firstChannel)}>Send the code</Button>}
      </div>
      <div className="flex flex-wrap gap-3 empty:hidden">
        {isMobile && !mayType && <Button look="tertiary" size="small" disabled={busy !== null} onClick={() => { setHasCode(true); setProblem(''); }}>I already have a code</Button>}
        {isMobile && mayType && channel && (
          <Button look="tertiary" size="small" disabled={busy !== null || (wait > 0 && !hasEnded)} onClick={() => void send(channel)}>
            {wait > 0 && !hasEnded ? `Send a new code in ${wait} s` : 'Send a new code'}
          </Button>
        )}
        {isMobile && sms && whatsapp && (sent?.channel === 'whatsapp'
          ? <Button look="tertiary" size="small" disabled={busy !== null} onClick={() => void send('sms')}>Send a text message instead</Button>
          : <Button look="tertiary" size="small" disabled={busy !== null} onClick={() => void send('whatsapp')}>Send it on WhatsApp</Button>
        )}
        {twoStep.app && twoStep.mobile && (
          <Button look="tertiary" size="small" disabled={busy !== null} onClick={() => change(isMobile ? 'totp' : 'sms')}>
            {isMobile ? 'Use the authenticator app' : 'Get the code on my mobile'}
          </Button>
        )}
      </div>
    </form>
  );
}
