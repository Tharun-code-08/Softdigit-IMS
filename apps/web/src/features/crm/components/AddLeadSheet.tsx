import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { isGivenAway, useCheckPerson, useCreateLead, useSetup, useShopPeople } from '../hooks';
import type { Agreed, CheckAnswer, Named, NewLead } from '../types';
import { dayFromToday, followUpProblem, plannedFor, toMoment, type DayTime } from '../when';
import { Chips, Notice } from './bits';
import { FollowUpField } from './FollowUpField';
import { OwnFields, answersFrom, type TypedAnswers } from './OwnFields';

const CONSENT: (Agreed & { label: string })[] = [
  { channel: 'PHONE', purpose: 'ENQUIRY', label: 'Calls about this enquiry' },
  { channel: 'WHATSAPP', purpose: 'ENQUIRY', label: 'WhatsApp about this enquiry' },
  { channel: 'WHATSAPP', purpose: 'PROMOTION', label: 'Offers on WhatsApp' },
];
const NO_SHOP = 'none';
/** The import names its own source; nobody types an Excel file in. */
const NOT_BY_HAND = 'excel_import';

type Typed = {
  phone: string; name: string; need: string; organisation: string; gstin: string; email: string; city: string; productGroup: string; budget: string; neededBy: string;
  agreed: boolean[]; followUp: DayTime; answers: TypedAnswers;
};
const empty = (): Typed => ({ phone: '', name: '', need: '', organisation: '', gstin: '', email: '', city: '', productGroup: '', budget: '', neededBy: '', agreed: CONSENT.map(() => false), followUp: plannedFor(dayFromToday(1)), answers: {} });

export type KnownPerson = Pick<Typed, 'name' | 'phone' | 'email' | 'organisation' | 'city'> & { id: string; shop: Named | null };

const digits = (text: string) => text.replace(/\D/g, '');
const looksLikeEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);

