import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { CustomerPick } from './CustomerPick';
import { useReferral, useSetReferral } from './hooks';

/** Who sent this lead to the shop. */
export function Referral({ leadId, shopId, mayWrite }: { leadId: string; shopId: string | null; mayWrite: boolean }) {
  const referral = useReferral(leadId);
  const set = useSetReferral(leadId);
  const [choosing, setChoosing] = useState(false);
  if (!referral.data || !shopId) return null;
  const { customer } = referral.data;
  const save = (id: string | null) => set.mutate(id, { onSuccess: () => setChoosing(false), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save')) });
  return (
    <div className="mt-3 border-t border-border pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Sent by a customer</span><span>{customer?.name ?? 'Nobody noted'}</span>
        {mayWrite && !choosing ? <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => (customer ? save(null) : setChoosing(true))}>{customer ? 'Take it back' : 'Note who sent them'}</Button> : null}
      </div>
      {choosing ? <div className="mt-2"><CustomerPick shopId={shopId} onPick={(one) => save(one.id)} /><Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(false)}>Cancel</Button></div> : null}
    </div>
  );
}
