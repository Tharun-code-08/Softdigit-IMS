import { useState } from 'react';
import { DealSheet } from '@/components/crm/DealSheets';
import { Panel } from '@/components/crm/bits';
import { DealRow } from '@/components/crm/rows';
import { Retry } from '@/components/crm/Tasks';
import { Button, Muted } from '@/components/ui';
import { useCrmAccess, useDealsOf } from '@/hooks/use-crm';
import type { LeadDetail, Setup } from '@/lib/crm/types';

/** The sales that came out of this lead. */
export function LeadDeals({ lead, doc }: { lead: LeadDetail; doc: Setup['document'] | undefined }) {
  const access = useCrmAccess();
  const isOn = doc?.features.deals === true;
  const deals = useDealsOf(lead.id, isOn);
  const [adding, setAdding] = useState(false);
  if (!isOn) return null;
  const mayAdd = access.write && lead.shop !== null && lead.statusKind !== 'CLOSED';
  return (
    <Panel title="Deals" action={mayAdd ? <Button label="Add deal" variant="ghost" size="sm" fullWidth={false} onPress={() => setAdding(true)} /> : undefined}>
      {(deals.data ?? []).map((deal) => <DealRow key={deal.id} deal={deal} doc={doc} />)}
      {deals.isPending ? <Muted>Loading…</Muted> : deals.isError && !deals.data ? <Retry what="deals" onPress={() => void deals.refetch()} /> : deals.data?.length === 0 ? <Muted>No deal yet.</Muted> : null}
      {adding ? <DealSheet lead={lead} onClose={() => setAdding(false)} /> : null}
    </Panel>
  );
}
