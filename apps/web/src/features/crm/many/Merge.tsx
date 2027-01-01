import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Leads } from '@/components/ui/icons';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { money } from '../deals/DealList';
import { useMergeDeals, useMergeLeads, usePerson } from '../hooks';
import type { DealDetail } from '../types';

const MOVES = 'Comments, tasks, quotations and everything else people did go to this one, and empty places are filled from the other. The other one goes to the Bin. What moved does not go back with it.';

/** Folds another lead of the same person into the one that is open. */
export function MergeLead({ into, other }: { into: string; other: { id: string; need: string } }) {
  const merge = useMergeLeads();
  const { confirm, confirmDialog } = useConfirm();
  const ask = async () => {
    if (!(await confirm({ title: 'Merge into this lead?', description: MOVES, confirmLabel: 'Merge' }))) return;
    merge.mutate({ keepId: into, otherId: other.id }, { onSuccess: () => toast.success('They are one lead now'), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not merge the leads')) });
  };
  return <><Button type="button" size="sm" variant="ghost" aria-label={`Merge “${other.need || 'Lead without a need'}” into this lead`} loading={merge.isPending} onClick={() => void ask()}>Merge into this</Button>{confirmDialog}</>;
}

/** Folds another open deal of the same person into the one that is open. */
export function MergeDeal({ deal }: { deal: DealDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Merge</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Merge another deal into this one</DialogTitle><DialogDescription>{MOVES} The products of this deal stay as they are.</DialogDescription></DialogHeader>
          {open ? <Others deal={deal} onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Others({ deal, onDone }: { deal: DealDetail; onDone: () => void }) {
  const person = usePerson(deal.contact.id);
  const merge = useMergeDeals();
  const fold = (otherId: string) => merge.mutate({ keepId: deal.id, otherId }, { onSuccess: () => { toast.success('They are one deal now'); onDone(); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not merge the deals')) });
  return (
    <QueryState query={person} what="deals" rows={2} cols={2} isEmpty={() => false}>
      {({ parts }) => {
        const others = (parts.deals?.items ?? []).filter((one) => one.id !== deal.id && one.stageKind === 'OPEN');
        if (others.length === 0) return <EmptyState icon={Leads} title="No other open deal" description={`${deal.contact.name} has no other open deal.`} />;
        return (
          <ul className="divide-y divide-border text-sm">
            {others.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                <span className="font-medium">{one.title}</span><span className="text-muted-foreground">{money(one.value)}</span>
                <Button type="button" size="sm" variant="outline" className="ml-auto" aria-label={`Merge ${one.title} into this deal`} loading={merge.isPending && merge.variables?.otherId === one.id} disabled={merge.isPending} onClick={() => fold(one.id)}>Merge into this</Button>
              </li>
            ))}
          </ul>
        );
      }}
    </QueryState>
  );
}
