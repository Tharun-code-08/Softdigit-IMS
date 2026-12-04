import { useState } from 'react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';

type Step = 'email' | 'code' | 'sent';

/**
 * Changing your sign-in email (email plan slice 4b): enter the new address, enter the code sent to
 * the current address, then open the link sent to the new address. Nothing changes until the link
 * is opened.
 */
export function ChangeEmailDialog({ open, onOpenChange, currentEmail }: { open: boolean; onOpenChange: (open: boolean) => void; currentEmail: string }) {
  const [step, setStep] = useState<Step>('email');
  const [newEmail, setNewEmail] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState('');
  const [codeSentTo, setCodeSentTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setStep('email');
    setNewEmail('');
    setCode('');
    setTicket('');
    setCodeSentTo('');
    setError('');
    setBusy(false);
  };

  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = apiData<{ ticket: string; codeSentTo: string }>(await api.post('/auth/me/email-change/start', { newEmail: newEmail.trim() }));
      setTicket(res.ticket);
      setCodeSentTo(res.codeSentTo);
      setStep('code');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not start the change. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/me/email-change/verify', { ticket, code: code.trim() });
      setStep('sent');
    } catch (err) {
      setError(getApiErrorMessage(err, 'That code did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" data-testid="change-email-dialog">
        <DialogHeader>
          <DialogTitle>Change sign-in email</DialogTitle>
          <DialogDescription>
            {step === 'email' && <>You sign in with {currentEmail}. Emails about your account go to this address.</>}
            {step === 'code' && <>We sent a 6-digit code to {codeSentTo || currentEmail}. Enter it to confirm it’s you.</>}
            {step === 'sent' && <>Almost done.</>}
          </DialogDescription>
        </DialogHeader>

        {step === 'email' && (
          <form onSubmit={start} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-email">New email address</Label>
              <Input id="new-email" type="email" autoComplete="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !newEmail.trim()}>{busy ? 'Sending code…' : 'Send code'}</Button>
            </DialogFooter>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={verify} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email-change-code">Code</Label>
              <Input
                id="email-change-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => { setStep('email'); setCode(''); setError(''); }}>Back</Button>
              <Button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Continue'}</Button>
            </DialogFooter>
          </form>
        )}

        {step === 'sent' && (
          <div className="space-y-4">
            <p className="text-sm text-foreground">
              We sent a link to <span className="font-medium">{newEmail.trim().toLowerCase()}</span>. Open it within an hour to finish the change.
              Until then you keep signing in with {currentEmail}.
            </p>
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
