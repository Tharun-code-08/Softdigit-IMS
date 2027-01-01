import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import { useCreateDeal, useLeadDeals } from '../hooks';
import type { LeadDetail, Setup } from '../types';
import { money } from './DealList';
import { DealForm, NO_DEAL } from './DealForm';
import { stageName } from './StageMove';

/** The deals of this lead, and a new one: the person and the company come from the lead. */
export function LeadDeals({ lead, setup, mayWrite }: { lead: LeadDetail; setup: Setup | undefined; mayWrite: boolean }) {
  const deals = useLeadDeals(lead.id);
  const [adding, setAdding] = useState(false);
  const mayAdd = mayWrite && lead.shop !== null && lead.statusKind !== 'CLOSED';
  return (
    <Panel title="Deals" action={mayAdd ? <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add a deal</Button> : undefined}>
      <QueryState query={deals} what="deals" rows={1} cols={2} empty={<p className="text-sm text-muted-foreground">{lead.shop ? 'No deal yet.' : 'Give the lead to a shop to add a deal.'}</p>}>
        {(all) => (
          <ul className="divide-y divide-border text-sm">
            {all.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                <Link to={`/crm/deals/${one.id}`} className="font-medium text-primary hover:underline">{one.title}</Link>
                <span className="text-muted-foreground">{stageName(setup, one)}</span>
                <span className="ml-auto tabular-nums">{money(one.value)}</span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add a deal</DialogTitle>
            <DialogDescription>For {lead.organisation ?? lead.name}.</DialogDescription>
          </DialogHeader>
          {adding && lead.shop ? <NewDeal lead={lead} setup={setup} shopId={lead.shop.id} onClose={() => setAdding(false)} /> : null}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function NewDeal({ lead, setup, shopId, onClose }: { lead: LeadDetail; setup: Setup | undefined; shopId: string; onClose: () => void }) {
  const create = useCreateDeal(lead.id);
  return (
    <DealForm shopId={shopId} contactId={lead.contactId} setup={setup?.document} pipelines={setup?.document.pipelines.filter((one) => one.active)} was={NO_DEAL} start={{ ...NO_DEAL, title: lead.need.slice(0, 120) || lead.name }} saving={create.isPending} onCancel={onClose}
      onSave={(deal, failed) => create.mutate(deal, {
        onSuccess: () => { toast.success('Deal added'); onClose(); },
        onError: (error) => failed(getApiErrorMessage(error, 'Could not add the deal')),
      })} />
  );
}
