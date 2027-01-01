import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { Notice } from '../components/bits';
import type { MailAbout, Permission } from '../types';
import { readFilled, useEmailTemplates, useStartMail, type MailSent } from './hooks';

/** Writes to somebody first. The mail goes from the company's own address; their answer comes into the inbox. */
export default function EmailDialog({ about, to, name, permissions, onClose }: { about: MailAbout; to: string; name: string; permissions: Permission[]; onClose: () => void }) {
  const id = useId();
  const send = useStartMail();
  const templates = useEmailTemplates();
  const [template, setTemplate] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [filling, setFilling] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState<MailSent | null>(null);
  // One key for one mail: sending it again after a lost answer does not send it twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const mail = permissions.find((one) => one.channel === 'EMAIL' && one.purpose === 'ENQUIRY');
  const stopped = mail?.state === 'NO';

  const choose = async (next: string) => {
    setTemplate(next);
    if (!next) return;
    setFilling(true);
    setProblem('');
    try {
      const filled = await readFilled(next, about);
      setSubject(filled.subject);
      setText(filled.text);
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not read the template'));
    } finally {
      setFilling(false);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = !subject.trim() ? 'Type a subject' : !text.trim() ? 'Type the email' : '';
    setProblem(wrong);
    if (wrong) return;
    try {
      const answer = await send.mutateAsync({ ...about, subject: subject.trim(), text: text.trim(), key });
      if (answer.status === 'FAILED') {
        setProblem(`It was not sent: ${answer.error ?? 'the mail server refused it'}`);
        setKey(crypto.randomUUID());
        return;
      }
      toast.success(`Email sent to ${name}`);
      setSent(answer);
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not send the email'));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
          <DialogHeader><DialogTitle>Email to {name}</DialogTitle><DialogDescription>{to}. It goes from your shop's address.</DialogDescription></DialogHeader>
          {sent ? (
            <>
              <p role="status" className="text-sm">{sent.status === 'UNKNOWN' ? 'The mail server did not answer. It may have gone: look in the inbox before you write again.' : 'It has gone. The answer comes into your inbox.'}</p>
              <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button asChild><Link to={`/crm/inbox/${sent.chatId}`}>Open the chat</Link></Button></DialogFooter>
            </>
          ) : stopped ? (
            <>
              <Notice warn>This person asked for no more emails.</Notice>
              <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button></DialogFooter>
            </>
          ) : (
            <>
              {mail && mail.state !== 'YES' ? <Notice warn>We do not know whether this person agreed to emails. Write only about their enquiry.</Notice> : null}
              {templates.data?.length ? (
                <div className="space-y-1.5"><Label htmlFor={`${id}-template`}>Template</Label><ChoiceSelect id={`${id}-template`} value={template} emptyLabel="Without a template" disabled={filling} onValueChange={(next) => void choose(next)} options={templates.data.map((one) => ({ value: one.id, label: one.name }))} /></div>
              ) : null}
              <div className="space-y-1.5"><Label htmlFor={`${id}-subject`}>Subject</Label><Input id={`${id}-subject`} maxLength={200} autoComplete="off" value={subject} onChange={(event) => setSubject(event.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor={`${id}-text`}>Text</Label><Textarea id={`${id}-text`} rows={10} maxLength={10_000} value={text} onChange={(event) => setText(event.target.value)} /></div>
              <FormErrorBanner message={problem} />
              <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={filling} loading={send.isPending} loadingLabel="Sending…">Send</Button></DialogFooter>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
