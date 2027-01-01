import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips, Panel } from '../components/bits';
import { useSetup } from '../hooks';
import type { Priority } from '../types';
import { dayText, whenText } from '../when';
import { telLink } from '../words';
import { CustomerPick } from './CustomerPick';
import { useAddComplaint, useCarePeople, useChangeComplaint, useComplaints, type CareCustomer, type Complaint, type ComplaintState, type TicketKind } from './hooks';
import { PRIORITIES, TICKET_KINDS } from './words';

const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
const STATE: Record<ComplaintState, [BadgeProps['variant'], string]> = { OPEN: ['destructive', 'Open'], WORKING: ['warning', 'Being worked on'], SOLVED: ['success', 'Solved'] };
export const Who = ({ customer }: { customer: CareCustomer }) => <><span className="font-semibold">{customer.name}</span>{customer.phone ? <a href={telLink(customer.phone)} className="text-primary hover:underline">{customer.phone}</a> : null}</>;
type Shown = 'all' | 'mine' | 'late';

/** The complaints of a shop. With the service desk on (`desk`) every ticket, with its number, kind, priority and deadline. */
export function Complaints({ desk, first }: { desk: boolean; first: string | null }) {
  const access = useCrmAccess();
  const complaints = useComplaints();
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<Shown>('all');
  const fits = (one: Complaint) => shown === 'all' || (shown === 'late' ? one.late : one.owner?.id === access.userId && one.state !== 'SOLVED');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {access.write && !adding ? <Button type="button" size="sm" onClick={() => setAdding(true)}>{desk ? 'New ticket' : 'Write down a complaint'}</Button> : null}
        {desk ? <Chips<Shown> quiet label="Which tickets" options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }, { value: 'late', label: 'Late' }]} value={shown} onChange={setShown} /> : null}
      </div>
      {adding ? <NewComplaint desk={desk} onDone={() => setAdding(false)} /> : null}
      <QueryState query={complaints} what="complaints" rows={3} cols={2} isEmpty={(data) => !data.some(fits)} empty={<p className="text-sm text-muted-foreground">{desk ? 'No tickets here.' : 'No complaints.'}</p>}>
        {(data) => {
          // The one a notice is about stands on top.
          const list = data.filter(fits).sort((a, b) => Number(b.id === first) - Number(a.id === first));
          return <ul className="space-y-3">{list.map((one) => <OneComplaint key={`${one.id}:${one.state}`} complaint={one} desk={desk} open={one.id === first} />)}</ul>;
        }}
      </QueryState>
    </div>
  );
}

/** The kind and the priority of a ticket. */
export function KindAndPriority({ kind, priority, name, onChange }: { kind: TicketKind; priority: Priority; name: string; onChange: (next: { kind?: TicketKind; priority?: Priority }) => void }) {
  return (
    <>
      <ChoiceSelect className="w-full sm:w-44" aria-label={`Kind, ${name}`} value={kind} onValueChange={(next) => onChange({ kind: next as TicketKind })} options={TICKET_KINDS} />
      <ChoiceSelect className="w-full sm:w-36" aria-label={`Priority, ${name}`} value={priority} onValueChange={(next) => onChange({ priority: next as Priority })} options={PRIORITIES} />
    </>
  );
}

function NewComplaint({ desk, onDone }: { desk: boolean; onDone: () => void }) {
  const access = useCrmAccess();
  const add = useAddComplaint();
  const [shopId, setShopId] = useState(access.homeShopId ?? '');
  const [customer, setCustomer] = useState<CareCustomer | null>(null);
  const [text, setText] = useState('');
  const [what, setWhat] = useState<{ kind: TicketKind; priority: Priority }>({ kind: 'COMPLAINT', priority: 'NORMAL' });
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (customer) add.mutate({ customerId: customer.id, text: text.trim(), ...(desk ? what : {}) }, { onSuccess: () => { toast.success('Written down'); onDone(); }, onError: (error) => failed(error, 'Could not save the complaint') });
  };
  return (
    <Panel title={desk ? 'New ticket' : 'New complaint'} className="max-w-2xl">
      <form className="space-y-3" onSubmit={send}>
        {access.shops.length > 1 && !customer ? <ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
        {customer ? <p className="flex items-center gap-2 text-sm"><Who customer={customer} /><Button type="button" size="sm" variant="ghost" onClick={() => setCustomer(null)}>Another one</Button></p> : <CustomerPick shopId={shopId} onPick={setCustomer} />}
        {desk ? <div className="flex flex-wrap gap-2"><KindAndPriority {...what} name="new ticket" onChange={(next) => setWhat({ ...what, ...next })} /></div> : null}
        <Textarea aria-label="What is wrong" rows={3} maxLength={2000} value={text} placeholder="What is wrong?" onChange={(event) => setText(event.target.value)} />
        <div className="flex gap-2"><Button type="submit" size="sm" loading={add.isPending} disabled={!customer || !text.trim()}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button></div>
      </form>
    </Panel>
  );
}

