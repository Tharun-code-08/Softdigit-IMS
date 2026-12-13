import { useEffect, useState } from 'react';
import { Smartphone } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';

export type CodeChannel = 'sms' | 'whatsapp';
export type PhoneSetupResult = { backupCodes: string[] | null; phone: string };
type Started = { token: string; phone: string; channel: CodeChannel; channels: Record<CodeChannel, boolean>; testCode: string | null };

const unwrap = <T,>(response: { data: { data?: T } | T }): T => ((response.data as { data?: T }).data ?? response.data) as T;
const RESEND_SECONDS = 60;
export const channelWords = (channel: CodeChannel) => (channel === 'whatsapp' ? 'on WhatsApp' : 'by text message');

/** Seconds left before Resend works again. */
export function useCountdown(): [number, () => void] {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return [left, () => setLeft(RESEND_SECONDS)];
}

/**
 * Two-step by mobile code: the number (or the one on the account), then the code sent to it.
 * Used by the one-time security step and Settings → Security. `currentCode` is the code from
 * the current method when switching.
 */
export function PhoneCodeSetup({
  savedPhone,
  currentCode,
  currentMethod,
  submitLabel = 'Turn on two-step verification',
  onDone,
  onCancel,
}: {
  /** The account's verified number, masked ("+91••••••3210"), offered without retyping. */
  savedPhone?: string | null;
  currentCode?: string;
  /** Which way `currentCode` came from, when both ways are on. */
  currentMethod?: 'sms' | 'totp';
  submitLabel?: string;
  onDone: (result: PhoneSetupResult) => void;
  onCancel?: () => void;
}) {
  const [useSaved, setUseSaved] = useState(Boolean(savedPhone));
  const [phone, setPhone] = useState('');
  const [started, setStarted] = useState<Started | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** The number is on another account and waits for SoftdigitIMS to approve it: not a mistake, so not shown as one. */
  const [waiting, setWaiting] = useState('');
  const [info, setInfo] = useState('');
  const [wait, restartWait] = useCountdown();

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setWaiting('');
    try {
      await work();
    } catch (failure) {
      const message = getApiErrorMessage(failure, 'Something went wrong. Try again.');
      const code = (failure as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code;
      if (code === 'NUMBER_NEEDS_APPROVAL') setWaiting(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  const typedPhone = useSaved ? undefined : phone.trim();

  const send = (channel: CodeChannel = 'sms') => run(async () => {
    const result = unwrap<Started>(await api.post('/auth/mfa/settings/phone/start', { phone: typedPhone, channel, currentCode, currentMethod }));
    setStarted(result);
    setCode('');
    setInfo(`We sent a 6-digit code ${channelWords(result.channel)} to ${result.phone}.`);
    restartWait();
  });

  const resend = (channel: CodeChannel) => run(async () => {
    if (!started) return;
    const result = unwrap<{ channel: CodeChannel; phone: string }>(await api.post('/auth/mfa/settings/phone/resend', { token: started.token, phone: typedPhone, channel }));
    setStarted({ ...started, channel: result.channel });
    setInfo(`We sent a new code ${channelWords(result.channel)} to ${result.phone}.`);
    restartWait();
  });

  const verify = () => run(async () => {
    if (!started) return;
    const result = unwrap<PhoneSetupResult>(await api.post('/auth/mfa/settings/phone/verify', { token: started.token, phone: typedPhone, code }));
    onDone(result);
  });

  const alert = error ? (
    <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</div>
  ) : waiting ? (
    <div role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{waiting}</div>
  ) : null;

  if (!started) {
    return (
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {alert}
        <div className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
          <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <span>Each time you sign in on a new device, we send a 6-digit code to your mobile. If a text doesn’t arrive, you can get it on WhatsApp.</span>
        </div>
        {useSaved && savedPhone ? (
          <div className="space-y-1 text-sm">
            <p>Codes will go to <strong>{savedPhone}</strong>, the number on your account.</p>
            <button type="button" className="min-h-6 underline" onClick={() => setUseSaved(false)}>Use a different number</button>
          </div>
        ) : (
          <div>
            <Label htmlFor="two-step-phone">Mobile number</Label>
            <Input id="two-step-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" required value={phone} onChange={(event) => setPhone(event.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">Indian numbers need no +91. This also becomes the number on your account.</p>
            {savedPhone && <button type="button" className="mt-1 min-h-6 text-sm underline" onClick={() => setUseSaved(true)}>Use {savedPhone} instead</button>}
          </div>
        )}
        <Button className="w-full" type="submit" disabled={busy || (!useSaved && phone.replace(/\D/g, '').length < 10)}>Send code</Button>
        {onCancel && <button type="button" className="min-h-6 text-sm underline" onClick={onCancel}>Cancel</button>}
      </form>
    );
  }

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
      {alert}
      {info && <p className="text-sm" role="status">{info}</p>}
      {started.testCode && <p className="text-xs text-muted-foreground">Test mode: the code is {started.testCode}.</p>}
      <div>
        <Label htmlFor="two-step-code">6-digit code</Label>
        <Input id="two-step-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
      </div>
      <Button className="w-full" type="submit" disabled={busy || code.length !== 6}>{submitLabel}</Button>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <button type="button" className="min-h-6 underline disabled:no-underline disabled:opacity-60" disabled={busy || wait > 0} onClick={() => void resend(started.channel)}>
          {wait > 0 ? `Resend in ${wait}s` : 'Resend code'}
        </button>
        {started.channels.whatsapp && started.channel !== 'whatsapp' && (
          <button type="button" className="min-h-6 underline" disabled={busy} onClick={() => void resend('whatsapp')}>Send on WhatsApp instead</button>
        )}
        {started.channels.sms && started.channel !== 'sms' && (
          <button type="button" className="min-h-6 underline" disabled={busy || wait > 0} onClick={() => void resend('sms')}>Send a text message instead</button>
        )}
        <button type="button" className="min-h-6 underline" disabled={busy} onClick={() => { setStarted(null); setInfo(''); setError(''); setWaiting(''); }}>Change number</button>
      </div>
    </form>
  );
}

export default PhoneCodeSetup;
