import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Check } from '@/components/ui/icons';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useDuplicates, useMergeOrganisations, useMergePeople, useNotSame } from '../hooks';
import type { Duplicate, DuplicateRow, DuplicatesOf } from '../types';
import { count } from '../words';

const WHY = { NUMBER: 'The same number or email', GSTIN: 'The same GSTIN', NAME: 'The same name' } as const;

/** Pairs that are probably the same person or company. A manager decides each: one stays, or they are not the same. */
export default function Duplicates({ of }: { of: DuplicatesOf }) {
  const pairs = useDuplicates(of);
  const mergePeople = useMergePeople();
  const mergeCompanies = useMergeOrganisations();
  const apart = useNotSame();
  const { confirm, confirmDialog } = useConfirm();
  const [working, setWorking] = useState<string | null>(null);
  const merge = of === 'people' ? mergePeople : mergeCompanies;
  const at = of === 'people' ? '/crm/people' : '/crm/organisations';
  const busy = merge.isPending || apart.isPending;
  const failed = (error: unknown) => toast.error(getApiErrorMessage(error, 'Could not save it'));

  const keep = async (stays: DuplicateRow, goes: DuplicateRow) => {
    const ok = await confirm({ title: `Keep ${stays.name}?`, description: `Everything of ${goes.name} goes to ${stays.name}. Details that are missing there are taken from the other. This cannot be undone.`, confirmLabel: 'Merge' });
    if (!ok) return;
    setWorking(stays.id);
    merge.mutate({ keepId: stays.id, otherId: goes.id }, { onSuccess: () => toast.success('They are one now'), onError: failed });
  };
  const side = (one: DuplicateRow, other: DuplicateRow) => (
    <div className="min-w-0 flex-1 rounded-lg border border-border p-3 text-sm">
      <Link to={`${at}/${one.id}`} className="font-medium text-primary hover:underline">{one.name}</Link>
      <p className="text-muted-foreground wrap-anywhere">{[one.phone, one.email, one.organisation, one.gstin, one.city].filter(Boolean).join(', ') || 'No details'}</p>
      <p className="mb-2 text-xs text-muted-foreground">{[one.leads === undefined ? count(one.people ?? 0, 'person', 'people') : count(one.leads, 'lead'), one.isCustomer ? 'Customer' : '', one.shop?.name].filter(Boolean).join(', ')}</p>
      <Button type="button" size="sm" variant="outline" aria-label={`Keep ${one.name}, merge ${other.name} into it`} loading={merge.isPending && working === one.id} disabled={busy} onClick={() => void keep(one, other)}>Keep this one</Button>
    </div>
  );
  const pair = ({ why, a, b }: Duplicate) => (
    <li key={`${a.id} ${b.id}`}>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">{WHY[why]}</h2><Button type="button" size="sm" variant="ghost" aria-label={`${a.name} and ${b.name} are not the same`} disabled={busy} onClick={() => apart.mutate({ of, aId: a.id, bId: b.id }, { onSuccess: () => toast.success('This pair is not shown again'), onError: failed })}>Not the same</Button></div>
        <div className="flex flex-wrap gap-3">{side(a, b)}{side(b, a)}</div>
      </Card>
    </li>
  );
  return (
    <>
      <QueryState query={pairs} what="list" rows={4} cols={2} isEmpty={(rows) => rows.length === 0} empty={<EmptyState icon={Check} title="Nobody is here twice" description="Two records show here when they have the same number or GSTIN, or the same name in one city." />}>
        {(rows) => <ul className="space-y-3">{rows.map(pair)}</ul>}
      </QueryState>
      {confirmDialog}
    </>
  );
}
