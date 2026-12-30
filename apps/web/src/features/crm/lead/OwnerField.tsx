import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryErrorLine } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { isGivenAway, useGiveLead, useGiveShop, useShopPeople } from '../hooks';
import type { LeadDetail } from '../types';

/** Who works the lead: taken by anybody while it is free, given to others by who manages the shop. */
export function OwnerField({ lead }: { lead: LeadDetail }) {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const give = useGiveLead();
  const [choosing, setChoosing] = useState(false);
  const mayGive = access.write && lead.manages && lead.shop !== null;
  const people = useShopPeople(lead.shop ? [lead.shop.id] : [], choosing);

  const giveTo = (ownerId: string | null) =>
    give.mutate({ id: lead.id, ownerId }, {
      onSuccess: (answer) => {
        setChoosing(false);
        if (isGivenAway(answer)) {
          toast.success(`${lead.name} was given away. You no longer see this lead.`);
          navigate('/crm/leads');
        } else toast.success(answer.owner ? `${answer.name}: ${answer.owner.id === access.userId ? 'you have' : `${answer.owner.name} has`} this lead now` : `${answer.name} is unassigned now`);
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not give the lead')),
    });

  const where = lead.shop ? lead.shop.name : 'no shop yet';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{lead.owner?.name ?? 'Unassigned'}, {where}</span>
        {!lead.owner && lead.shop && access.write ? <Button type="button" size="sm" variant="outline" loading={give.isPending} onClick={() => giveTo(access.userId)}>Take it</Button> : null}
        {mayGive ? <Button type="button" size="sm" variant="ghost" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>Change owner</Button> : null}
      </div>
      {choosing ? (
        people.failed ? <QueryErrorLine error={people.failed} what="people of this shop" /> : (
          <ChoiceSelect aria-label="New owner" value={lead.owner?.id ?? ''} emptyLabel="Unassigned" disabled={people.loading || give.isPending} onValueChange={(id) => giveTo(id || null)}
            options={people.people.map((one) => ({ value: one.id, label: one.name }))} />
        )
      ) : null}
    </div>
  );
}

/** A lead of the company's own list gets its shop here. It cannot be moved to another one later. */
export function GiveShop({ lead }: { lead: LeadDetail }) {
  const access = useCrmAccess();
  const give = useGiveShop(lead.id);
  const [shopId, setShopId] = useState('');
  return (
    <div className="space-y-2">
      <p className="text-sm">No shop has this lead yet. Its history then belongs to that shop, so it cannot be moved again.</p>
      <div className="flex flex-wrap gap-2">
        <ChoiceSelect aria-label="Shop for this lead" className="w-56" value={shopId} emptyLabel="Choose a shop" onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} />
        <Button type="button" disabled={!shopId} loading={give.isPending}
          onClick={() => give.mutate(shopId, { onSuccess: (saved) => toast.success(`${saved.name} belongs to ${saved.shop?.name ?? 'the shop'} now`), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not give the lead to the shop')) })}>
          Give to this shop
        </Button>
      </div>
    </div>
  );
}
