import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { useMoveDeal } from '../hooks';
import type { Deal, DealMove, Setup } from '../types';

export const stagesOf = (setup: Setup | undefined, pipelineKey: string) => setup?.document.pipelines.find((one) => one.key === pipelineKey)?.stages ?? [];
export const stageName = (setup: Setup | undefined, deal: Pick<Deal, 'pipelineKey' | 'stageKey'>) => stagesOf(setup, deal.pipelineKey).find((one) => one.key === deal.stageKey)?.name ?? deal.stageKey;

/** The stage of a deal as a choice. It is also how a deal is moved without a mouse. */
export function StageSelect({ deal, setup, label, disabled, onMove, className }: { deal: Deal; setup: Setup | undefined; label: string; disabled: boolean; onMove: (deal: Deal, stageKey: string) => void; className?: string }) {
  const options = stagesOf(setup, deal.pipelineKey).filter((one) => one.active || one.key === deal.stageKey).map((one) => ({ value: one.key, label: one.name }));
  return <ChoiceSelect aria-label={label} className={className} value={deal.stageKey} options={options} disabled={disabled} onValueChange={(to) => onMove(deal, to)} />;
}

/** Moves a deal. A move to a lost stage asks why first; `dialog` is that question and has to be on the page. */
export function useStageMove(setup: Setup | undefined) {
  const move = useMoveDeal();
  const [losing, setLosing] = useState<{ deal: Deal; stageKey: string } | null>(null);
  const send = (to: DealMove, saved: () => void = () => {}) =>
    move.mutate(to, {
      onSuccess: (deal) => {
        saved();
        // A stage that somebody has to approve keeps the deal where it is.
        toast.success(deal?.approval?.stageKey === to.stageKey ? 'Sent for approval' : 'Deal moved');
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not move the deal')),
    });
  const moveTo = (deal: Deal, stageKey: string) => {
    const stage = stagesOf(setup, deal.pipelineKey).find((one) => one.key === stageKey);
    if (!stage || stageKey === deal.stageKey) return;
    if (stage.kind === 'LOST') setLosing({ deal, stageKey });
    else send({ id: deal.id, stageKey });
  };
  const dialog = (
    <Dialog open={losing !== null} onOpenChange={(open) => { if (!open) setLosing(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Why was the sale lost?</DialogTitle>
          <DialogDescription>{losing?.deal.title}</DialogDescription>
        </DialogHeader>
        {losing ? <LostForm setup={setup} saving={move.isPending} onCancel={() => setLosing(null)} onSave={(why) => send({ id: losing.deal.id, stageKey: losing.stageKey, ...why }, () => setLosing(null))} /> : null}
      </DialogContent>
    </Dialog>
  );
  return { moveTo, moving: move.isPending, dialog };
}

function LostForm({ setup, saving, onSave, onCancel }: { setup: Setup | undefined; saving: boolean; onSave: (why: { lostReason: string; lostNote?: string }) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    setProblem(reason ? '' : 'Choose why the sale was lost');
    if (reason) onSave({ lostReason: reason, lostNote: note.trim() || undefined });
  };
  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      <ChoiceSelect aria-label="Why was it lost?" value={reason} emptyLabel="Choose a reason" onValueChange={setReason} options={(setup?.document.lostReasons ?? []).filter((one) => one.active).map((one) => ({ value: one.key, label: one.name }))} />
      <div className="space-y-1.5"><Label htmlFor="crm-lost-note">Note (optional)</Label><Input id="crm-lost-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
      <FormErrorBanner message={problem} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving}>Mark as lost</Button>
      </DialogFooter>
    </form>
  );
}
