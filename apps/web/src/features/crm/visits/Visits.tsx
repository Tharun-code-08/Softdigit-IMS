import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, FormErrorBanner, QueryErrorLine, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArrowDown, ArrowUp, Calendar, Plus } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/hooks/use-confirm';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips, Notice, Panel } from '../components/bits';
import { FollowUpField } from '../components/FollowUpField';
import { usePeople, useSetup, useStaff } from '../hooks';
import type { Named } from '../types';
import { NOT_PLANNED, dayFromToday, plainDayText, timeText, toMoment } from '../when';
import { telLink } from '../words';
import { placeNow, useAddVisit, useChangeVisit, useCheckIn, useCheckOut, useOrderVisits, useRemoveVisit, useVisits, type Place, type Visit, type VisitAt } from './hooks';

const failed = (fallback: string) => (error: unknown) => toast.error(getApiErrorMessage(error, fallback));
const PAGE = { lead: 'leads', person: 'people' } as const;
const WHOSE = [{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'All I see' }] as const;

/** The plan of one day: whom to visit, in which order, and what came of it. */
export default function Visits() {
  const access = useCrmAccess();
  const days = useSetup().data?.document.visits?.keepPlaceDays;
  const [day, setDay] = useState(dayFromToday(0));
  const [of, setOf] = useState<'mine' | 'all'>('mine');
  const [adding, setAdding] = useState(false);
  const visits = useVisits({ of, from: day, to: day });
  const people = [...new Map((visits.data ?? []).map((one) => [one.who.id, one.who])).values()];
  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Chips quiet label="Whose visits" options={WHOSE} value={of} onChange={setOf} />
        <Input type="date" aria-label="Day" className="w-44" value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} />
        {access.write ? <Button type="button" className="ml-auto" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add visit</Button> : null}
      </div>
      <QueryState query={visits} what="visits" rows={4} cols={1} isEmpty={(data) => data.length === 0} empty={<EmptyState icon={Calendar} title="No visits on this day" description="Plan whom to visit, in the order you go." />}>
        {(data) => <>{people.map((person) => <Day key={person.id} person={of === 'all' ? person : null} visits={data.filter((one) => one.who.id === person.id)} />)}</>}
      </QueryState>
      <p className="text-sm text-muted-foreground">Your place is asked for only when you press Check in or Check out. You and the managers of your shop see it{days ? `, and after ${days} days it is removed` : ''}.</p>
      {adding ? <AddVisit day={day} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function Day({ person, visits }: { person: Named | null; visits: Visit[] }) {
  const order = useOrderVisits();
  const move = (at: number, by: -1 | 1) => {
    const ids = visits.map((one) => one.id);
    [ids[at], ids[at + by]] = [ids[at + by]!, ids[at]!];
    order.mutate(ids, { onError: failed('Could not change the order') });
  };
  return (
    <section aria-label={person?.name ?? 'Visits'} className="space-y-2">
      {person ? <h2 className="text-sm font-semibold text-muted-foreground">{person.name}</h2> : null}
      <ol className="space-y-3">
        {visits.map((visit, i) => <VisitItem key={visit.id} visit={visit} up={visit.mayPlan && i > 0 ? () => move(i, -1) : undefined} down={visit.mayPlan && i < visits.length - 1 ? () => move(i, 1) : undefined} busy={order.isPending} />)}
      </ol>
    </section>
  );
}

const mapLink = ({ latitude, longitude }: Place) => `https://www.google.com/maps?q=${latitude},${longitude}`;
function Where({ label, place }: { label: string; place: Place | null }) {
  return place ? <a href={mapLink(place)} target="_blank" rel="noreferrer" className="text-primary hover:underline">{label}, exact to {place.accuracy} m</a> : null;
}

function VisitItem({ visit, up, down, busy }: { visit: Visit; up?: () => void; down?: () => void; busy: boolean }) {
  const access = useCrmAccess();
  const checkIn = useCheckIn();
  const remove = useRemoveVisit();
  const { confirm, confirmDialog } = useConfirm();
  const [open, setOpen] = useState<'out' | 'change' | null>(null);
  const [finding, setFinding] = useState(false);
  const { about } = visit;
  const name = about?.name ?? 'Somebody else\'s lead';
  const state = visit.checkedOutAt ? 'done' : visit.checkedInAt ? 'there' : 'planned';
  const arrive = async () => {
    setFinding(true);
    const place = await placeNow();
    setFinding(false);
    checkIn.mutate({ id: visit.id, place }, { onSuccess: () => toast.success(place ? 'Checked in' : 'Checked in, without a place'), onError: failed('Could not check in') });
  };
  const drop = async () => {
    if (await confirm({ title: `Delete the visit at ${name}?`, confirmLabel: 'Delete', variant: 'destructive' })) remove.mutate(visit.id, { onError: failed('Could not delete it') });
  };
  return (
    <li className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {about?.id && about.kind !== 'customer' ? <Link to={`/crm/${PAGE[about.kind]}/${about.id}`} className="font-semibold hover:underline">{name}</Link> : <span className="font-semibold">{name}</span>}
        {state === 'planned' ? null : <Badge variant={state === 'done' ? 'success' : 'info'}>{state === 'done' ? 'Done' : 'There now'}</Badge>}
        {access.write && (up || down) ? (
          <span className="ml-auto flex">
            <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name} up`} disabled={!up || busy} onClick={up}><ArrowUp aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name} down`} disabled={!down || busy} onClick={down}><ArrowDown aria-hidden="true" /></Button>
          </span>
        ) : null}
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        {visit.purpose ? <span>{visit.purpose}</span> : null}
        {about?.address ? <span>{about.address}</span> : null}
        {about?.phone ? <a href={telLink(about.phone)} className="text-primary hover:underline">{about.phone}</a> : null}
        {visit.checkedInAt ? <span>{timeText(visit.checkedInAt)}{visit.checkedOutAt ? ` to ${timeText(visit.checkedOutAt)}` : ''}</span> : null}
        {visit.places ? <><Where label="Came at" place={visit.places.in} /><Where label="Left at" place={visit.places.out} /></> : null}
      </p>
      {visit.outcome ? <p className="whitespace-pre-line wrap-anywhere">{visit.outcome}</p> : null}
      {access.write && state !== 'done' ? (
        <p className="flex flex-wrap gap-2">
          {visit.mine && state === 'planned' ? <Button type="button" size="sm" aria-label={`Check in: ${name}`} loading={finding || checkIn.isPending} onClick={() => void arrive()}>Check in</Button> : null}
          {visit.mine && state === 'there' ? <Button type="button" size="sm" aria-label={`Check out: ${name}`} onClick={() => setOpen('out')}>Check out</Button> : null}
          {visit.mayPlan ? <Button type="button" size="sm" variant="ghost" aria-label={`Change the visit at ${name}`} onClick={() => setOpen('change')}>Change</Button> : null}
          {visit.mayPlan && state === 'planned' ? <Button type="button" size="sm" variant="ghost" aria-label={`Delete the visit at ${name}`} onClick={() => void drop()}>Delete</Button> : null}
        </p>
      ) : null}
      {open === 'out' ? <CheckOutDialog visit={visit} name={name} onClose={() => setOpen(null)} /> : null}
      {open === 'change' ? <ChangeVisit visit={visit} name={name} onClose={() => setOpen(null)} /> : null}
      {confirmDialog}
    </li>
  );
}

