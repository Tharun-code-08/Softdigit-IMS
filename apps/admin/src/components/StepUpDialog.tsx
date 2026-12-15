import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { api, errorMessage, unwrap } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useStepUp } from '@/lib/step-up';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-center font-mono text-lg tracking-[0.4em] focus:border-slate-500 focus:outline-none';

type Options = { authenticator: boolean; emailMasked: string; passMinutes: number };
type EmailCode = { ticket: string; emailMasked: string; expiresAt: string; testMode: boolean };
type Pass = { token: string; expiresAt: string };

/** Mounted once (AppProviders). Shows while a money or account change waits for a code. */
export function StepUpHost() {
  const open = useStepUp((s) => s.open);
  return open ? <StepUpDialog /> : null;
}

/**
 * Confirm it's you (release 13): a fresh code from the authenticator app, or a code sent to the admin's email. The
 * pass lasts 5 minutes for this sign-in; the change that asked for it is then sent again by itself.
 */
export function StepUpDialog() {
  const succeed = useStepUp((s) => s.succeed);
  const cancel = useStepUp((s) => s.cancel);
  const accessToken = useSession((s) => s.accessToken);
  const [code, setCode] = useState('');
  const [emailed, setEmailed] = useState<EmailCode | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const options = useQuery({ queryKey: ['platform', 'step-up'], queryFn: async () => unwrap<Options>((await api.get('/platform/step-up')).data), staleTime: 60_000 });
  const sendEmail = useMutation({
    mutationFn: async () => unwrap<EmailCode>((await api.post('/platform/step-up/email-code')).data),
    onSuccess: (result) => {
      setEmailed(result);
      setCode('');
      setFormError(null);
      codeRef.current?.focus();
    },
  });
  const verify = useMutation({
    mutationFn: async (body: { code: string; ticket?: string }) => unwrap<Pass>((await api.post('/platform/step-up/verify', body)).data),
    onSuccess: (pass) => succeed({ ...pass, accessToken: accessToken ?? '' }),
  });

  const busy = verify.isPending || sendEmail.isPending;
  const usesEmail = Boolean(emailed) || options.data?.authenticator === false;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    if (!/^\d{6}$/.test(code.trim())) return setFormError('Enter the 6-digit code.');
    if (usesEmail && !emailed) return setFormError('Ask for a code by email first.');
    verify.mutate({ code: code.trim(), ...(emailed ? { ticket: emailed.ticket } : {}) });
  };

  const error = formError ?? (verify.error ? errorMessage(verify.error) : null) ?? (sendEmail.error ? errorMessage(sendEmail.error) : null);

  return (
    <Dialog title="Confirm it’s you" description="This change moves or records money, or locks people out. Confirm with a code; it is good for 5 minutes." onClose={cancel} busy={busy} size="sm" initialFocus={codeRef}>
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Confirm it’s you">
        {options.isPending ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : emailed ? (
          <p className="text-sm text-slate-700">
            We sent a code to <strong>{emailed.emailMasked}</strong>. It works once, for 10 minutes{emailed.testMode ? ' (test mode: the code is the test code)' : ''}.
          </p>
        ) : options.data?.authenticator ? (
          <p className="text-sm text-slate-700">Enter the current code from your authenticator app. A code already used cannot be used again.</p>
        ) : (
          <p className="text-sm text-slate-700">No authenticator app is set up on this account. Ask for a code by email.</p>
        )}

        <label className="block space-y-1 text-sm">
          <span className="font-medium">{emailed ? 'Code from the email' : 'Code'}</span>
          <input ref={codeRef} className={inputClass} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-describedby="step-up-hint" />
        </label>
        <p id="step-up-hint" className="text-xs text-slate-500">
          {options.data ? `Codes by email go to ${options.data.emailMasked}.` : ' '}{' '}
          <button type="button" className="underline disabled:opacity-50" onClick={() => sendEmail.mutate()} disabled={busy}>
            {sendEmail.isPending ? 'Sending…' : emailed ? 'Send a new code' : 'Email me a code instead'}
          </button>
        </p>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={cancel} disabled={busy} className={buttonClass('secondary')}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={buttonClass('primary')}>
            {verify.isPending ? 'Checking…' : 'Confirm'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