/** Adding a lead by hand: the phone number first, because it says whether the person is known already. */
export function AddLeadSheet({ open, start, onClose }: { open: boolean; /** Of a person who is known already. */ start?: KnownPerson; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent className="sm:w-full sm:max-w-md">
        {open ? <AddLeadForm start={start} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function AddLeadForm({ start, onClose }: { start?: KnownPerson; onClose: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  const access = useCrmAccess();
  const setup = useSetup();
  const create = useCreateLead();
  const [typed, setTyped] = useState((): Typed => (start ? { ...empty(), name: start.name, phone: start.phone, email: start.email, organisation: start.organisation, city: start.city } : empty()));
  /** Until "Save and add another": the next one is somebody else. */
  const [known, setKnown] = useState(start ?? null);
  const [source, setSource] = useState<string | null>(null);
  const [shop, setShop] = useState((start ? start.shop?.id : access.homeShopId) ?? NO_SHOP);
  const [owner, setOwner] = useState('me');
  /** The open lead this is not about; another number may have another one. */
  const [notAbout, setNotAbout] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const set = (change: Partial<Typed>) => setTyped((now) => ({ ...now, ...change }));

  const shopId = shop === NO_SHOP ? null : shop;
  const document = setup.data?.document;
  const sources = (document?.sources ?? []).filter((one) => one.active && one.key !== NOT_BY_HAND).map((one) => ({ value: one.key, label: one.name }));
  const sourceKey = source ?? sources[0]?.value ?? null;
  const people = useShopPeople(shopId ? [shopId] : [], access.manage || access.company);

  // Checked while the number is typed, in the shop the lead goes to.
  const contact = useDebouncedValue(JSON.stringify({ phone: digits(typed.phone).length >= 10 ? typed.phone.trim() : '', email: looksLikeEmail(typed.email.trim()) ? typed.email.trim() : '' }), 400);
  const asked = JSON.parse(contact) as { phone: string; email: string };
  const mayAsk = shopId !== null || access.company;
  const check = useCheckPerson({ ...asked, shopId }, mayAsk && Boolean(asked.phone || asked.email));
  const answer = asked.phone || asked.email ? check.data : undefined;

  const send = async (another: boolean) => {
    const name = typed.name.trim();
    const planned = followUpProblem(typed.followUp);
    const budget = typed.budget.replace(/[₹,\s]/g, '');
    const wrong = !name ? 'Type the name' : !sourceKey ? 'Choose where they came from' : budget && !/^\d{1,13}(\.\d{1,2})?$/.test(budget) ? 'Type the budget as a number' : planned;
    setProblem(wrong ?? '');
    if (wrong) return;
    const text = (value: string) => value.trim() || undefined;
    const answers = answersFrom(document, typed.answers);
    const lead: NewLead = {
      ...(known ? { contactId: known.id } : {}),
      name,
      // Somebody who is known is changed on their own page.
      ...(known ? {} : { phone: text(typed.phone), email: text(typed.email), organisation: text(typed.organisation), gstin: text(typed.organisation) ? text(typed.gstin) : undefined, city: text(typed.city) }),
      need: text(typed.need), productGroup: text(typed.productGroup),
      budget: budget ? Number(budget) : undefined, neededBy: typed.neededBy || undefined, answers: Object.keys(answers).length > 0 ? answers : undefined,
      sourceKey: sourceKey!, shopId, owner: shopId ? owner : 'rule',
      agreed: CONSENT.filter((_, i) => typed.agreed[i]).map(({ channel, purpose }) => ({ channel, purpose })),
      followUpAt: toMoment(typed.followUp) ?? undefined,
    };
    try {
      const saved = await create.mutateAsync(lead);
      const away = isGivenAway(saved);
      toast.success(away ? `${name} was added and given to a colleague` : `${name} was added`);
      if (another) {
        setTyped(empty());
        setKnown(null);
        setNotAbout(null);
        // After a known person the field is not there yet, and takes the focus itself when it comes.
        window.document.getElementById(`${id}-phone`)?.focus();
        return;
      }
      onClose();
      if (!away) navigate(`/crm/leads/${saved.id}`);
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not save the lead'));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(false);
  };

  const shopName = access.shops.find((one) => one.id === shop)?.name;
  const field = (name: keyof Typed) => ({ id: `${id}-${name}`, value: typed[name] as string, onChange: (e: { target: { value: string } }) => set({ [name]: e.target.value }) });

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <SheetHeader>
        <SheetTitle>Add lead</SheetTitle>
        <SheetDescription>{shopName ? `For ${shopName}` : 'For the company list. Give it to a shop later.'}</SheetDescription>
      </SheetHeader>

      {known ? (
        <Notice title={known.name}>{[known.phone, known.email, known.organisation, known.city].filter(Boolean).join(', ') || 'No number or email yet.'}</Notice>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-phone`}>Phone number</Label>
          <Input {...field('phone')} type="tel" inputMode="tel" autoComplete="off" maxLength={30} autoFocus aria-describedby={`${id}-phone-hint`} />
          <p id={`${id}-phone-hint`} className="text-xs text-muted-foreground" aria-live="polite">{hint(asked, check.isFetching, check.isError, answer)}</p>
        </div>
      )}

      {answer ? <Known answer={answer} dismissed={notAbout !== null && notAbout === answer.leads[0]?.id} onNewEnquiry={() => { setNotAbout(answer.leads[0]?.id ?? null); if (!typed.name.trim()) set({ name: answer.leads[0]?.name ?? '' }); }} onOpen={(leadId) => { onClose(); navigate(`/crm/leads/${leadId}`); }} /> : null}

      {known ? null : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input {...field('name')} placeholder="Person or company" maxLength={150} autoComplete="off" />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-need`}>What do they need?</Label>
        <Textarea {...field('need')} placeholder="Example: 20 office chairs, delivery in two weeks" maxLength={2000} />
      </div>

      {setup.isError ? <FormErrorBanner message={getApiErrorMessage(setup.error, 'Could not load the lead sources.')} onRetry={() => void setup.refetch()} /> : <Chips label="Where did they come from?" options={sources} value={sourceKey} onChange={setSource} />}

      <fieldset className="space-y-1">
        <legend className="mb-1 text-sm font-medium">Did they agree to be contacted?</legend>
        {CONSENT.map((one, i) => (
          <label key={one.label} className="flex min-h-9 items-center gap-2.5 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={typed.agreed[i]} onChange={(e) => set({ agreed: typed.agreed.map((was, at) => (at === i ? e.target.checked : was)) })} />
            {one.label}
          </label>
        ))}
        <p className="text-xs text-muted-foreground">Tick only what they said. The date and your name are saved with it.</p>
      </fieldset>

      <FollowUpField value={typed.followUp} onChange={(followUp) => set({ followUp })} />

      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">More details</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {known ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-organisation`}>Company</Label><Input {...field('organisation')} maxLength={150} /></div>}
          {!known && document?.conversion.askGstin && typed.organisation.trim() ? <div className="space-y-1.5"><Label htmlFor={`${id}-gstin`}>GSTIN</Label><Input {...field('gstin')} maxLength={15} /></div> : null}
          {known ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-email`}>Email</Label><Input {...field('email')} type="email" maxLength={254} /></div>}
          {known ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-city`}>City</Label><Input {...field('city')} maxLength={100} /></div>}
          <div className="space-y-1.5"><Label htmlFor={`${id}-productGroup`}>Product group</Label><Input {...field('productGroup')} maxLength={100} /></div>
          {setup.data?.hiddenFields?.includes('budget') ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-budget`}>Budget</Label><Input {...field('budget')} inputMode="numeric" placeholder="₹" /></div>}
          <div className="space-y-1.5"><Label htmlFor={`${id}-neededBy`}>Needed by</Label><Input {...field('neededBy')} type="date" /></div>
          <OwnFields document={document} value={typed.answers} onChange={(answers) => set({ answers })} shopId={shopId} />
          {!known && (access.shops.length > 1 || access.company) ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-shop`}>Shop</Label>
              <ChoiceSelect id={`${id}-shop`} value={shop} onValueChange={(next) => { setShop(next); setOwner('me'); }}
                options={[...access.shops.map((one) => ({ value: one.id, label: one.name })), ...(access.company ? [{ value: NO_SHOP, label: 'No shop yet' }] : [])]} />
            </div>
          ) : null}
          {shopId ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-owner`}>Owner</Label>
              <ChoiceSelect id={`${id}-owner`} value={owner} onValueChange={setOwner}
                options={[{ value: 'me', label: 'Me' }, { value: 'rule', label: "By the shop's rule" }, ...people.people.filter((one) => one.id !== access.userId).map((one) => ({ value: one.id, label: one.name }))]} />
            </div>
          ) : null}
        </div>
      </details>

      <FormErrorBanner message={problem} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" disabled={create.isPending} onClick={() => void send(true)}>Save and add another</Button>
        <Button type="submit" loading={create.isPending}>Save lead</Button>
      </div>
    </form>
  );
}

function hint(asked: { phone: string; email: string }, checking: boolean, failed: boolean, answer: CheckAnswer | undefined): string {
  if (!asked.phone && !asked.email) return 'Checked while you type.';
  if (checking && !answer) return 'Checking…';
  if (failed) return 'Could not check this number now. You can still save.';
  if (!answer) return 'Checked while you type.';
  if (!answer.valid) return 'This is not a mobile number, so it cannot be checked. It is saved as you typed it.';
  return answer.leads.length > 0 || answer.colleague || answer.knownElsewhere ? 'Checked while you type.' : 'Checked while you type. Not known yet.';
}

/** Who the number belongs to: an open lead, a colleague's lead, or somebody another shop knows. */
function Known({ answer, dismissed, onNewEnquiry, onOpen }: { answer: CheckAnswer; dismissed: boolean; onNewEnquiry: () => void; onOpen: (leadId: string) => void }) {
  const lead = answer.leads[0];
  return (
    <>
      {lead && !dismissed ? (
        <Notice warn title={`${lead.name} already has an open lead`}>
          <p>{[lead.need, `Owner: ${lead.owner?.name ?? 'nobody yet'}`].filter(Boolean).join('. ')}.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onOpen(lead.id)}>Open that lead</Button>
            <Button type="button" size="sm" variant="outline" onClick={onNewEnquiry}>This is a new enquiry</Button>
          </div>
        </Notice>
      ) : null}
      {answer.colleague ? <Notice warn title="A colleague already works with this person">There is an open lead that you cannot see. Ask your manager, or save this as a new enquiry.</Notice> : null}
      {answer.knownElsewhere ? <Notice title="Already known in the company">Another shop has a contact with this number. You can add your lead. Their details stay with that shop.</Notice> : null}
    </>
  );
}
