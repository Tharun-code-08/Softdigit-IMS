import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { Chips } from '../components/bits';
import { useMoveLead } from '../hooks';
import type { Lead, LeadDetail, Setup } from '../types';

const BY_HAND = { title: 'Change status', description: 'Calls and answers move the status by themselves. Change it here when that does not fit.' };

/** Another status by hand: also how a lead is closed, with the reason, or opened again. */
export function StatusDialog({ lead, setup, open, onClose }: { lead: LeadDetail; setup: Setup | undefined; open: boolean; onClose: () => void }) {
  const change = useMoveLead();
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent>
        {open ? (
          <StatusForm {...BY_HAND} setup={setup} without={lead.statusKey} saving={change.isPending} problem={change.isError ? getApiErrorMessage(change.error, 'Could not change the status') : ''} onClose={onClose}
            onSave={({ statusKey, reason, name }) => change.mutate({ id: lead.id, statusKey, reason }, { onSuccess: () => { toast.success(reason ? 'Lead closed' : `Status is ${name} now`); onClose(); } })} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

type FormProps = {
  title: string;
  description: string;
  setup: Setup | undefined;
  /** The status it has now, which is not offered. */
  without?: string;
  /** Chosen already. */
  start?: string;
  saving: boolean;
  problem: string;
  /** `reason` only when the status closes the lead. */
  onSave: (to: { statusKey: string; name: string; reason?: string }) => void;
  onClose: () => void;
};

export function StatusForm({ title, description, setup, without, start, saving, problem, onSave, onClose }: FormProps) {
  const id = useId();
  const [statusKey, setStatusKey] = useState<string | null>(start ?? null);
  const [reason, setReason] = useState('');
  // A customer is made with "Convert to customer", not by choosing the status.
  const offered = (setup?.document.statuses ?? []).filter((one) => one.active && one.kind !== 'CONVERTED' && one.key !== without);
  const chosen = offered.find((one) => one.key === statusKey);
  const closes = chosen?.kind === 'CLOSED';

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || (closes && !reason.trim())) return;
    onSave({ statusKey: chosen.key, name: chosen.name, ...(closes ? { reason: reason.trim() } : {}) });
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <Chips label="New status" options={offered.filter((one) => one.kind !== 'CLOSED').map((one) => ({ value: one.key, label: one.name }))} value={statusKey} onChange={setStatusKey} />
      <Chips label="Close the lead" options={offered.filter((one) => one.kind === 'CLOSED').map((one) => ({ value: one.key, label: one.name }))} value={statusKey} onChange={setStatusKey} />
      {closes ? (
        <div className="space-y-1.5">
          <Label htmlFor={id}>Why?</Label>
          <Textarea id={id} value={reason} maxLength={500} required placeholder="Example: bought from another shop" onChange={(e) => setReason(e.target.value)} />
        </div>
      ) : null}
      {problem ? <FormErrorBanner message={problem} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!chosen || (closes && !reason.trim())} loading={saving}>{closes ? 'Close lead' : 'Save status'}</Button>
      </DialogFooter>
    </form>
  );
}

/** Moves a lead on the board. A status that closes it asks why first; `dialog` is that question and has to be on the page. */
export function useStatusMove(setup: Setup | undefined) {
  const move = useMoveLead();
  const [closing, setClosing] = useState<{ lead: Lead; statusKey: string } | null>(null);
  const send = (to: { id: string; statusKey: string; reason?: string }, name: string) =>
    move.mutate(to, { onSuccess: () => { setClosing(null); toast.success(to.reason ? 'Lead closed' : `Status is ${name} now`); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not change the status')) });
  const moveTo = (lead: Lead, statusKey: string) => {
    const status = setup?.document.statuses.find((one) => one.key === statusKey);
    if (!status || statusKey === lead.statusKey) return;
    if (status.kind === 'CLOSED') setClosing({ lead, statusKey });
    else send({ id: lead.id, statusKey }, status.name);
  };
  const dialog = (
    <Dialog open={closing !== null} onOpenChange={(open) => { if (!open) setClosing(null); }}>
      <DialogContent>
        {closing ? <StatusForm title={`Close the lead of ${closing.lead.name}`} description="Say why, so the reports can show it." setup={setup} without={closing.lead.statusKey} start={closing.statusKey} saving={move.isPending} problem="" onClose={() => setClosing(null)} onSave={({ statusKey, reason, name }) => send({ id: closing.lead.id, statusKey, reason }, name)} /> : null}
      </DialogContent>
    </Dialog>
  );
  return { moveTo, moving: move.isPending, dialog };
}
