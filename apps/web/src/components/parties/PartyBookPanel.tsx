import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type PartyAddress,
  type PartyBookKind,
  type PartyContact,
  useDeleteAddress,
  useDeleteContact,
  usePartyAddresses,
  usePartyContacts,
  useSaveAddress,
  useSaveContact,
} from '@/hooks/use-party-book';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const caption = 'block text-xs font-medium text-muted-foreground';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const oneLine = (parts: (string | null | undefined)[]) => parts.filter((p) => p && p.trim()).join(', ');

/**
 * B2.3: a customer's or supplier's address book and contacts. Its own address is the main billing
 * address (edited on the party); the others are branches, warehouses or sites, for billing,
 * shipping or both, each with its own state and GSTIN.
 */
export function PartyBookPanel({ kind, partyId }: { kind: PartyBookKind; partyId: string }) {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, kind === 'customer' ? 'shop:write' : 'supplier:write');
  return (
    <div className="space-y-5" data-testid="party-book">
      <Addresses kind={kind} partyId={partyId} canEdit={canEdit} />
      <Contacts kind={kind} partyId={partyId} canEdit={canEdit} />
    </div>
  );
}

type AddressDraft = { label: string; line1: string; city: string; state: string; postalCode: string; gstin: string; isBilling: boolean; isShipping: boolean; isDefaultShipping: boolean };
const emptyAddress = (): AddressDraft => ({ label: '', line1: '', city: '', state: '', postalCode: '', gstin: '', isBilling: false, isShipping: true, isDefaultShipping: false });
const addressDraft = (a: PartyAddress): AddressDraft => ({
  label: a.label,
  line1: a.line1,
  city: a.city ?? '',
  state: a.state ?? '',
  postalCode: a.postalCode ?? '',
  gstin: a.gstin ?? '',
  isBilling: a.isBilling,
  isShipping: a.isShipping,
  isDefaultShipping: a.isDefaultShipping,
});