/** Its number, its deadline and the chat it came from. */
function Desk({ ticket }: { ticket: Complaint }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
      {ticket.number ? <span>Ticket {ticket.number}</span> : null}
      {ticket.dueAt && ticket.state !== 'SOLVED' ? <span className={ticket.late ? 'font-medium text-destructive' : undefined}>{ticket.late ? 'Late since' : 'Solve it by'} {whenText(ticket.dueAt)}</span> : null}
      {ticket.chatId ? <Link to={`/crm/inbox/${ticket.chatId}`} className="text-primary hover:underline">Open the chat</Link> : null}
    </p>
  );
}

function OneComplaint({ complaint, desk, open }: { complaint: Complaint; desk: boolean; open: boolean }) {
  const { write } = useCrmAccess();
  const change = useChangeComplaint();
  const people = useCarePeople(complaint.shopId);
  const withComments = useSetup().data?.document.features.comments === true;
  const [solving, setSolving] = useState(false);
  const [talking, setTalking] = useState(open);
  const [solution, setSolution] = useState(complaint.solution ?? '');
  const put = (body: Parameters<typeof change.mutate>[0]) => change.mutate(body, { onError: (error) => failed(error, 'Could not change it') });
  const [tone, words] = STATE[complaint.state];
  const { owner } = complaint;
  const options = [...(people.data ?? []), ...(owner && !people.data?.some((one) => one.id === owner.id) ? [owner] : [])].map((one) => ({ value: one.id, label: one.name }));
  return (
    <li className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Who customer={complaint.customer} /><span className="text-muted-foreground">{dayText(complaint.createdAt)}{complaint.rating ? `, gave ${complaint.rating} of 5` : ''}</span><Badge variant={tone} className="ml-auto">{words}</Badge></div>
      {desk ? <Desk ticket={complaint} /> : null}
      <p className="whitespace-pre-wrap wrap-anywhere">{complaint.text}</p>
      {complaint.state === 'SOLVED' ? <p className="text-muted-foreground">Done about it: {complaint.solution}</p> : null}
      {desk && complaint.customerNote ? <p className="text-muted-foreground">The customer says: {complaint.customerNote}</p> : null}
      {!write ? <p className="text-muted-foreground">{owner ? `With ${owner.name}` : 'With nobody yet'}</p> : complaint.state === 'SOLVED' ? <Button type="button" size="sm" variant="ghost" onClick={() => put({ id: complaint.id, state: 'WORKING' })}>Open it again</Button> : (
        <div className="flex flex-wrap items-center gap-2">
          {desk ? <KindAndPriority kind={complaint.kind} priority={complaint.priority} name={complaint.customer.name} onChange={(next) => put({ id: complaint.id, ...next })} /> : null}
          <span className="text-muted-foreground">Who looks after it</span>
          <ChoiceSelect className="w-full sm:w-56" aria-label={`Who looks after it, ${complaint.customer.name}`} value={owner?.id ?? ''} emptyLabel="Nobody yet" onValueChange={(id) => put({ id: complaint.id, ownerId: id || null, ...(id && complaint.state === 'OPEN' ? { state: 'WORKING' } : {}) })} options={options} />
          {!solving ? <Button type="button" size="sm" variant="outline" onClick={() => setSolving(true)}>It is solved</Button> : null}
        </div>
      )}
      {solving ? (
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); put({ id: complaint.id, state: 'SOLVED', solution: solution.trim() }); }}>
          <Input className="min-w-0 flex-1" maxLength={2000} aria-label="What was done about it" placeholder="What was done about it?" value={solution} onChange={(event) => setSolution(event.target.value)} />
          <Button type="submit" size="sm" loading={change.isPending} disabled={!solution.trim()}>Save</Button>
        </form>
      ) : null}
      {desk && withComments ? talking ? <div className="border-t border-border pt-3"><CommentsPanel kind="crm/complaints" recordId={complaint.id} /></div> : <Button type="button" size="sm" variant="ghost" onClick={() => setTalking(true)}>Comments and files</Button> : null}
    </li>
  );
}
