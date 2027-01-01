import { lazy, Suspense, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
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
import { dayText } from '../when';
import { telLink } from '../words';
import { CustomerPick } from './CustomerPick';
import { useAddComplaint, useCarePeople, useChangeComplaint, useComplaints, useFeedback, useItemDone, useItems, useReferrals, type CareCustomer, type CareItem, type Complaint, type ComplaintState } from './hooks';
import { Rules } from './Rules';
import { KIND, itemWords } from './words';

const PointsCard = lazy(() => import('../loyalty/PointsCard'));
type Part = 'points' | 'todo' | 'complaints' | 'feedback' | 'sent' | 'referrals' | 'rules';
const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
const STATE: Record<ComplaintState, [BadgeProps['variant'], string]> = { OPEN: ['destructive', 'Open'], WORKING: ['warning', 'Being worked on'], SOLVED: ['success', 'Solved'] };
const None = ({ children }: { children: string }) => <p className="text-sm text-muted-foreground">{children}</p>;
const Who = ({ customer }: { customer: CareCustomer }) => <><span className="font-semibold">{customer.name}</span>{customer.phone ? <a href={telLink(customer.phone)} className="text-primary hover:underline">{customer.phone}</a> : null}</>;

/** What a shop does after a sale. Staff see what is to be done; whoever manages the shop also what makes it. */
export default function AfterSale() {
  const { manage } = useCrmAccess();
  const points = useSetup().data?.document.features.loyalty === true;
  const [part, setPart] = useState<Part>('todo');
  const parts: { value: Part; label: string }[] = [{ value: 'todo', label: 'To do' }, { value: 'complaints', label: 'Complaints' }, { value: 'feedback', label: 'Feedback' }, { value: 'sent', label: 'History' }, ...(points ? [{ value: 'points', label: 'Points' } as const] : []), ...(manage ? [{ value: 'referrals', label: 'Referrals' } as const, { value: 'rules', label: 'Reminders' } as const] : [])];
  return (
    <div className="space-y-4">
      <Chips quiet label="Part" options={parts} value={part} onChange={setPart} />
      {part === 'todo' ? <Items view="todo" /> : part === 'sent' ? <Items view="all" /> : part === 'complaints' ? <Complaints /> : part === 'feedback' ? <FeedbackList /> : part === 'points' ? <PointsOf /> : part === 'referrals' ? <Referrers /> : <Rules />}
    </div>
  );
}

function Items({ view }: { view: 'todo' | 'all' }) {
  const items = useItems(view);
  return (
    <QueryState query={items} what="customers" rows={4} cols={2} isEmpty={(data) => data.length === 0} empty={<None>{view === 'todo' ? 'Nothing to do.' : 'Nothing yet.'}</None>}>
      {(data) => <ul className="space-y-3">{data.map((item) => <Item key={item.id} item={item} />)}</ul>}
    </QueryState>
  );
}

function Item({ item }: { item: CareItem }) {
  const { write } = useCrmAccess();
  const done = useItemDone();
  const [note, setNote] = useState('');
  return (
    <li className="rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Who customer={item.customer} /><Badge variant="secondary" className="ml-auto">{item.state === 'TASK' ? KIND[item.kind].name : itemWords(item)}</Badge></div>
      <p className="mt-1 text-muted-foreground">{item.state === 'TASK' ? '' : `${KIND[item.kind].name}: `}{item.about}{item.aboutDate ? `, ${dayText(item.aboutDate)}` : ''}</p>
      {item.note ? <p className="text-muted-foreground">{item.note}</p> : null}
      {item.state === 'TASK' && write ? (
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); done.mutate({ id: item.id, note: note.trim() }, { onError: (error) => failed(error, 'Could not save') }); }}>
          <Input className="min-w-0 flex-1" maxLength={500} aria-label={`What came of it, ${item.customer.name}`} placeholder="What came of it (optional)" value={note} onChange={(event) => setNote(event.target.value)} />
          <Button type="submit" size="sm" variant="outline" loading={done.isPending}>Done</Button>
        </form>
      ) : null}
    </li>
  );
}

function Complaints() {
  const access = useCrmAccess();
  const complaints = useComplaints();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      {access.write && !adding ? <Button type="button" size="sm" onClick={() => setAdding(true)}>Write down a complaint</Button> : null}
      {adding ? <NewComplaint onDone={() => setAdding(false)} /> : null}
      <QueryState query={complaints} what="complaints" rows={3} cols={2} isEmpty={(data) => data.length === 0} empty={<None>No complaints.</None>}>
        {(data) => <ul className="space-y-3">{data.map((one) => <OneComplaint key={`${one.id}:${one.state}`} complaint={one} />)}</ul>}
      </QueryState>
    </div>
  );
}

