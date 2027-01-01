import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips } from '../components/bits';
import { useSetup } from '../hooks';
import { dayText } from '../when';
import { Complaints, Who } from './Complaints';
import { CustomerPick } from './CustomerPick';
import { useFeedback, useItemDone, useItems, useReferrals, type CareCustomer, type CareItem } from './hooks';
import { Rules } from './Rules';
import { KIND, itemWords } from './words';

const PointsCard = lazy(() => import('../loyalty/PointsCard'));
type Part = 'points' | 'todo' | 'complaints' | 'feedback' | 'sent' | 'referrals' | 'rules';
const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
const None = ({ children }: { children: string }) => <p className="text-sm text-muted-foreground">{children}</p>;

/** What a shop does after a sale. Staff see what is to be done; whoever manages the shop also what makes it. */
export default function AfterSale() {
  const { manage } = useCrmAccess();
  const points = useSetup().data?.document.features.loyalty === true;
  const [params] = useSearchParams();
  const desk = useSetup().data?.document.features.serviceDesk === true;
  // A notice about a ticket opens it here.
  const [part, setPart] = useState<Part>(params.get('part') === 'complaints' ? 'complaints' : 'todo');
  const parts: { value: Part; label: string }[] = [{ value: 'todo', label: 'To do' }, { value: 'complaints', label: desk ? 'Service desk' : 'Complaints' }, { value: 'feedback', label: 'Feedback' }, { value: 'sent', label: 'History' }, ...(points ? [{ value: 'points', label: 'Points' } as const] : []), ...(manage ? [{ value: 'referrals', label: 'Referrals' } as const, { value: 'rules', label: 'Reminders' } as const] : [])];
  return (
    <div className="space-y-4">
      <Chips quiet label="Part" options={parts} value={part} onChange={setPart} />
      {part === 'todo' ? <Items view="todo" /> : part === 'sent' ? <Items view="all" /> : part === 'complaints' ? <Complaints desk={desk} first={params.get('ticket')} /> : part === 'feedback' ? <FeedbackList /> : part === 'points' ? <PointsOf /> : part === 'referrals' ? <Referrers /> : <Rules />}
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
