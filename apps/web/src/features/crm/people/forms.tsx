import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { useAddOrganisation, useAddPerson, useChangeOrganisation, useChangePerson, useOrganisations, useSetup } from '../hooks';
import { withFieldsOf } from '../components/MoreFields';
import { OwnFields, answersFrom, typedFrom, type TypedAnswers } from '../components/OwnFields';
import type { Answer, Named, OrganisationDetail, PersonDetail } from '../types';

type Field = { name: string; label: string; max: number; type?: string };
const PERSON: Field[] = [{ name: 'name', label: 'Name', max: 150 }, { name: 'phone', label: 'Phone', max: 30, type: 'tel' }, { name: 'email', label: 'Email', max: 254, type: 'email' }, { name: 'organisation', label: 'Company', max: 150 }, { name: 'city', label: 'City', max: 100 }];
const COMPANY: Field[] = [{ name: 'name', label: 'Name', max: 150 }, { name: 'gstin', label: 'GSTIN', max: 15 }, { name: 'city', label: 'City', max: 100 }];
/** Shown only while points and birthdays are on. */
const BIRTHDAY: Field = { name: 'birthday', label: 'Birthday, such as 25-12 or 25-12-1990', max: 10 };
type Typed = Record<string, string>;

/** As people here write it: the day first. */
const dayFirst = (birthday: string) => birthday.split('-').reverse().join('-');
/** What was typed, as the server keeps it. What is no birthday goes as it is, and the server says so. */
const birthdayOf = (typed: string) => { const found = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}))?$/.exec(typed.trim()); return found ? [found[3], found[2]!.padStart(2, '0'), found[1]!.padStart(2, '0')].filter(Boolean).join('-') : typed.trim(); };

/** Only what was changed; an emptied field is taken out. */
const changesOf = (fields: Field[], before: Typed, typed: Typed): Record<string, string | null> =>
  Object.fromEntries(fields.flatMap(({ name }) => (typed[name]!.trim() === before[name]!.trim() ? [] : [[name, typed[name]!.trim() || null]])));

function Fields({ fields, typed, onChange }: { fields: Field[]; typed: Typed; onChange: (typed: Typed) => void }) {
  const id = useId();
  return (
    <>
      {fields.map(({ name, label, max, type }, i) => (
        <div key={name} className="space-y-1.5">
          <Label htmlFor={`${id}-${name}`}>{label}</Label>
          <Input id={`${id}-${name}`} type={type ?? 'text'} maxLength={max} autoFocus={i === 0} autoComplete="off" value={typed[name]} onChange={(event) => onChange({ ...typed, [name]: event.target.value })} />
        </div>
      ))}
    </>
  );
}

/** The id of the one that is there already, when that is why it was refused. */
const knownId = (error: unknown): string | null => {
  if (!['KNOWN_PERSON', 'KNOWN_ORGANISATION'].includes(getApiErrorCode(error) ?? '')) return null;
  return (error as { response?: { data?: { error?: { details?: { id?: string } } } } }).response?.data?.error?.details?.id ?? null;
};

export function ChangePerson({ person, onClose }: { person: PersonDetail; onClose: () => void }) {
  const change = useChangePerson(person.id);
  const withBirthday = useSetup().data?.document.features.loyalty === true;
  const [before] = useState<Typed>({ name: person.name, phone: person.phone ?? '', email: person.email ?? '', organisation: person.organisation?.name ?? '', city: person.city ?? '', birthday: dayFirst(person.birthday ?? '') });
  return <ChangeForm of="person" answers={person.answers} shopId={person.shop?.id ?? null} fields={withBirthday ? [...PERSON, BIRTHDAY] : PERSON} before={before} title="Change the person" saving={change.isPending} onClose={onClose} onSave={(changes) => change.mutateAsync({ ...changes, ...(changes.birthday ? { birthday: birthdayOf(changes.birthday) } : {}) })} />;
}

export function ChangeCompany({ company, onClose }: { company: OrganisationDetail; onClose: () => void }) {
  const change = useChangeOrganisation(company.id);
  const [before] = useState<Typed>({ name: company.name, gstin: company.gstin ?? '', city: company.city ?? '' });
  const [parent, setParent] = useState<Named | null>(company.parent);
  const moved = (parent?.id ?? null) !== (company.parent?.id ?? null);
  return (
    <ChangeForm of="company" answers={company.answers} shopId={company.shop?.id ?? null} fields={COMPANY} before={before} title="Change the company" saving={change.isPending} alsoChanged={moved} onClose={onClose} onSave={(changes) => change.mutateAsync({ ...changes, ...(moved ? { parentId: parent?.id ?? null } : {}) })}>
      <ParentField company={company} parent={parent} onChange={setParent} />
    </ChangeForm>
  );
}

type Changes = Record<string, string | null> & { answers?: Record<string, Answer> };

