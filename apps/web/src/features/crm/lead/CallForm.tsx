import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { Chips } from '../components/bits';
import { FollowUpField } from '../components/FollowUpField';
import { useRecordCall } from '../hooks';
import type { CallOutcome, LeadDetail } from '../types';
import { NOT_PLANNED, dayFromToday, followUpProblem, plannedFor, toMoment, type DayTime } from '../when';
import { OUTCOMES, isOpen } from '../words';

const NOTHING_COMES_NEXT: CallOutcome[] = ['NOT_INTERESTED', 'WRONG_NUMBER'];

/** Tomorrow, unless nothing comes next, something later is planned already or the lead is over. */
function suggested(outcome: CallOutcome | null, lead: LeadDetail): DayTime {
  const planned = lead.nextFollowUpAt !== null && new Date(lead.nextFollowUpAt) > new Date();
  return planned || !isOpen(lead.statusKind) || (outcome && NOTHING_COMES_NEXT.includes(outcome)) ? NOT_PLANNED : plannedFor(dayFromToday(1));
}

/** The result of a call that was made. */
export function CallForm({ lead, onSaved }: { lead: LeadDetail; onSaved?: () => void }) {
  const id = useId();
  const record = useRecordCall(lead.id);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState('');
  /** Null until the person plans something else than what is suggested. */
  const [planned, setPlanned] = useState<DayTime | null>(null);
  const [problem, setProblem] = useState('');
  const followUp = planned ?? suggested(outcome, lead);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const wrong = !outcome ? 'Choose how the call went' : followUpProblem(followUp);
    setProblem(wrong ?? '');
    if (wrong || !outcome) return;
    record.mutate({ outcome, note: note.trim() || undefined, followUpAt: toMoment(followUp) ?? undefined }, {
      onSuccess: () => {
        toast.success('Call saved');
        setOutcome(null);
        setNote('');
        setPlanned(null);
        onSaved?.();
      },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the call')),
    });
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <Chips label="How did the call go?" options={OUTCOMES} value={outcome} onChange={setOutcome} />
      <div className="space-y-1.5">
        <Label htmlFor={id}>What was said</Label>
        <Textarea id={id} value={note} maxLength={4000} placeholder="Example: wants 20 chairs in grey, asked for a price with delivery" onChange={(e) => setNote(e.target.value)} />
      </div>
      <FollowUpField value={followUp} onChange={setPlanned} />
      <FormErrorBanner message={problem} />
      <div className="flex justify-end"><Button type="submit" className="w-full sm:w-auto" loading={record.isPending}>Save call</Button></div>
    </form>
  );
}
