import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Panel } from '../components/bits';
import { useSetup } from '../hooks';
import type { Chat, Priority } from '../types';
import { KindAndPriority } from './Complaints';
import { useAddComplaint, useTicketsOfChat, type TicketKind } from './hooks';

/** Tickets made from this chat or mail, and a new one. Only with the service desk on. */
export function ChatTickets({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const features = useSetup().data?.document.features;
  const on = features?.care === true && features.serviceDesk && access.customers && chat.shop !== null;
  const tickets = useTicketsOfChat(chat.id, on);
  const add = useAddComplaint();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [what, setWhat] = useState<{ kind: TicketKind; priority: Priority }>({ kind: 'QUESTION', priority: 'NORMAL' });
  if (!on) return null;
  const start = () => {
    // Their last words are mostly what it is about.
    setText([...chat.messages].reverse().find((one) => one.direction === 'IN' && one.body)?.body.slice(0, 2000) ?? '');
    setWriting(true);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({ chatId: chat.id, text: text.trim(), ...what }, { onSuccess: () => { setWriting(false); toast.success('Ticket made'); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not make the ticket')) });
  };
  return (
    <Panel title="Service tickets">
      <div className="space-y-2 text-sm">
        {tickets.data?.length ? (
          <ul className="space-y-1">{tickets.data.map((one) => <li key={one.id} className="flex items-center gap-2"><Link to={`/crm/people?view=care&part=complaints&ticket=${one.id}`} className="min-w-0 flex-1 truncate text-primary hover:underline">{one.number ? `${one.number}: ` : ''}{one.text}</Link><Badge variant={one.state === 'SOLVED' ? 'success' : one.late ? 'destructive' : 'secondary'}>{one.state === 'SOLVED' ? 'Solved' : one.late ? 'Late' : 'Open'}</Badge></li>)}</ul>
        ) : null}
        {writing ? (
          <form className="space-y-2" onSubmit={save}>
            <KindAndPriority {...what} name="new ticket" onChange={(next) => setWhat({ ...what, ...next })} />
            <Textarea aria-label="What the ticket is about" rows={3} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} />
            <div className="flex gap-2"><Button type="submit" size="sm" loading={add.isPending} disabled={!text.trim()}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => setWriting(false)}>Cancel</Button></div>
          </form>
        ) : access.write && !chat.handedOver ? <Button type="button" size="sm" variant="outline" onClick={start}>Make a ticket</Button> : null}
      </div>
    </Panel>
  );
}