function CheckOutDialog({ visit, name, onClose }: { visit: Visit; name: string; onClose: () => void }) {
  const id = useId();
  const checkOut = useCheckOut();
  const [met, setMet] = useState(true);
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState('');
  const [when, setWhen] = useState(NOT_PLANNED);
  const [finding, setFinding] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const dueAt = toMoment(when);
    const wrong = next.trim() && !dueAt ? 'Choose by when it is to be done' : !next.trim() && dueAt ? 'Type what is to be done next' : '';
    setProblem(wrong);
    if (wrong) return;
    setFinding(true);
    const place = await placeNow();
    setFinding(false);
    checkOut.mutate({ id: visit.id, place, met, ...(outcome.trim() ? { outcome: outcome.trim() } : {}), ...(next.trim() && dueAt ? { task: { title: next.trim(), dueAt } } : {}) }, { onSuccess: () => { toast.success('Checked out'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not check out')) });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <DialogHeader><DialogTitle>Check out</DialogTitle><DialogDescription>What came of the visit at {name}?</DialogDescription></DialogHeader>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={met} onChange={(event) => setMet(event.target.checked)} /> I spoke with them</label>
          <div className="space-y-1.5"><Label htmlFor={`${id}-outcome`}>What came of it?</Label><Textarea id={`${id}-outcome`} rows={3} maxLength={2000} value={outcome} onChange={(event) => setOutcome(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor={`${id}-next`}>What is to be done next? (optional)</Label><Input id={`${id}-next`} maxLength={200} placeholder="Send the price" value={next} onChange={(event) => setNext(event.target.value)} /></div>
          {next.trim() ? <FollowUpField label="By when?" value={when} onChange={setWhen} /> : null}
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={finding || checkOut.isPending}>Check out</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ChangeVisit({ visit, name, onClose }: { visit: Visit; name: string; onClose: () => void }) {
  const id = useId();
  const change = useChangeVisit();
  const [day, setDay] = useState(visit.onDay);
  const [purpose, setPurpose] = useState(visit.purpose);
  const save = (event: FormEvent) => {
    event.preventDefault();
    change.mutate({ id: visit.id, ...(day && day !== visit.onDay ? { onDay: day } : {}), ...(purpose.trim() === visit.purpose ? {} : { purpose: purpose.trim() }) }, { onSuccess: () => { toast.success('Visit saved'); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" onSubmit={save}>
          <DialogHeader><DialogTitle>Change the visit</DialogTitle><DialogDescription>{name}, {plainDayText(visit.onDay)}</DialogDescription></DialogHeader>
          {visit.checkedInAt ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-day`}>Day</Label><Input id={`${id}-day`} type="date" value={day} onChange={(event) => setDay(event.target.value)} /></div>}
          <div className="space-y-1.5"><Label htmlFor={`${id}-purpose`}>What for?</Label><Input id={`${id}-purpose`} maxLength={300} value={purpose} onChange={(event) => setPurpose(event.target.value)} /></div>
          <FormErrorBanner message={change.isError ? getApiErrorMessage(change.error, 'Could not save the visit') : ''} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={change.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Plans a visit. `at` is the record it is at; without one, a person is looked for. */
export function AddVisit({ day, at, onClose }: { day: string; at?: { target: VisitAt; name: string; shopId: string | null }; onClose: () => void }) {
  const id = useId();
  const access = useCrmAccess();
  const add = useAddVisit();
  const [chosen, setChosen] = useState(at ?? null);
  const [onDay, setOnDay] = useState(day);
  const [purpose, setPurpose] = useState('');
  const [who, setWho] = useState(access.userId);
  const [problem, setProblem] = useState('');
  const staff = useStaff(chosen?.shopId ?? null, access.manage);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const wrong = !chosen ? 'Choose whom to visit' : !onDay ? 'Choose a day' : '';
    setProblem(wrong);
    if (!chosen || wrong) return;
    add.mutate({ onDay, purpose: purpose.trim(), ...(who === access.userId ? {} : { userId: who }), ...chosen.target }, { onSuccess: () => { toast.success('Visit planned'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not plan the visit')) });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={save}>
          <DialogHeader><DialogTitle>Plan a visit</DialogTitle><DialogDescription>It goes to the end of that day. You can change the order there.</DialogDescription></DialogHeader>
          {chosen ? <p className="flex items-center gap-2 text-sm"><span className="font-semibold">{chosen.name}</span>{at ? null : <Button type="button" size="sm" variant="ghost" onClick={() => setChosen(null)}>Somebody else</Button>}</p> : <PersonPick onPick={setChosen} />}
          <div className="space-y-1.5"><Label htmlFor={`${id}-day`}>Day</Label><Input id={`${id}-day`} type="date" value={onDay} onChange={(event) => setOnDay(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor={`${id}-purpose`}>What for? (optional)</Label><Input id={`${id}-purpose`} maxLength={300} value={purpose} onChange={(event) => setPurpose(event.target.value)} /></div>
          {access.manage && chosen ? (staff.isError ? <QueryErrorLine error={staff.error} what="people of this shop" /> : (
            <div className="space-y-1.5"><Label htmlFor={`${id}-who`}>Who goes?</Label><ChoiceSelect id={`${id}-who`} value={who} onValueChange={setWho} options={[{ value: access.userId, label: 'Me' }, ...(staff.data ?? []).filter((one) => one.id !== access.userId).map((one) => ({ value: one.id, label: one.name }))]} /></div>
          )) : null}
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={add.isPending}>Plan the visit</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Somebody of the CRM by name, number or company. */
function PersonPick({ onPick }: { onPick: (one: { target: VisitAt; name: string; shopId: string | null }) => void }) {
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 300);
  const found = usePeople(q, 1);
  const rows = q.length >= 2 ? (found.data?.items ?? []).slice(0, 8) : [];
  return (
    <div className="space-y-2">
      <Input aria-label="Whom to visit" autoFocus value={text} placeholder="Find by name, phone number or company" onChange={(event) => setText(event.target.value)} />
      {q.length >= 2 && found.data && rows.length === 0 ? <p className="text-sm text-muted-foreground">Nobody fits. Add the person under People first.</p> : null}
      {rows.length > 0 ? <ul className="space-y-1">{rows.map((one) => <li key={one.id}><Button type="button" size="sm" variant="ghost" onClick={() => onPick({ target: { contactId: one.id }, name: one.name, shopId: one.shop?.id ?? null })}>{[one.name, one.organisation, one.phone].filter(Boolean).join(', ')}</Button></li>)}</ul> : null}
    </div>
  );
}

/** The visits at one person, and a way to plan the next. */
export function VisitsCard({ contactId, name, shopId }: { contactId: string; name: string; shopId: string | null }) {
  const access = useCrmAccess();
  const visits = useVisits({ contactId });
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="Visits" action={access.write && shopId !== null ? <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>Plan a visit</Button> : undefined}>
      {visits.isError ? <QueryErrorLine error={visits.error} what="visits" /> : visits.data?.length ? (
        <ul className="divide-y divide-border text-sm">
          {visits.data.map((one) => (
            <li key={one.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
              <p className="flex flex-wrap gap-x-3"><span className="font-medium">{plainDayText(one.onDay)}</span><span className="text-muted-foreground">{[one.who.name, one.purpose, one.checkedInAt ? '' : 'planned'].filter(Boolean).join(', ')}</span></p>
              {one.outcome ? <p className="whitespace-pre-line wrap-anywhere">{one.outcome}</p> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{visits.isPending ? 'Loading…' : 'No visit yet.'}</p>}
      {shopId === null ? <Notice>Give this person to a shop first.</Notice> : null}
      {adding ? <AddVisit day={dayFromToday(0)} at={{ target: { contactId }, name, shopId }} onClose={() => setAdding(false)} /> : null}
    </Panel>
  );
}
