import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import type { Chat } from '../types';
import { useSendTemplate, useTemplates } from './hooks';

/** The message with its blanks filled, as the person will read it; an empty blank shows its name. */
const filled = (body: string, values: string[], names: string[]) => body.replace(/\{\{(\d+)\}\}/g, (all, n: string) => values[Number(n) - 1]?.trim() || (names[Number(n) - 1] ? `{{${names[Number(n) - 1]}}}` : all));

/** After the 24 hours: choose a message Meta approved, fill its blanks, send. */
export function SendApproved({ chat }: { chat: Chat }) {
  const templates = useTemplates();
  const send = useSendTemplate(chat.id);
  const [chosen, setChosen] = useState('');
  const [values, setValues] = useState<string[]>([]);
  const key = useRef<string>(crypto.randomUUID());
  const offers = chat.permissions.find((one) => one.purpose === 'PROMOTION')?.state === 'YES';
  const usable = (templates.data ?? []).filter((one) => one.status === 'APPROVED' && (one.category === 'UTILITY' || offers));
  const template = usable.find((one) => one.id === chosen);
  const pick = (id: string) => {
    const next = usable.find((one) => one.id === id);
    setChosen(id);
    // A blank called "name" starts with theirs.
    setValues(next?.variables.map((label) => (label.toLowerCase() === 'name' ? chat.name.split(' ')[0] : '')) ?? []);
    key.current = crypto.randomUUID();
  };
  if (templates.data && usable.length === 0) {
    return <p className="text-sm text-muted-foreground">No approved message yet. <Link to="/crm/templates" className="text-primary hover:underline">Write one</Link>.</p>;
  }
  const ready = template !== undefined && values.length === template.variables.length && values.every((value) => value.trim());
  const submit = () => {
    if (!template || !ready) return;
    send.mutate({ templateId: template.id, values: values.map((value) => value.trim()), key: key.current }, {
      onSuccess: (answer) => {
        if (answer.status === 'FAILED') toast.error(answer.error ?? 'WhatsApp did not accept the message');
        else { setChosen(''); setValues([]); }
        if (answer.status === 'UNKNOWN') toast.warning('WhatsApp did not answer. Look whether it arrived before you send it again.');
        key.current = crypto.randomUUID();
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not send')),
    });
  };
  return (
    <div className="space-y-2">
      <ChoiceSelect aria-label="Approved message" value={chosen} emptyLabel="Choose an approved message" onValueChange={pick} options={usable.map((one) => ({ value: one.id, label: one.title }))} />
      {template ? (
        <>
          {template.variables.map((label, i) => (
            <Input key={label} aria-label={label} placeholder={label} maxLength={200} value={values[i] ?? ''} onChange={(event) => { setValues(values.map((value, at) => (at === i ? event.target.value : value))); key.current = crypto.randomUUID(); }} />
          ))}
          <p className="whitespace-pre-wrap rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere">{filled(template.body, values, template.variables)}</p>
          <Button type="button" size="sm" disabled={!ready} loading={send.isPending} onClick={submit}>Send this message</Button>
        </>
      ) : null}
    </div>
  );
}
