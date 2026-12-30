import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Clock } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { FollowUpField } from '../components/FollowUpField';
import { useChangeFollowUp } from '../hooks';
import type { Activity, LeadDetail } from '../types';
import { followUpProblem, fromMoment, isOverdue, toMoment, whenText } from '../when';

/** The first follow-up that is still open. */
export function nextFollowUp(lead: LeadDetail): (Activity & { dueAt: string }) | null {
  const open = lead.timeline.filter((one): one is Activity & { dueAt: string } => one.kind === 'ACTIVITY' && one.type === 'FOLLOW_UP' && one.doneAt === null && one.dueAt !== null);
  return open.sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0] ?? null;
}

export function NextFollowUp({ lead, mayWrite }: { lead: LeadDetail; mayWrite: boolean }) {
  const next = nextFollowUp(lead);
  if (!next) return null;
  return <Planned key={`${next.id} ${next.dueAt}`} next={next} mayWrite={mayWrite} />;
}

function Planned({ next, mayWrite }: { next: Activity & { dueAt: string }; mayWrite: boolean }) {
  const change = useChangeFollowUp();
  const [moving, setMoving] = useState(false);
  const [when, setWhen] = useState(() => fromMoment(next.dueAt));
  const [problem, setProblem] = useState('');
  const late = isOverdue(next.dueAt);

  const send = (part: { done?: boolean; dueAt?: string }, saved: string) =>
    change.mutate({ id: next.id, ...part }, { onSuccess: () => toast.success(saved), onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save')) });
  const move = (event: FormEvent) => {
    event.preventDefault();
    const dueAt = toMoment(when);
    const wrong = dueAt ? followUpProblem(when) : 'Choose a date and a time';
    setProblem(wrong ?? '');
    if (!wrong && dueAt) send({ dueAt }, 'Follow-up moved');
  };

  return (
    <Card role="region" aria-label="Next follow-up" className={cn('border-l-4 p-4', late ? 'border-l-destructive' : 'border-l-orange-500')}>
      <div className="flex flex-wrap items-start gap-3">
        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className={cn('text-sm font-semibold', late && 'text-destructive')}>{late ? 'Overdue: follow up ' : 'Follow up '}{whenText(next.dueAt).replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase())}</h2>
          {next.body ? <p className="mt-0.5 text-sm text-muted-foreground wrap-anywhere">{next.body}</p> : null}
        </div>
        {mayWrite ? (
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" loading={change.isPending && !moving} disabled={change.isPending} onClick={() => send({ done: true }, 'Follow-up done')}>Done</Button>
            <Button type="button" size="sm" variant="outline" aria-expanded={moving} disabled={change.isPending} onClick={() => setMoving(!moving)}>Move</Button>
          </div>
        ) : null}
      </div>
      {moving ? (
        <form onSubmit={move} className="mt-4 space-y-3">
          <FollowUpField label="Move to" optional={false} value={when} onChange={setWhen} />
          <Button type="submit" size="sm" loading={change.isPending}>Save the new time</Button>
        </form>
      ) : null}
      <FormErrorBanner message={problem} className="mt-3" />
    </Card>
  );
}