function NewComplaint({ onDone }: { onDone: () => void }) {
  const access = useCrmAccess();
  const add = useAddComplaint();
  const [shopId, setShopId] = useState(access.homeShopId ?? '');
  const [customer, setCustomer] = useState<CareCustomer | null>(null);
  const [text, setText] = useState('');
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (customer) add.mutate({ customerId: customer.id, text: text.trim() }, { onSuccess: () => { toast.success('Written down'); onDone(); }, onError: (error) => failed(error, 'Could not save the complaint') });
  };
  return (
    <Panel title="New complaint" className="max-w-2xl">
      <form className="space-y-3" onSubmit={send}>
        {access.shops.length > 1 && !customer ? <ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
        {customer ? <p className="flex items-center gap-2 text-sm"><Who customer={customer} /><Button type="button" size="sm" variant="ghost" onClick={() => setCustomer(null)}>Another one</Button></p> : <CustomerPick shopId={shopId} onPick={setCustomer} />}
        <Textarea aria-label="What is wrong" rows={3} maxLength={2000} value={text} placeholder="What is wrong?" onChange={(event) => setText(event.target.value)} />
        <div className="flex gap-2"><Button type="submit" size="sm" loading={add.isPending} disabled={!customer || !text.trim()}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button></div>
      </form>
    </Panel>
  );
}

function OneComplaint({ complaint }: { complaint: Complaint }) {
  const { write } = useCrmAccess();
  const change = useChangeComplaint();
  const people = useCarePeople(complaint.shopId);
  const [solving, setSolving] = useState(false);
  const [solution, setSolution] = useState(complaint.solution ?? '');
  const put = (body: Parameters<typeof change.mutate>[0]) => change.mutate(body, { onError: (error) => failed(error, 'Could not change it') });
  const [tone, words] = STATE[complaint.state];
  const { owner } = complaint;
  const options = [...(people.data ?? []), ...(owner && !people.data?.some((one) => one.id === owner.id) ? [owner] : [])].map((one) => ({ value: one.id, label: one.name }));
  return (
    <li className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Who customer={complaint.customer} /><span className="text-muted-foreground">{dayText(complaint.createdAt)}{complaint.rating ? `, gave ${complaint.rating} of 5` : ''}</span><Badge variant={tone} className="ml-auto">{words}</Badge></div>
      <p className="whitespace-pre-wrap wrap-anywhere">{complaint.text}</p>
      {complaint.state === 'SOLVED' ? <p className="text-muted-foreground">Done about it: {complaint.solution}</p> : null}
      {!write ? <p className="text-muted-foreground">{owner ? `With ${owner.name}` : 'With nobody yet'}</p> : complaint.state === 'SOLVED' ? <Button type="button" size="sm" variant="ghost" onClick={() => put({ id: complaint.id, state: 'WORKING' })}>Open it again</Button> : (
        <div className="flex flex-wrap items-center gap-2">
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
    </li>
  );
}

function FeedbackList() {
  const feedback = useFeedback();
  return (
    <QueryState query={feedback} what="answers" rows={3} cols={2} isEmpty={(data) => data.asked === 0} empty={<None>Nobody was asked yet.</None>}>
      {(data) => (
        <div className="space-y-3 text-sm">
          <p>{data.answered} of {data.asked} answered{data.average === null ? '' : `, ${data.average} of 5 on average`}. A mark of 1 or 2 becomes a complaint by itself.</p>
          <ul className="space-y-3">{data.answers.map((one) => <li key={one.id} className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center gap-2"><Who customer={one.customer} /><Badge variant={one.rating <= 2 ? 'destructive' : 'secondary'} className="ml-auto">{one.rating} of 5</Badge></div><p className="text-muted-foreground">{one.about}, {dayText(one.answeredAt)}</p>{one.words ? <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{one.words}</p> : null}</li>)}</ul>
        </div>
      )}
    </QueryState>
  );
}

/** The points of any customer of the shop, also one who never was a lead. */
function PointsOf() {
  const access = useCrmAccess();
  const [shopId, setShopId] = useState(access.homeShopId ?? '');
  const [customer, setCustomer] = useState<CareCustomer | null>(null);
  return (
    <div className="max-w-2xl space-y-4">
      {access.shops.length > 1 && !customer ? <ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
      {customer ? <p className="flex items-center gap-2 text-sm"><Who customer={customer} /><Button type="button" size="sm" variant="ghost" onClick={() => setCustomer(null)}>Another one</Button></p> : <CustomerPick shopId={shopId} onPick={setCustomer} />}
      {customer ? <Suspense fallback={null}><PointsCard customerId={customer.id} /></Suspense> : null}
    </div>
  );
}

function Referrers() {
  const referrals = useReferrals();
  return (
    <QueryState query={referrals} what="customers" rows={3} cols={2} isEmpty={(data) => data.length === 0} empty={<None>Nobody noted yet. Note it on the lead, in the card about the person.</None>}>
      {(data) => (
        <ul className="space-y-3 text-sm">
          {data.map((one) => (
            <li key={one.customer.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2"><Who customer={one.customer} /><Badge variant={one.became ? 'success' : 'secondary'} className="ml-auto">{one.became ? `${one.became} of ${one.sent} became a customer` : `Sent ${one.sent}`}</Badge></div>
              <p className="mt-1 flex flex-wrap gap-2 text-muted-foreground">
                Sent {one.leads.map((lead) => <Link key={lead.id} to={`/crm/leads/${lead.id}`} className="font-medium hover:underline">{lead.name}</Link>)}
                {one.sent > one.leads.length ? <span>and {one.sent - one.leads.length} more</span> : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </QueryState>
  );
}
