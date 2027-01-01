import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner, QueryErrorLine } from '@/components/shared';
import { CheckList } from '@/components/shared/check-list';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips, Panel } from '../components/bits';
import { FollowUpField } from '../components/FollowUpField';
import { isGivenAway } from '../hooks';
import { useStaff } from '../tasks/hooks';
import { dayFromToday, fromMoment, plannedFor, timeText, toMoment, whenText } from '../when';
import { telLink } from '../words';
import { useAddMeeting, useChangeMeeting, useFinishMeeting, useMeetingChoices, useMeetings, type Invite, type Meeting, type MeetingOf, type MeetingPerson, type MeetingState } from './hooks';

const PAGE = { lead: 'leads', deal: 'deals', person: 'people' } as const;
const STATE: Record<MeetingState, string> = { PLANNED: '', HELD: 'Took place', NO_SHOW: 'Nobody came', CANCELLED: 'Cancelled' };
const INVITE: Record<Invite, string> = { NONE: '', WAITING: 'invitation waits to be sent', SENDING: 'invitation is being sent', SENT: 'invited by email', NOT_ALLOWED: 'not invited', FAILED: 'invitation not sent' };
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
export const lengthText = (minutes: number) => (minutes < 60 || minutes % 30 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`);
const minutesOf = (meeting: Meeting) => Math.round((new Date(meeting.endsAt).getTime() - new Date(meeting.startsAt).getTime()) / 60_000);
const failed = (fallback: string) => (error: unknown) => toast.error(getApiErrorMessage(error, fallback));
const isOver = (meeting: Meeting) => new Date(meeting.startsAt) <= new Date();

function Person({ person }: { person: MeetingPerson }) {
  const said = [INVITE[person.invite], person.inviteNote].filter(Boolean).join(': ');
  return (
    <span>
      {person.id ? <Link to={`/crm/people/${person.id}`} className="text-primary hover:underline">{person.name}</Link> : person.name}
      {person.phone ? <>, <a href={telLink(person.phone)} className="text-primary hover:underline">{person.phone}</a></> : null}
      {said ? <span className="text-muted-foreground"> ({said})</span> : null}
    </span>
  );
}

/** One meeting, with what can be done with it. */
export function MeetingRow({ meeting }: { meeting: Meeting }) {
  const access = useCrmAccess();
  const finish = useFinishMeeting();
  const { confirm, confirmDialog } = useConfirm();
  const [open, setOpen] = useState<'change' | 'finish' | null>(null);
  const planned = meeting.state === 'PLANNED';
  const staff = [...(meeting.host && meeting.host.id !== access.userId ? [`With ${meeting.host.name}`] : []), ...meeting.colleagues.filter((one) => one.id !== access.userId).map((one) => one.name)];
  const cancel = async () => {
    const told = meeting.people.some((one) => one.invitedAt);
    if (!(await confirm({ title: `Cancel "${meeting.title}"?`, description: told ? 'Whoever was invited by email gets a cancellation.' : 'Nobody outside the shop is told.', confirmLabel: 'Cancel the meeting', variant: 'destructive' }))) return;
    finish.mutate({ id: meeting.id, state: 'CANCELLED' }, { onSuccess: () => toast.success('Meeting cancelled'), onError: failed('Could not cancel it') });
  };
  return (
    <li className="space-y-1 py-2 text-sm first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-2"><span className="font-medium wrap-anywhere">{meeting.title}</span>{meeting.booked ? <Badge variant="info">Booked by the customer</Badge> : null}{planned ? null : <Badge variant={meeting.state === 'HELD' ? 'success' : 'outline'}>{STATE[meeting.state]}</Badge>}</p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
        <span>{whenText(meeting.startsAt)} to {timeText(meeting.endsAt)}</span>
        {meeting.about ? <Link to={`/crm/${PAGE[meeting.about.kind]}/${meeting.about.id}`} className="text-primary hover:underline">{meeting.about.name}</Link> : null}
        {staff.length > 0 ? <span>{staff.join(', ')}</span> : null}
        {meeting.place ? <span>{meeting.place}</span> : null}
        {meeting.link ? <a href={meeting.link} target="_blank" rel="noreferrer" className="text-primary hover:underline">Open the call</a> : null}
      </p>
      {meeting.people.length > 0 ? <p className="flex flex-wrap gap-x-3 gap-y-1">{meeting.people.map((one, i) => <Person key={one.id ?? i} person={one} />)}</p> : null}
      {meeting.note ? <p className="whitespace-pre-line text-muted-foreground wrap-anywhere">{meeting.note}</p> : null}
      {meeting.outcome ? <p className="whitespace-pre-line wrap-anywhere">{meeting.outcome}</p> : null}
      {access.write && planned ? (
        <p className="flex flex-wrap gap-2">
          {isOver(meeting) ? <Button type="button" size="sm" variant="outline" aria-label={`How did it go? ${meeting.title}`} onClick={() => setOpen('finish')}>How did it go?</Button> : null}
          <Button type="button" size="sm" variant="ghost" aria-label={`Change ${meeting.title}`} onClick={() => setOpen('change')}>Change</Button>
          <Button type="button" size="sm" variant="ghost" disabled={finish.isPending} aria-label={`Cancel ${meeting.title}`} onClick={() => void cancel()}>Cancel it</Button>
        </p>
      ) : null}
      {access.write && (meeting.state === 'HELD' || meeting.state === 'NO_SHOW') ? <Button type="button" size="sm" variant="ghost" aria-label={`Change what came of ${meeting.title}`} onClick={() => setOpen('finish')}>Change what came of it</Button> : null}
      {open === 'change' ? <MeetingDialog meeting={meeting} shopId={meeting.shop.id} onClose={() => setOpen(null)} /> : null}
      {open === 'finish' ? <FinishDialog meeting={meeting} onClose={() => setOpen(null)} /> : null}
      {confirmDialog}
    </li>
  );
}

const ENDS = [{ value: 'HELD', label: 'It took place' }, { value: 'NO_SHOW', label: 'Nobody came' }] as const;
function FinishDialog({ meeting, onClose }: { meeting: Meeting; onClose: () => void }) {
  const id = useId();
  const finish = useFinishMeeting();
  const [state, setState] = useState<'HELD' | 'NO_SHOW'>(meeting.state === 'NO_SHOW' ? 'NO_SHOW' : 'HELD');
  const [outcome, setOutcome] = useState(meeting.outcome ?? '');
  const save = (event: FormEvent) => {
    event.preventDefault();
    finish.mutate({ id: meeting.id, state, outcome: outcome.trim() }, { onSuccess: () => { toast.success('Saved'); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" onSubmit={save}>
          <DialogHeader><DialogTitle>How did it go?</DialogTitle><DialogDescription>{meeting.title}, {whenText(meeting.startsAt)}</DialogDescription></DialogHeader>
          <Chips quiet label="What happened" options={ENDS} value={state} onChange={setState} />
          <div className="space-y-1.5"><Label htmlFor={`${id}-outcome`}>What came of it?</Label><Textarea id={`${id}-outcome`} rows={4} maxLength={2000} value={outcome} onChange={(event) => setOutcome(event.target.value)} /></div>
          <FormErrorBanner message={finish.isError ? getApiErrorMessage(finish.error, 'Could not save') : ''} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={finish.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Plans a meeting, or changes one. `of` is the record it hangs on. */
export function MeetingDialog({ meeting, of, shopId, onClose }: { meeting?: Meeting; of?: MeetingOf; shopId: string | null; onClose: () => void }) {
  const id = useId();
  const access = useCrmAccess();
  const [add, change] = [useAddMeeting(), useChangeMeeting()];
  const record = of ?? (meeting?.about ? ({ lead: { leadId: meeting.about.id }, deal: { dealId: meeting.about.id }, person: { contactId: meeting.about.id } } as const)[meeting.about.kind] : null);
  const choices = useMeetingChoices(record);
  const before = meeting ? minutesOf(meeting) : 30;
  const [title, setTitle] = useState(meeting?.title ?? '');
  const [when, setWhen] = useState(() => (meeting ? fromMoment(meeting.startsAt) : plannedFor(dayFromToday(1))));
  const [minutes, setMinutes] = useState(before);
  const [place, setPlace] = useState(meeting?.place ?? '');
  const [link, setLink] = useState(meeting?.link ?? '');
  const [note, setNote] = useState(meeting?.note ?? '');
  const [shop, setShop] = useState(shopId ?? '');
  const [host, setHost] = useState(meeting ? (meeting.host?.id ?? '') : access.userId);
  const hadStaff = meeting?.colleagues.map((one) => one.id) ?? [];
  const [colleagues, setColleagues] = useState(hadStaff);
  const hadPeople = meeting?.people.flatMap((one) => one.id ?? []) ?? [];
  // Until somebody ticks: the person it is about.
  const [ticked, setPeople] = useState<string[] | null>(meeting ? hadPeople : null);
  const people = ticked ?? (choices.data ?? []).filter((one) => one.main).map((one) => one.id);
  const [invite, setInvite] = useState(false);
  const [problem, setProblem] = useState('');
  const staff = useStaff(shop || null);
  const names = [{ value: access.userId, label: 'Me' }, ...(staff.data ?? []).filter((one) => one.id !== access.userId).map((one) => ({ value: one.id, label: one.name }))];
  // Those who came along before and cannot be chosen here any more stay as they are.
  const known = [...(choices.data ?? []), ...(meeting?.people ?? []).flatMap((one) => (one.id && !choices.data?.some((other) => other.id === one.id) ? [{ id: one.id, name: one.name, email: null, main: false, refusal: null }] : []))];
  const refused = known.filter((one) => people.includes(one.id) && one.refusal);
  const saving = add.isPending || change.isPending;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((one) => b.includes(one));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const startsAt = toMoment(when);
    const wrong = !title.trim() ? 'Type what the meeting is about' : !shop ? 'Choose a shop' : !startsAt ? 'Choose a date and a time' : link.trim() && !/^https?:\/\/\S+$/.test(link.trim()) ? 'The link has to start with http:// or https://' : null;
    setProblem(wrong ?? '');
    if (wrong || !startsAt) return;
    const text = (value: string, was: string | null | undefined) => (value.trim() === (was ?? '') ? undefined : value.trim() || null);
    try {
      const saved = meeting
        ? await change.mutateAsync({
          id: meeting.id, ...(title.trim() === meeting.title ? {} : { title: title.trim() }), ...(startsAt === toMoment(fromMoment(meeting.startsAt)) ? {} : { startsAt }), ...(minutes === before ? {} : { minutes }),
          place: text(place, meeting.place), link: text(link, meeting.link), note: text(note, meeting.note), ...(host && host !== meeting.host?.id ? { hostId: host } : {}),
          ...(same(colleagues, hadStaff) ? {} : { colleagueIds: colleagues }), ...(same(people, hadPeople) ? {} : { contactIds: people }), ...(invite ? { invite } : {}),
        })
        : await add.mutateAsync({ title: title.trim(), startsAt, minutes, place: place.trim() || null, link: link.trim() || null, note: note.trim() || null, hostId: host, colleagueIds: colleagues.filter((one) => one !== host), contactIds: people, ...(invite ? { invite } : {}), ...(of ?? { shopId: shop }) });
      toast.success(isGivenAway(saved) ? 'Meeting saved. You are not part of it any more.' : meeting ? 'Meeting saved' : 'Meeting planned');
      if (!isGivenAway(saved) && saved.clash) toast.message('There is another meeting at this time.');
      onClose();
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not save the meeting'));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <form className="space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <DialogHeader>
            <DialogTitle>{meeting ? 'Change the meeting' : 'Plan a meeting'}</DialogTitle>
            <DialogDescription>{meeting ? 'Whoever was invited by email gets the change.' : 'It shows in the calendar and in My day, and reminds half an hour before.'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5"><Label htmlFor={`${id}-title`}>What is it about?</Label><Input id={`${id}-title`} maxLength={200} autoFocus autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} /></div>
          <FollowUpField label="When?" optional={false} value={when} onChange={setWhen} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor={`${id}-minutes`}>How long?</Label><ChoiceSelect id={`${id}-minutes`} value={String(minutes)} onValueChange={(next) => setMinutes(Number(next))} options={[...new Set([...LENGTHS, before])].sort((a, b) => a - b).map((one) => ({ value: String(one), label: lengthText(one) }))} /></div>
            {!meeting && !of && access.shops.length > 1 ? (
              <div className="space-y-1.5"><Label htmlFor={`${id}-shop`}>Shop</Label><ChoiceSelect id={`${id}-shop`} value={shop} onValueChange={(next) => { setShop(next); setHost(access.userId); setColleagues([]); }} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div>
            ) : null}
            <div className="space-y-1.5"><Label htmlFor={`${id}-place`}>Where? (optional)</Label><Input id={`${id}-place`} maxLength={300} value={place} onChange={(event) => setPlace(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-link`}>Link of a call (optional)</Label><Input id={`${id}-link`} type="url" maxLength={500} value={link} placeholder="https://" onChange={(event) => setLink(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-host`}>Who holds it?</Label>{staff.isError ? <QueryErrorLine error={staff.error} what="people of this shop" /> : <ChoiceSelect id={`${id}-host`} value={host} disabled={staff.isPending} onValueChange={setHost} options={names} />}</div>
          </div>
          {names.length > 1 ? <CheckList label="Colleagues" caption="Who else of the shop comes?" options={names.filter((one) => one.value !== host)} chosen={colleagues} onChange={setColleagues} /> : null}
          {record && choices.isError ? <QueryErrorLine error={choices.error} what="people of the customer" /> : null}
          {known.length > 0 ? (
            <div className="space-y-2">
              <CheckList label="People of the customer" caption="Who of the customer comes?" options={known.map((one) => ({ value: one.id, label: one.name }))} chosen={people} onChange={setPeople} />
              {people.length > 0 ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={invite} onChange={(event) => setInvite(event.target.checked)} /><span>Send them an invitation by email, which puts it into their calendar</span></label> : null}
              {invite ? refused.map((one) => <p key={one.id} className="text-sm text-muted-foreground">{one.name} gets none. {one.refusal}.</p>) : null}
            </div>
          ) : null}
          <div className="space-y-1.5"><Label htmlFor={`${id}-note`}>Note for the shop</Label><Textarea id={`${id}-note`} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></div>
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={saving}>{meeting ? 'Save' : 'Plan the meeting'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The meetings about one record: those to come, and the others when asked for. */
export function MeetingsCard({ of, shopId }: { of: MeetingOf; shopId: string | null }) {
  const access = useCrmAccess();
  const meetings = useMeetings(of);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const open = (meetings.data ?? []).filter((one) => one.state === 'PLANNED').reverse();
  const rest = (meetings.data ?? []).filter((one) => one.state !== 'PLANNED');
  return (
    <Panel title="Meetings" action={(
      <div className="flex gap-2">
        {rest.length > 0 ? <Button type="button" size="sm" variant="ghost" aria-pressed={all} onClick={() => setAll(!all)}>{all ? 'Hide earlier ones' : `Show earlier ones (${rest.length})`}</Button> : null}
        {access.write && shopId !== null ? <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>Plan a meeting</Button> : null}
      </div>
    )}>
      {meetings.isError ? <QueryErrorLine error={meetings.error} what="meetings" /> : open.length + (all ? rest.length : 0) > 0
        ? <ul className="divide-y divide-border">{[...open, ...(all ? rest : [])].map((one) => <MeetingRow key={one.id} meeting={one} />)}</ul>
        : <p className="text-sm text-muted-foreground">{meetings.isPending ? 'Loading…' : 'No meeting is planned.'}</p>}
      {adding ? <MeetingDialog of={of} shopId={shopId} onClose={() => setAdding(false)} /> : null}
    </Panel>
  );
}

/** A meeting that hangs on no record. */
export function AddMeeting() {
  const access = useCrmAccess();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}><Plus aria-hidden="true" /> Plan a meeting</Button>
      {open ? <MeetingDialog shopId={access.homeShopId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
