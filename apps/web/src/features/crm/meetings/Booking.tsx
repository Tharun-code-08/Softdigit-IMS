import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner, QueryErrorLine, QueryState } from '@/components/shared';
import { CheckList } from '@/components/shared/check-list';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Notice, Panel } from '../components/bits';
import { outsideAddress } from '../forms/Share';
import { useSetup } from '../hooks';
import { useStaff } from '../tasks/hooks';
import { dayText } from '../when';
import { useBookingPages, useCalendarFeed, useMakeFeed, useRemoveBookingPage, useRemoveFeed, useSaveBookingPage, type BookingPage } from './hooks';
import { lengthText } from './Meetings';

const failed = (fallback: string) => (error: unknown) => toast.error(getApiErrorMessage(error, fallback));
const copy = (value: string) => void navigator.clipboard.writeText(value).then(() => toast.success('Copied'), () => toast.error('Could not copy. Select the text and copy it.'));

/** What belongs to the calendar and is set up once: the pages where customers book, and one's own calendar elsewhere. */
export default function Booking() {
  const features = useSetup().data?.document.features;
  return (
    <div className="max-w-2xl space-y-4">
      {features?.booking ? <Pages /> : null}
      <Feed />
    </div>
  );
}

function Pages() {
  const access = useCrmAccess();
  const pages = useBookingPages();
  const remove = useRemoveBookingPage();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<BookingPage | 'new' | null>(null);
  const drop = async (page: BookingPage) => {
    if (await confirm({ title: `Delete "${page.title}"?`, description: 'Its address stops working.', confirmLabel: 'Delete', variant: 'destructive' })) remove.mutate(page.id, { onError: failed('Could not delete it') });
  };
  return (
    <Panel title="Booking pages" action={access.write ? <Button type="button" size="sm" variant="outline" onClick={() => setEditing('new')}>New booking page</Button> : undefined}>
      <p className="mb-4 -mt-2 text-sm text-muted-foreground">A customer opens the address, picks a free time and is in your calendar as a meeting with a lead. The page shows free times within your working hours and nothing else.</p>
      <QueryState query={pages} what="booking pages" rows={3} cols={1} isEmpty={(data) => data.pages.length === 0} empty={<p className="text-sm text-muted-foreground">No booking page yet.</p>}>
        {(data) => (
          <ul className="space-y-3">
            {data.pages.map((page) => (
              <li key={page.id} className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{page.title}</span><Badge variant={page.active ? 'success' : 'secondary'}>{page.active ? 'Open' : 'Closed'}</Badge>
                  <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Change ${page.title}`} onClick={() => setEditing(page)}>Change</Button>
                  {page.booked === 0 ? <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${page.title}`} onClick={() => void drop(page)}>Delete</Button> : null}
                </div>
                <p className="text-muted-foreground">{[lengthText(page.minutes), page.hosts.map((one) => one.name).join(', '), access.shops.length > 1 ? page.shop.name : '', page.booked ? `${page.booked} booked` : ''].filter(Boolean).join(' · ')}</p>
                <div className="flex gap-2"><Input aria-label={`Address of ${page.title}`} readOnly value={outsideAddress(data.base, page.path)} onFocus={(event) => event.target.select()} /><Button type="button" size="sm" variant="outline" aria-label={`Copy the address of ${page.title}`} onClick={() => copy(outsideAddress(data.base, page.path))}>Copy</Button></div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {pages.data && !pages.data.protection ? <div className="mt-3"><Notice warn title="Pages cannot be opened yet">The spam protection is not set up on this server. SoftDigit does that.</Notice></div> : null}
      {editing ? <PageDialog page={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {confirmDialog}
    </Panel>
  );
}

const choices = (values: number[], now: number, label: (value: number) => string) => [...new Set([...values, now])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: label(value) }));

function PageDialog({ page, onClose }: { page: BookingPage | null; onClose: () => void }) {
  const id = useId();
  const access = useCrmAccess();
  const save = useSaveBookingPage();
  const [form, setForm] = useState({
    title: page?.title ?? '', intro: page?.intro ?? '', minutes: page?.minutes ?? 30, gapMinutes: page?.gapMinutes ?? 0, noticeHours: page?.noticeHours ?? 4, daysAhead: page?.daysAhead ?? 14, place: page?.place ?? '', link: page?.link ?? '',
    active: page?.active ?? false, shopId: page?.shop.id ?? access.homeShopId ?? '', hostIds: page?.hosts.map((one) => one.id) ?? [access.userId],
  });
  const set = (more: Partial<typeof form>) => setForm((now) => ({ ...now, ...more }));
  const [problem, setProblem] = useState('');
  const staff = useStaff(form.shopId || null, access.manage);
  const send = (event: FormEvent) => {
    event.preventDefault();
    const wrong = !form.title.trim() ? 'Type what the customer books' : !form.shopId ? 'Choose a shop' : form.hostIds.length === 0 ? 'Choose whose time it is' : form.link.trim() && !/^https?:\/\/\S+$/.test(form.link.trim()) ? 'The link has to start with http:// or https://' : '';
    setProblem(wrong);
    if (!wrong) save.mutate({ ...(page ? { id: page.id } : {}), ...form, title: form.title.trim(), intro: form.intro.trim(), place: form.place.trim() || null, link: form.link.trim() || null }, { onSuccess: () => { toast.success('Booking page saved'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the page')) });
  };
  const select = (key: 'minutes' | 'gapMinutes' | 'noticeHours' | 'daysAhead', label: string, values: number[], words: (value: number) => string) => (
    <div className="space-y-1.5"><Label htmlFor={`${id}-${key}`}>{label}</Label><ChoiceSelect id={`${id}-${key}`} value={String(form[key])} onValueChange={(next) => set({ [key]: Number(next) })} options={choices(values, form[key], words)} /></div>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <form className="space-y-4" noValidate onSubmit={send}>
          <DialogHeader><DialogTitle>{page ? 'Change the booking page' : 'New booking page'}</DialogTitle><DialogDescription>Customers see these words, the name of the shop and, on a page of one person, the first name.</DialogDescription></DialogHeader>
          <div className="space-y-1.5"><Label htmlFor={`${id}-title`}>What does the customer book?</Label><Input id={`${id}-title`} maxLength={120} autoFocus autoComplete="off" placeholder="Visit our showroom" value={form.title} onChange={(event) => set({ title: event.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor={`${id}-intro`}>A few words (optional)</Label><Textarea id={`${id}-intro`} maxLength={600} value={form.intro} onChange={(event) => set({ intro: event.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {!page && access.shops.length > 1 ? <div className="space-y-1.5"><Label htmlFor={`${id}-shop`}>Shop</Label><ChoiceSelect id={`${id}-shop`} value={form.shopId} onValueChange={(shopId) => set({ shopId, hostIds: [access.userId] })} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div> : null}
            {select('minutes', 'How long?', [15, 20, 30, 45, 60, 90, 120], lengthText)}
            {select('gapMinutes', 'Kept free between meetings', [0, 10, 15, 30, 60], (value) => (value ? lengthText(value) : 'Nothing'))}
            {select('noticeHours', 'Not sooner than', [0, 1, 2, 4, 24, 48], (value) => (value === 0 ? 'At once' : value % 24 ? `in ${value} ${value === 1 ? 'hour' : 'hours'}` : `in ${value / 24} ${value === 24 ? 'day' : 'days'}`))}
            {select('daysAhead', 'Not later than', [7, 14, 30, 60, 90], (value) => `in ${value} days`)}
            <div className="space-y-1.5"><Label htmlFor={`${id}-place`}>Where? (optional)</Label><Input id={`${id}-place`} maxLength={300} value={form.place} onChange={(event) => set({ place: event.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-link`}>Link of a call (optional)</Label><Input id={`${id}-link`} type="url" maxLength={500} placeholder="https://" value={form.link} onChange={(event) => set({ link: event.target.value })} /></div>
          </div>
          {access.manage ? (staff.isError ? <QueryErrorLine error={staff.error} what="people of this shop" /> : <CheckList label="Whose time" caption="Whose time is it? With several, somebody who is free gets the meeting" options={(staff.data ?? []).map((one) => ({ value: one.id, label: one.name }))} chosen={form.hostIds} onChange={(hostIds) => set({ hostIds })} />) : null}
          <div className="flex items-center gap-2"><Switch id={`${id}-active`} checked={form.active} onCheckedChange={(active) => set({ active })} /><Label htmlFor={`${id}-active`}>Customers can book</Label></div>
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={save.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One's own meetings in Google Calendar, Outlook or a phone: an address that only its owner should have. */
function Feed() {
  const feed = useCalendarFeed();
  const [make, remove] = [useMakeFeed(), useRemoveFeed()];
  const { confirm, confirmDialog } = useConfirm();
  const address = make.data ? outsideAddress(make.data.base, make.data.path) : '';
  const since = feed.data?.since ?? null;
  const ask = async () => {
    if (since && !(await confirm({ title: 'Make a new address?', description: 'The old one stops working at once. Your other calendar then needs the new one.', confirmLabel: 'Make a new one', variant: 'destructive' }))) return;
    make.mutate(undefined, { onError: failed('Could not make the address') });
  };
  const stop = async () => {
    if (await confirm({ title: 'Stop it?', description: 'Your other calendar no longer hears of your meetings.', confirmLabel: 'Stop', variant: 'destructive' })) remove.mutate(undefined, { onSuccess: () => make.reset(), onError: failed('Could not stop it') });
  };
  return (
    <Panel title="Your meetings in another calendar">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Google Calendar, Outlook and phones can show your meetings. They look again every few hours, so a meeting planned just now is not there at once.</p>
        {feed.isError ? <QueryErrorLine error={feed.error} what="your calendar address" /> : null}
        {address ? (
          <>
            <div className="flex gap-2"><Input aria-label="Your calendar address" readOnly value={address} onFocus={(event) => event.target.select()} /><Button type="button" size="sm" variant="outline" aria-label="Copy your calendar address" onClick={() => copy(address)}>Copy</Button></div>
            <Notice warn title="Copy it now">It is shown only this once. Whoever has it can read your meetings, so give it to nobody.</Notice>
            <p>In Google Calendar: Other calendars, then From URL. In Outlook: Add calendar, then Subscribe from web.</p>
          </>
        ) : since ? <p>You have an address since {dayText(since)}.</p> : null}
        <p className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={feed.isPending} loading={make.isPending} onClick={() => void ask()}>{since ? 'Make a new address' : 'Make my address'}</Button>
          {since ? <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void stop()}>Stop it</Button> : null}
        </p>
      </div>
      {confirmDialog}
    </Panel>
  );
}