function ChangeForm({ of, answers, shopId, fields, before, title, saving, alsoChanged, onSave, onClose, children }: { of: 'person' | 'company'; answers?: Record<string, unknown>; shopId: string | null; fields: Field[]; before: Typed; title: string; saving: boolean; alsoChanged?: boolean; onSave: (changes: Changes) => Promise<unknown>; onClose: () => void; children?: React.ReactNode }) {
  const [typed, setTyped] = useState(before);
  const own = withFieldsOf(useSetup().data?.document, of);
  const [ownBefore] = useState(() => typedFrom(own, answers ?? {}));
  const [ownTyped, setOwnTyped] = useState(ownBefore);
  const [problem, setProblem] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!typed.name!.trim()) return setProblem('Type the name');
    const said = answersFrom(own, ownTyped, ownBefore);
    const changes = { ...changesOf(fields, before, typed), ...(Object.keys(said).length > 0 ? { answers: said } : {}) } as Changes;
    if (Object.keys(changes).length === 0 && !alsoChanged) return onClose();
    try {
      await onSave(changes);
      toast.success('Saved');
      onClose();
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not save'));
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>An empty field is taken out.</DialogDescription></DialogHeader>
          <Fields fields={fields} typed={typed} onChange={setTyped} />
          <OwnFields document={own} value={ownTyped} onChange={setOwnTyped} shopId={shopId} />
          {children}
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The company this one is a part of: found by name, in the same shop. */
function ParentField({ company, parent, onChange }: { company: OrganisationDetail; parent: Named | null; onChange: (parent: Named | null) => void }) {
  const id = useId();
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const found = useOrganisations(q, 1, q.length >= 2);
  const choices = (found.data?.items ?? []).filter((one) => one.id !== company.id && one.shop?.id === company.shop?.id).slice(0, 6);
  if (parent) return <div className="space-y-1.5"><p className="text-sm font-medium">Part of</p><p className="flex items-center gap-2 text-sm">{parent.name}<Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>Take out</Button></p></div>;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Part of (optional)</Label>
      <Input id={id} value={search} placeholder="Type the name of the larger company" autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
      {q.length >= 2 && found.data ? (
        choices.length === 0 ? <p className="text-xs text-muted-foreground">No other company of this shop has this name.</p>
          : <ul className="space-y-1">{choices.map((one) => <li key={one.id}><Button type="button" size="sm" variant="outline" onClick={() => onChange({ id: one.id, name: one.name })}>{[one.name, one.city].filter(Boolean).join(', ')}</Button></li>)}</ul>
      ) : null}
    </div>
  );
}

/** Adds a person or a company by itself. Somebody known already is offered instead of added twice. */
export function AddDialog({ what, into, onClose }: { what: 'person' | 'company'; /** The company the person works for. */ into?: OrganisationDetail; onClose: () => void }) {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const person = useAddPerson();
  const company = useAddOrganisation();
  const fields = (what === 'person' ? PERSON : COMPANY).filter((one) => !into || one.name !== 'organisation');
  const [typed, setTyped] = useState<Typed>(() => ({ ...Object.fromEntries(fields.map((one) => [one.name, ''])), ...(into?.city ? { city: into.city } : {}) }));
  // Somebody of a company belongs to the shop of that company.
  const [shopId, setShopId] = useState((into ? into.shop?.id : access.homeShopId) ?? '');
  const own = withFieldsOf(useSetup().data?.document, what);
  const [ownTyped, setOwnTyped] = useState<TypedAnswers>({});
  const [problem, setProblem] = useState('');
  const [known, setKnown] = useState<string | null>(null);
  const at = what === 'person' ? '/crm/people' : '/crm/organisations';
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setKnown(null);
    if (!typed.name!.trim()) return setProblem('Type the name');
    if (!shopId) return setProblem('Choose a shop');
    const filled = Object.fromEntries(Object.entries(typed).flatMap(([name, value]) => (value.trim() ? [[name, value.trim()]] : []))) as { name: string };
    try {
      const said = answersFrom(own, ownTyped);
      const made = await (what === 'person' ? person : company).mutateAsync({ ...filled, shopId, ...(Object.keys(said).length > 0 ? { answers: said } : {}), ...(into ? { organisationId: into.id } : {}) });
      toast.success(`${filled.name} was added`);
      onClose();
      navigate(`${at}/${made.id}`);
    } catch (error) {
      setKnown(knownId(error));
      setProblem(getApiErrorMessage(error, 'Could not add it'));
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <DialogHeader>
            <DialogTitle>{into ? `Add a person of ${into.name}` : what === 'person' ? 'Add a person' : 'Add a company'}</DialogTitle>
            <DialogDescription>{what === 'person' ? 'Somebody you want to know without an enquiry. For an enquiry, add a lead: it brings the person along.' : 'You see it, and so do the managers of the shop. Others see it once one of their leads works there.'}</DialogDescription>
          </DialogHeader>
          <Fields fields={fields} typed={typed} onChange={setTyped} />
          <OwnFields document={own} value={ownTyped} onChange={setOwnTyped} shopId={shopId || null} />
          {access.shops.length > 1 && !into ? <ChoiceSelect aria-label="Shop" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
          <FormErrorBanner message={problem} />
          {known ? <Button asChild variant="outline" size="sm"><Link to={`${at}/${known}`} onClick={onClose}>Open the one you have</Link></Button> : null}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={person.isPending || company.isPending}>Add</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
