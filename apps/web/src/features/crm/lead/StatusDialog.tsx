import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { Chips } from '../components/bits';
import { useSetStatus } from '../hooks';
import type { LeadDetail, Setup } from '../types';

/** Another status by hand: also how a lead is closed, with the reason, or opened again. */
export function StatusDialog({ lead, setup, open, onClose }: { lead: LeadDetail; setup: Setup | undefined; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent>{open ? <StatusForm lead={lead} setup={setup} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function StatusForm({ lead, setup, onClose }: { lead: LeadDetail; setup: Setup | undefined; onClose: () => void }) {
  const id = useId();
  const change = useSetStatus(lead.id);
  const [statusKey, setStatusKey] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  // A customer is made with "Convert to customer", not by choosing the status.
  const offered = (setup?.document.statuses ?? []).filter((one) => one.active && one.kind !== 'CONVERTED' && one.key !== lead.statusKey);
  const chosen = offered.find((one) => one.key === statusKey);
  const closes = chosen?.kind === 'CLOSED';

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || (closes && !reason.trim())) return;
    change.mutate({ statusKey: chosen.key, ...(closes ? { reason: reason.trim() } : {}) }, { onSuccess: () => { toast.success(closes ? 'Lead closed' : `Status is ${chosen.name} now`); onClose(); } });
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Change status</DialogTitle>
        <DialogDescription>Calls and answers move the status by themselves. Change it here when that does not fit.</DialogDescription>
      </DialogHeader>
      <Chips label="New status" options={offered.filter((one) => one.kind !== 'CLOSED').map((one) => ({ value: one.key, label: one.name }))} value={statusKey} onChange={setStatusKey} />
      <Chips label="Close the lead" options={offered.filter((one) => one.kind === 'CLOSED').map((one) => ({ value: one.key, label: one.name }))} value={statusKey} onChange={setStatusKey} />
      {closes ? (
        <div className="space-y-1.5">
          <Label htmlFor={id}>Why?</Label>
          <Textarea id={id} value={reason} maxLength={500} required placeholder="Example: bought from another shop" onChange={(e) => setReason(e.target.value)} />
        </div>
      ) : null}
      {change.isError ? <FormErrorBanner message={getApiErrorMessage(change.error, 'Could not change the status')} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!chosen || (closes && !reason.trim())} loading={change.isPending}>{closes ? 'Close lead' : 'Save status'}</Button>
      </DialogFooter>
    </form>
  );
}
