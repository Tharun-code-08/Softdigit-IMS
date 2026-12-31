import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCareCustomers, type CareCustomer } from './hooks';

/** Finds a customer of a shop by a part of the name or the number. */
export function CustomerPick({ shopId, onPick }: { shopId: string; onPick: (customer: CareCustomer) => void }) {
  const [text, setText] = useState('');
  const found = useCareCustomers(useDebouncedValue(text.trim(), 300), shopId);
  return (
    <div className="space-y-2">
      <Input aria-label="Find the customer" value={text} placeholder="Find the customer by name or phone number" onChange={(event) => setText(event.target.value)} />
      {found.data?.length === 0 ? <p className="text-sm text-muted-foreground">Nobody fits.</p> : null}
      {found.data && found.data.length > 0 ? (
        <ul className="space-y-1">{found.data.map((one) => <li key={one.id}><Button type="button" size="sm" variant="ghost" onClick={() => onPick(one)}>{one.name}{one.phone ? `, ${one.phone}` : ''}</Button></li>)}</ul>
      ) : null}
    </div>
  );
}
