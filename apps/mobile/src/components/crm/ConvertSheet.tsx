import { useState } from 'react';
import { CrmSheet, CrmSheetText } from '@/components/crm/bits';
import { HrChoiceField } from '@/components/hr/HrFields';
import { showToast } from '@/components/Toast';
import { Button, Input, Muted } from '@/components/ui';
import { useCrmAction, useCustomerMatches } from '@/hooks/use-crm';
import type { CustomerMatch, LeadDetail } from '@/lib/crm/types';
import { describeError, refusalDetails } from '@/lib/errors';
import { customerKeys } from '@/lib/query-keys';

/** The customers a refusal names: the server found them with the GSTIN, or they were made a moment ago. */
function customersOf(error: unknown): CustomerMatch[] {
  const { customers } = refusalDetails(error) as { customers?: CustomerMatch[] };
  return describeError(error).code === 'CUSTOMER_EXISTS' && Array.isArray(customers) ? customers : [];
}

/** A lead becomes a customer: an existing one when the shop knows the person already, a new one otherwise. */
export function ConvertSheet({ lead, askGstin, onClose }: { lead: LeadDetail; askGstin: boolean; onClose: () => void }) {
  const matches = useCustomerMatches(lead.id);
  const action = useCrmAction();
  const [refused, setRefused] = useState<CustomerMatch[]>([]);
  const [chosen, setChosen] = useState('');
  const [name, setName] = useState(lead.organisation ?? lead.name);
  const [gstin, setGstin] = useState(lead.gstin ?? '');
  const customers = refused.length > 0 ? refused : (matches.data ?? []);
  const known = customers.length > 0;
  const ready = matches.data !== undefined;

  const save = async () => {
    const wrong = known ? (customers.some((one) => one.id === chosen) ? null : 'Choose the customer') : name.trim() ? null : 'Type the name of the customer';
    if (wrong) return action.setProblem(wrong);
    const body = known ? { customerId: chosen } : { customerName: name.trim(), ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}) };
    const done = await action.run({ path: `/crm/leads/${lead.id}/convert`, body }, {
      also: [customerKeys.all],
      onDone: () => showToast(`${lead.name} is a customer now`),
      onRefused: (error) => {
        const found = customersOf(error);
        if (found.length === 0) return;
        setRefused(found);
        action.setProblem(null);
      },
    });
    if (done) onClose();
  };
  return (
    <CrmSheet title="Make a customer" subtitle={`${lead.name} becomes a customer of ${lead.shop?.name ?? 'the shop'}. The history of the lead stays.`} busy={action.busy} problem={action.problem ?? undefined} onClose={onClose}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={action.busy} onPress={onClose} />{ready ? <Button label={known ? 'Use this customer' : 'Make a customer'} size="sm" loading={action.busy} onPress={() => void save()} /> : null}</>}>
      {matches.isPending ? <Muted>Looking whether the shop knows this person…</Muted> : null}
      {matches.isError && !ready ? (
        <>
          <CrmSheetText tone="problem">{describeError(matches.error, 'Could not look for the customer.').message}</CrmSheetText>
          <Button label="Try again" variant="secondary" size="sm" onPress={() => void matches.refetch()} />
        </>
      ) : null}
      {ready && known ? (
        <>
          <CrmSheetText>This person may be a customer already. Choose the customer, so nobody is in your list twice.</CrmSheetText>
          <HrChoiceField value={chosen} onChange={(next) => { setChosen(next); action.setProblem(null); }} choices={customers.map((one) => ({ value: one.id, title: `${one.customerName} (${one.customerCode})`, body: [one.isActive ? '' : 'Not active', one.phone, one.email, one.taxId].filter(Boolean).join(', ') }))} disabled={action.busy} />
        </>
      ) : null}
      {ready && !known ? (
        <>
          <CrmSheetText>No customer of this shop has this phone or email. A new customer is made.</CrmSheetText>
          <Input label="Customer name" value={name} onChangeText={setName} maxLength={150} />
          {askGstin && lead.organisation ? <Input label={`GSTIN of ${lead.organisation}`} value={gstin} onChangeText={setGstin} maxLength={15} autoCapitalize="characters" autoCorrect={false} placeholder="Leave empty if there is none" /> : null}
        </>
      ) : null}
    </CrmSheet>
  );
}