function Addresses({ kind, partyId, canEdit }: { kind: PartyBookKind; partyId: string; canEdit: boolean }) {
  const { data } = usePartyAddresses(kind, partyId);
  const save = useSaveAddress(kind, partyId);
  const remove = useDeleteAddress(kind, partyId);
  const [editing, setEditing] = useState<PartyAddress | 'new' | null>(null);
  const [draft, setDraft] = useState<AddressDraft>(emptyAddress);
  const set = <K extends keyof AddressDraft>(k: K, v: AddressDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const open = (a: PartyAddress | 'new') => {
    setEditing(a);
    setDraft(a === 'new' ? emptyAddress() : addressDraft(a));
  };
  const problem = !draft.label.trim() ? 'Give it a name.' : !draft.line1.trim() ? 'Give the address.' : !draft.isBilling && !draft.isShipping ? 'Choose billing, shipping or both.' : null;
  const onSave = () => {
    const input = {
      label: draft.label.trim(),
      line1: draft.line1.trim(),
      city: draft.city.trim() || null,
      state: draft.state.trim() || null,
      postalCode: draft.postalCode.trim() || null,
      gstin: draft.gstin.trim() || null,
      isBilling: draft.isBilling,
      isShipping: draft.isShipping,
      isDefaultShipping: draft.isShipping && draft.isDefaultShipping,
    };
    save.mutate(
      { ...(editing && editing !== 'new' ? { id: editing.id } : {}), ...input },
      {
        onSuccess: () => {
          toast.success('Address saved');
          setEditing(null);
        },
        onError: fail('Could not save the address'),
      },
    );
  };
  const main = data?.main;
  return (
    <section className="space-y-2" aria-labelledby={`${kind}-addresses-heading`}>
      <div className="flex items-center justify-between">
        <h3 id={`${kind}-addresses-heading`} className="text-sm font-semibold">
          Addresses
        </h3>
        {canEdit && !editing ? (
          <Button size="sm" variant="outline" onClick={() => open('new')}>
            Add address
          </Button>
        ) : null}
      </div>
      <ul className="space-y-2 text-sm">
        <li className="rounded-lg border border-border p-2" data-testid="party-address-main">
          <div className="font-medium">
            Main <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">Billing</span>
          </div>
          <div className="text-muted-foreground">{oneLine([main?.line1, main?.city, main?.state, main?.postalCode]) || 'No address yet'}</div>
          {main?.gstin ? <div className="text-xs text-muted-foreground">GSTIN {main.gstin}</div> : null}
        </li>
        {(data?.addresses ?? []).map((a) => (
          <li key={a.id} className="rounded-lg border border-border p-2" data-testid={`party-address-${a.id}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-medium">
                  {a.label}
                  {a.isBilling ? <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">Billing</span> : null}
                  {a.isShipping ? <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">{a.isDefaultShipping ? 'Default shipping' : 'Shipping'}</span> : null}
                </div>
                <div className="text-muted-foreground">{oneLine([a.line1, a.line2, a.city, a.state, a.postalCode])}</div>
                {a.gstin ? <div className="text-xs text-muted-foreground">GSTIN {a.gstin}</div> : null}
              </div>
              {canEdit ? (
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => open(a)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete the address “${a.label}”?`)) remove.mutate({ id: a.id }, { onSuccess: () => toast.success('Address deleted'), onError: fail('Could not delete the address') });
                    }}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <div className="space-y-2 rounded-lg border border-border p-3" data-testid="party-address-form">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className={caption}>Name</span>
              <Input aria-label="Address name" maxLength={80} value={draft.label} onChange={(e) => set('label', e.target.value)} placeholder="Warehouse" />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>GSTIN (optional)</span>
              <Input aria-label="Address GSTIN" maxLength={15} value={draft.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className={caption}>Address</span>
              <Input aria-label="Address line" maxLength={200} value={draft.line1} onChange={(e) => set('line1', e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>City</span>
              <Input aria-label="Address city" maxLength={100} value={draft.city} onChange={(e) => set('city', e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>State</span>
              <Input aria-label="Address state" maxLength={100} value={draft.state} onChange={(e) => set('state', e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Postal code</span>
              <Input aria-label="Address postal code" maxLength={20} value={draft.postalCode} onChange={(e) => set('postalCode', e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isBilling} onChange={(e) => set('isBilling', e.target.checked)} />
              Billing
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isShipping} onChange={(e) => set('isShipping', e.target.checked)} />
              Shipping
            </label>
            {draft.isShipping ? (
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isDefaultShipping} onChange={(e) => set('isDefaultShipping', e.target.checked)} />
                Default for shipping
              </label>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={onSave} disabled={problem !== null || save.isPending}>
              Save address
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            {problem && (draft.label || draft.line1) ? <span className="text-xs text-muted-foreground">{problem}</span> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

type ContactDraft = { name: string; designation: string; email: string; phone: string; isPrimary: boolean };
const emptyContact = (): ContactDraft => ({ name: '', designation: '', email: '', phone: '', isPrimary: false });

function Contacts({ kind, partyId, canEdit }: { kind: PartyBookKind; partyId: string; canEdit: boolean }) {
  const { data: contacts = [] } = usePartyContacts(kind, partyId);
  const save = useSaveContact(kind, partyId);
  const remove = useDeleteContact(kind, partyId);
  const [editing, setEditing] = useState<PartyContact | 'new' | null>(null);
  const [draft, setDraft] = useState<ContactDraft>(emptyContact);
  const set = <K extends keyof ContactDraft>(k: K, v: ContactDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const open = (c: PartyContact | 'new') => {
    setEditing(c);
    setDraft(c === 'new' ? emptyContact() : { name: c.name, designation: c.designation ?? '', email: c.email ?? '', phone: c.phone ?? '', isPrimary: c.isPrimary });
  };
  const onSave = () => {
    save.mutate(
      {
        ...(editing && editing !== 'new' ? { id: editing.id } : {}),
        name: draft.name.trim(),
        designation: draft.designation.trim() || null,
        email: draft.email.trim() || null,
        phone: draft.phone.trim() || null,
        isPrimary: draft.isPrimary,
      },
      {
        onSuccess: () => {
          toast.success('Contact saved');
          setEditing(null);
        },
        onError: fail('Could not save the contact'),
      },
    );
  };
  return (
    <section className="space-y-2" aria-labelledby={`${kind}-contacts-heading`}>
      <div className="flex items-center justify-between">
        <h3 id={`${kind}-contacts-heading`} className="text-sm font-semibold">
          Contacts
        </h3>
        {canEdit && !editing ? (
          <Button size="sm" variant="outline" onClick={() => open('new')}>
            Add contact
          </Button>
        ) : null}
      </div>
      {contacts.length ? (
        <ul className="space-y-1 text-sm">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-2 rounded-lg border border-border p-2" data-testid={`party-contact-${c.id}`}>
              <div>
                <div className="font-medium">
                  {c.name}
                  {c.isPrimary ? <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">Primary</span> : null}
                </div>
                <div className="text-muted-foreground">{oneLine([c.designation, c.email, c.phone])}</div>
              </div>
              {canEdit ? (
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => open(c)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete the contact ${c.name}?`)) remove.mutate({ id: c.id }, { onSuccess: () => toast.success('Contact deleted'), onError: fail('Could not delete the contact') });
                    }}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No contacts yet.</p>
      )}
      {editing ? (
        <div className="space-y-2 rounded-lg border border-border p-3" data-testid="party-contact-form">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className={caption}>Name</span>
              <Input aria-label="Contact name" maxLength={120} value={draft.name} onChange={(e) => set('name', e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Role (optional)</span>
              <Input aria-label="Contact role" maxLength={100} value={draft.designation} onChange={(e) => set('designation', e.target.value)} placeholder="Purchase manager" />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Email</span>
              <Input aria-label="Contact email" type="email" value={draft.email} onChange={(e) => set('email', e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Phone</span>
              <Input aria-label="Contact phone" maxLength={30} value={draft.phone} onChange={(e) => set('phone', e.target.value)} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isPrimary} onChange={(e) => set('isPrimary', e.target.checked)} />
            Primary contact
          </label>
          <div className="flex gap-2">
            <Button size="sm" onClick={onSave} disabled={!draft.name.trim() || save.isPending}>
              Save contact
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
