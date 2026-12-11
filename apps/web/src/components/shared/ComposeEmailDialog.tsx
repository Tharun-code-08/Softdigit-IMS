import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertTriangle, Send } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { fetchEmailDraft, useSendDocumentEmail, type ComposeBody, type EmailDraft, type SendableKind, type SendPeriod } from '@/hooks/use-document-send';
import { getApiErrorMessage } from '@/lib/api-error';
import { toastDocumentSent } from '@/lib/document-send-result';

const MAX_MESSAGE = 5000;

/** Looks like an address (the server checks it properly): something@something.tld, no spaces. */
const looksLikeAddress = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** "a@x.com, b@y.com" or one per line, as a list. */
export function parseAddressList(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map((a) => a.trim())
    .filter(Boolean);
}

type ComposeEmailDialogProps = {
  kind: SendableKind;
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A document that was sent before is sent again on purpose. */
  resend?: boolean;
  /** For a statement of account: the period it covers (the API defaults it to this month so far). */
  period?: SendPeriod;
};

/**
 * Sends a document by email the way the person wants it: the standard email with a note on top, other
 * recipients, copies or another subject. Nothing here is a free-form mail client: the email is always
 * about this one document, with its PDF.
 */
export function ComposeEmailDialog({ kind, id, open, onOpenChange, resend = false, period }: ComposeEmailDialogProps) {
  const navigate = useNavigate();
  const sendMut = useSendDocumentEmail(kind);

  const draftQuery = useQuery({
    queryKey: ['email-draft', kind, id, period?.from ?? '', period?.to ?? ''],
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    queryFn: () => fetchEmailDraft(kind, id, {}, period),
  });
  const draft = draftQuery.data;

  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [preview, setPreview] = useState<EmailDraft | null>(null);
  const [previewing, setPreviewing] = useState(false);

  // Start from the standard email each time the dialog opens.
  useEffect(() => {
    if (!draft) return;
    setTo(draft.to);
    setCc('');
    setBcc('');
    setSubject(draft.subject);
    setMessage('');
    setTab('edit');
    setPreview(null);
  }, [draft]);

  /** Only what differs from the standard email goes to the server. */
  const compose = useMemo<ComposeBody>(() => {
    const body: ComposeBody = {};
    if (draft && to.trim().toLowerCase() !== draft.to) body.to = to.trim();
    const ccList = parseAddressList(cc);
    const bccList = parseAddressList(bcc);
    // Copies set up in Email Notifications are added by the server; these are the extra ones.
    if (ccList.length) body.cc = ccList;
    if (bccList.length) body.bcc = bccList;
    if (draft && subject.trim() && subject.trim() !== draft.subject) body.subject = subject.trim();
    if (message.trim()) body.message = message;
    return body;
  }, [draft, to, cc, bcc, subject, message]);

  const suggestions = (draft?.suggestions ?? []).filter((a) => a !== to.trim().toLowerCase());
  const tooLong = message.length > MAX_MESSAGE;
  const problem = !to.trim()
    ? 'Enter who to send it to.'
    : !looksLikeAddress(to.trim())
      ? 'Enter a valid email address to send it to.'
      : tooLong
        ? `The message can be at most ${MAX_MESSAGE} characters.`
        : null;

  const showPreview = async () => {
    setTab('preview');
    setPreviewing(true);
    try {
      setPreview(await fetchEmailDraft(kind, id, compose, period));
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Could not prepare the preview'));
      setTab('edit');
    } finally {
      setPreviewing(false);
    }
  };

  const onSend = async () => {
    try {
      const result = await sendMut.mutateAsync({ id, resend, compose, period });
      toastDocumentSent(result, navigate);
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to send email'));
    }
  };

  const warnings = (tab === 'preview' && preview ? preview.warnings : draft?.warnings) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" aria-describedby="compose-email-description">
        <DialogHeader>
          <DialogTitle>{resend ? 'Resend email' : 'Send email'}{draft ? ` · ${draft.documentNumber}` : ''}</DialogTitle>
          <DialogDescription id="compose-email-description">
            The document goes as a PDF attachment. Add a note, change who gets it, or leave everything as it is.
          </DialogDescription>
        </DialogHeader>

        {draftQuery.isLoading ? (
          <p className="py-6 text-sm text-muted-foreground" role="status">Preparing the email…</p>
        ) : draftQuery.isError ? (
          <p className="py-6 text-sm text-destructive" role="alert">
            {getApiErrorMessage(draftQuery.error, 'The email could not be prepared.')}
          </p>
        ) : draft ? (
          <div className="space-y-4">
            {draft.sender ? (
              <p className="text-xs text-muted-foreground">
                Sent as <span className="font-medium text-foreground">{draft.sender.label}</span>
                {draft.sender.replyTo ? <> · replies go to {draft.sender.replyTo}</> : null}
              </p>
            ) : null}

            {warnings.length ? (
              <ul className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200" role="alert">
                {warnings.map((w) => (
                  <li key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{w}</li>
                ))}
              </ul>
            ) : null}

            <div role="tablist" aria-label="Email" className="flex gap-1 border-b border-border">
              <button type="button" role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === 'edit' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground'}`}>Write</button>
              <button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => void showPreview()} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === 'preview' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground'}`}>Preview</button>
            </div>

            {tab === 'edit' ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="compose-to">To</Label>
                  {/* No address on the record: the person types one, and the API says so in a warning above. */}
                  <Input
                    id="compose-to"
                    type="email"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    autoComplete="off"
                    placeholder={draft.to ? undefined : 'name@example.com'}
                    autoFocus={!draft.to}
                  />
                  {suggestions.length ? (
                    <div className="flex flex-wrap gap-1.5" aria-label="Addresses on the record">
                      {suggestions.map((address) => (
                        <button key={address} type="button" onClick={() => setTo(address)} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                          {address}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                {draft.cc.length || draft.bcc.length ? (
                  <p className="text-xs text-muted-foreground">
                    Always copied (from Email Notifications settings): {[...draft.cc, ...draft.bcc].join(', ')}
                  </p>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="compose-cc">Cc</Label>
                    <Input id="compose-cc" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Separate with commas" autoComplete="off" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="compose-bcc">Bcc</Label>
                    <Input id="compose-bcc" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="Separate with commas" autoComplete="off" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="compose-subject">Subject</Label>
                  <Input id="compose-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="compose-message">Note (shown above the email)</Label>
                  <Textarea id="compose-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Optional: a few words for the recipient" />
                  <p className={`text-right text-xs ${tooLong ? 'text-destructive' : 'text-muted-foreground'}`}>{message.length}/{MAX_MESSAGE}</p>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {previewing || !preview ? (
                  <p className="py-6 text-sm text-muted-foreground" role="status">Preparing the preview…</p>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      To {preview.to}
                      {preview.cc.length ? ` · Cc ${preview.cc.join(', ')}` : ''}
                      {preview.bcc.length ? ` · Bcc ${preview.bcc.join(', ')}` : ''}
                    </p>
                    <p className="text-sm font-medium">{preview.subject}</p>
                    <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="h-80 w-full rounded-md border border-border bg-white" />
                  </>
                )}
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void onSend()} disabled={!draft || sendMut.isPending || Boolean(problem)} title={problem ?? undefined}>
            <Send className="mr-2 h-4 w-4" aria-hidden="true" />
            {sendMut.isPending ? 'Sending…' : resend ? 'Resend' : 'Send'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
