import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryErrorLine } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import { usePeople, useSetDealPerson } from '../hooks';
import type { DealDetail, DealRole } from '../types';

export const DEAL_ROLE: Record<DealRole, string> = { DECIDES: 'Decides', PAYS: 'Pays', USES: 'Uses it', OTHER: 'Has a say' };
const ROLES = Object.entries(DEAL_ROLE).map(([value, label]) => ({ value, label }));

/** Who of the customer has a say in the deal. The main contact always stands first. */
export function DealPeople({ deal, mayWrite }: { deal: DealDetail; mayWrite: boolean }) {
  const set = useSetDealPerson(deal.id);
  const [adding, setAdding] = useState(false);
  const main = deal.people.find((one) => one.main) ?? { id: deal.contact.id, name: deal.contact.name, phone: deal.contact.phone, role: null, main: true };
  const people = [main, ...deal.people.filter((one) => !one.main)];
  const change = (contactId: string, role: DealRole | null) => set.mutate({ contactId, role }, { onSuccess: () => setAdding(false), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save')) });
  return (
    <Panel title="People in this deal" action={mayWrite ? <Button type="button" size="sm" variant="outline" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add person</Button> : undefined}>
      <ul className="divide-y divide-border text-sm">
        {people.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
            <Link to={`/crm/people/${one.id}`} className="font-medium text-primary hover:underline">{one.name}</Link>
            {one.main ? <span className="text-muted-foreground">Main contact</span> : null}
            <span className="ml-auto flex items-center gap-2">
              {mayWrite ? <ChoiceSelect aria-label={`What ${one.name} does`} className="w-40" value={one.role ?? ''} emptyLabel={one.main ? 'No role' : undefined} disabled={set.isPending} onValueChange={(role) => change(one.id, (role || null) as DealRole | null)} options={ROLES} /> : one.role ? DEAL_ROLE[one.role] : null}
              {mayWrite && !one.main ? <Button type="button" size="sm" variant="ghost" aria-label={`Take ${one.name} off the deal`} disabled={set.isPending} onClick={() => change(one.id, null)}>Remove</Button> : null}
            </span>
          </li>
        ))}
      </ul>
      {adding ? <FindPerson deal={deal} taken={people.map((one) => one.id)} busy={set.isPending} onChoose={(id) => change(id, 'OTHER')} /> : null}
    </Panel>
  );
}

/** Somebody the shop knows already. A new person is added from the People page first. */
function FindPerson({ deal, taken, busy, onChoose }: { deal: DealDetail; taken: string[]; busy: boolean; onChoose: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 300);
  const found = usePeople(q, 1, q.length >= 2);
  const people = q.length >= 2 ? (found.data?.items ?? []).filter((one) => one.shop?.id === deal.shop.id && !taken.includes(one.id)).slice(0, 6) : [];
  return (
    <div className="mt-3 space-y-2">
      <Input aria-label="Find a person" placeholder="Name, phone or company" autoFocus autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} />
      {found.isError ? <QueryErrorLine error={found.error} what="people" /> : null}
      {people.length > 0 ? <div className="flex flex-wrap gap-2">{people.map((one) => <Button key={one.id} type="button" size="sm" variant="outline" disabled={busy} onClick={() => onChoose(one.id)}>{[one.name, one.organisation].filter(Boolean).join(', ')}</Button>)}</div>
        : q.length >= 2 && !found.isFetching ? <p className="text-sm text-muted-foreground">Nobody of this shop was found. <Link to="/crm/people" className="text-primary hover:underline">Add them under People</Link> first.</p> : null}
    </div>
  );
}
