import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Check, Clock, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { Chips, Facts, Panel } from '../components/bits';
import { Referral } from '../care/Referral';
import { useSetPermission, useSetup, useUpdateLead } from '../hooks';
import type { LeadChanges, LeadDetail, Permission } from '../types';
import { dayText } from '../when';
import { permissionText } from '../words';

const FIELDS = [
  { name: 'name', label: 'Name', max: 150, type: 'text' },
  { name: 'phone', label: 'Phone', max: 30, type: 'tel' },
  { name: 'email', label: 'Email', max: 254, type: 'email' },
  { name: 'organisation', label: 'Company', max: 150, type: 'text' },
  { name: 'gstin', label: 'GSTIN', max: 15, type: 'text' },
  { name: 'city', label: 'City', max: 100, type: 'text' },
] as const;
type Field = (typeof FIELDS)[number]['name'];

export function PersonCard({ lead, mayWrite, askGstin = false }: { lead: LeadDetail; mayWrite: boolean; askGstin?: boolean }) {
  const [editing, setEditing] = useState(false);
  const care = useSetup().data?.document.features.care === true;
  return (
    <Panel title="Person" action={mayWrite && !editing ? <Button type="button" size="sm" variant="ghost" aria-label="Edit the person" onClick={() => setEditing(true)}>Edit</Button> : null}>
      {editing ? <PersonForm lead={lead} askGstin={askGstin || Boolean(lead.gstin)} onClose={() => setEditing(false)} /> : (
        <Facts rows={[
          { label: 'Phone', value: lead.phone, missing: 'Not known' },
          { label: 'Email', value: lead.email, missing: 'Not known' },
          { label: 'Company', value: lead.organisation },
          ...(lead.gstin ? [{ label: 'GSTIN', value: lead.gstinWrong ? `${lead.gstin} (check it: this is not a valid GSTIN)` : lead.gstin }] : []),
          { label: 'City', value: lead.city },
          { label: 'All about them', value: <Link to={`/crm/people/${lead.contactId}`} className="text-primary hover:underline">Open {lead.name}</Link> },
        ]} />
      )}
      <Permissions lead={lead} mayWrite={mayWrite} />
      {care ? <Referral leadId={lead.id} shopId={lead.shop?.id ?? null} mayWrite={mayWrite} /> : null}
    </Panel>
  );
}

