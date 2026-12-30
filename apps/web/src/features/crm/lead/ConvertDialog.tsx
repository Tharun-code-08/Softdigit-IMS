import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { useConvertLead, useCustomerMatches } from '../hooks';
import type { CustomerMatch, LeadDetail } from '../types';

type Props = { lead: LeadDetail; askGstin: boolean; open: boolean; onClose: () => void; onConverted: () => void };

/** A lead becomes a customer: an existing one when the shop knows the person already, a new one otherwise. */
export function ConvertDialog(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={(next) => { if (!next) props.onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Convert to customer</DialogTitle>
          <DialogDescription>{props.lead.name} becomes a customer of {props.lead.shop?.name ?? 'the shop'}. The history of the lead stays.</DialogDescription>
        </DialogHeader>
        {props.open ? <Convert {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The customers a refusal names: the server found them with the GSTIN, or they were made a moment ago. */
export function customersOf(error: unknown): CustomerMatch[] {
  if (getApiErrorCode(error) !== 'CUSTOMER_EXISTS') return [];
  const details = (error as { response?: { data?: { error?: { details?: { customers?: CustomerMatch[] } } } } }).response?.data?.error?.details;
  return details?.customers ?? [];
}

function Convert({ lead, askGstin, onClose, onConverted }: Props) {
  const matches = useCustomerMatches(lead.id, true);
  return (
    <QueryState query={matches} what="customers" rows={2} cols={2} isEmpty={() => false}>
      {(found) => <ConvertForm lead={lead} askGstin={askGstin} found={found} onClose={onClose} onConverted={onConverted} />}
    </QueryState>
  );
}

function ConvertForm({ lead, askGstin, found, onClose, onConverted }: Omit<Props, 'open'> & { found: CustomerMatch[] }) {
  const id = useId();
  const convert = useConvertLead(lead.id);
  const [name, setName] = useState(lead.organisation ?? lead.name);
  const [gstin, setGstin] = useState(lead.gstin ?? '');
  const [refused, setRefused] = useState<CustomerMatch[]>([]);
  const [chosen, setChosen] = useState('');
  const customers = refused.length > 0 ? refused : found;
  const known = customers.length > 0;

  const save = (event: FormEvent) => {
    event.preventDefault();
    convert.mutate(known ? { customerId: chosen } : { customerName: name.trim(), ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}) }, {
      onSuccess: () => {
        toast.success(`${lead.name} is a customer now`);
        onConverted();
      },
      onError: (error) => setRefused(customersOf(error)),
    });
  };
  const failed = convert.isError && customersOf(convert.error).length === 0;

  return (
    <form onSubmit={save} className="space-y-4">
      {known ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm">This person may be a customer already. Choose the customer, so nobody is in your list twice.</legend>
          {customers.map((one) => (
            <label key={one.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-checked:border-primary has-checked:bg-accent">
              <input type="radio" name={id} className="mt-1" checked={chosen === one.id} onChange={() => setChosen(one.id)} />
              <span className="min-w-0"><span className="font-medium">{one.customerName}</span> <span className="text-muted-foreground">{one.customerCode}{one.isActive ? '' : ', not active'}</span><span className="block text-xs text-muted-foreground wrap-anywhere">{[one.phone, one.email, one.taxId].filter(Boolean).join(', ')}</span></span>
            </label>
          ))}
        </fieldset>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">No customer of this shop has this phone or email. A new customer is made.</p>
          <div className="space-y-1.5"><Label htmlFor={`${id}-name`}>Customer name</Label><Input id={`${id}-name`} value={name} maxLength={150} onChange={(e) => setName(e.target.value)} /></div>
          {askGstin && lead.organisation ? <div className="space-y-1.5"><Label htmlFor={`${id}-gstin`}>GSTIN of {lead.organisation}</Label><Input id={`${id}-gstin`} value={gstin} maxLength={15} placeholder="Leave empty if there is none" onChange={(e) => setGstin(e.target.value)} /></div> : null}
        </>
      )}
      {failed ? <FormErrorBanner message={getApiErrorMessage(convert.error, 'Could not convert the lead')} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={known ? !customers.some((one) => one.id === chosen) : !name.trim()} loading={convert.isPending}>{known ? 'Use this customer' : 'Make a customer'}</Button>
      </DialogFooter>
    </form>
  );
}