function PersonForm({ lead, askGstin, onClose }: { lead: LeadDetail; askGstin: boolean; onClose: () => void }) {
  const id = useId();
  const update = useUpdateLead(lead.id);
  const before = Object.fromEntries(FIELDS.map(({ name }) => [name, lead[name] ?? ''])) as Record<Field, string>;
  const [typed, setTyped] = useState(before);
  const [problem, setProblem] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!typed.name.trim()) {
      setProblem('Type the name');
      return;
    }
    const changes: LeadChanges = Object.fromEntries(FIELDS.flatMap(({ name }) => (typed[name].trim() === before[name].trim() ? [] : [[name, typed[name].trim() || null]])));
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    update.mutate(changes, { onSuccess: () => { toast.success('Saved'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save')) });
  };
  return (
    <form onSubmit={save} className="space-y-3" noValidate>
      {FIELDS.filter(({ name }) => name !== 'gstin' || (askGstin && typed.organisation.trim())).map(({ name, label, max, type }) => (
        <div key={name} className="space-y-1.5">
          <Label htmlFor={`${id}-${name}`}>{label}</Label>
          <Input id={`${id}-${name}`} type={type} maxLength={max} value={typed[name]} onChange={(e) => setTyped((now) => ({ ...now, [name]: e.target.value }))} />
        </div>
      ))}
      <FormErrorBanner message={problem} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
        <Button type="submit" size="sm" loading={update.isPending}>Save</Button>
      </div>
    </form>
  );
}

const keyOf = ({ channel, purpose }: Pick<Permission, 'channel' | 'purpose'>) => `${channel} ${purpose}`;
function stateText({ state, reason, at }: Permission): string {
  if (state === 'YES') return at ? `${reason === 'Agreed' ? 'agreed' : reason.toLowerCase()}, ${dayText(at)}` : reason.toLowerCase();
  if (state === 'UNKNOWN') return 'not asked';
  return at ? `${reason}, ${dayText(at)}` : reason;
}

export function PermissionList({ permissions }: { permissions: Permission[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {permissions.map((one) => (
        <li key={keyOf(one)} className="flex items-start gap-2.5">
          {one.state === 'YES' ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" /> : one.state === 'NO' ? <X className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" /> : <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span><span className="sr-only">{one.state === 'YES' ? 'Yes: ' : one.state === 'NO' ? 'No: ' : 'Not known: '}</span>{permissionText(one)}<span className="block text-xs text-muted-foreground">{stateText(one)}</span></span>
        </li>
      ))}
    </ul>
  );
}

function Permissions({ lead, mayWrite }: { lead: LeadDetail; mayWrite: boolean }) {
  const [asking, setAsking] = useState(false);
  return (
    <section aria-label="May we contact?" className="mt-5 border-t border-border pt-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">May we contact?</h3>
        {mayWrite && !asking ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)}>Record an answer</Button> : null}
      </div>
      <PermissionList permissions={lead.permissions} />
      {asking ? <PermissionForm lead={lead} onClose={() => setAsking(false)} /> : null}
    </section>
  );
}

function PermissionForm({ lead, onClose }: { lead: LeadDetail; onClose: () => void }) {
  const id = useId();
  const save = useSetPermission(lead.id);
  const [said, setSaid] = useState<'yes' | 'no' | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [proof, setProof] = useState('');
  const [problem, setProblem] = useState('');
  // An answer belongs to a number or an address, so there is nothing to record for one that is not known.
  const possible = lead.permissions.filter((one) => (one.channel === 'EMAIL' ? lead.email : lead.phone));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!said || chosen.length === 0) {
      setProblem(said ? 'Tick what they said it about' : 'Choose what they said');
      return;
    }
    const agreed = possible.filter((one) => chosen.includes(keyOf(one))).map(({ channel, purpose }) => ({ channel, purpose }));
    save.mutate({ agreed, given: said === 'yes', proof: proof.trim() || undefined }, {
      onSuccess: (now) => {
        const kept = agreed.every((one) => now.find((other) => keyOf(other) === keyOf(one))?.state === (said === 'yes' ? 'YES' : 'NO'));
        if (kept) {
          toast.success('Answer saved');
          onClose();
        } else setProblem('This could not be kept. Check that the phone is a mobile number and the email is right.');
      },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the answer')),
    });
  };

  if (possible.length === 0) return <p className="mt-3 text-sm text-muted-foreground">Add a phone number or an email first.</p>;
  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-lg border border-border p-3">
      <Chips label="What did they say?" options={[{ value: 'yes', label: 'Yes, you may' }, { value: 'no', label: 'No more, please' }]} value={said} onChange={setSaid} />
      <fieldset>
        <legend className="mb-1 text-sm font-medium">About what?</legend>
        {possible.map((one) => (
          <label key={keyOf(one)} className="flex min-h-9 items-center gap-2.5 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={chosen.includes(keyOf(one))} onChange={(e) => setChosen((now) => (e.target.checked ? [...now, keyOf(one)] : now.filter((key) => key !== keyOf(one))))} />
            {permissionText(one)}
          </label>
        ))}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={id}>How did they say it?</Label>
        <Input id={id} value={proof} maxLength={500} placeholder="Example: on the phone, 28 December" onChange={(e) => setProof(e.target.value)} />
      </div>
      {said === 'no' ? <p className="text-xs text-muted-foreground">A no counts for every shop of the company.</p> : null}
      <FormErrorBanner message={problem} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
        <Button type="submit" size="sm" loading={save.isPending}>Save answer</Button>
      </div>
    </form>
  );
}
