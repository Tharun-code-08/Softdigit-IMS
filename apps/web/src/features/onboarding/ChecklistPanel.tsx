import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useSkipTask, useUnskipTask, type OnboardingTask } from '@/api/onboarding';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CheckCircle2, Circle, Lock, ArrowRight } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';

/**
 * The persistent onboarding checklist: what is done (and by whom), what is
 * optional, what is skipped, and what each task waits on. Completion comes from
 * the server, which derives it from real data.
 */
export function ChecklistPanel({ tasks, canManage }: { tasks: OnboardingTask[]; canManage: boolean }) {
  const [skipping, setSkipping] = useState<OnboardingTask | null>(null);
  const [reason, setReason] = useState('');
  const skip = useSkipTask();
  const unskip = useUnskipTask();
  const label = (key: string) => tasks.find((t) => t.key === key)?.label ?? key;

  const submitSkip = async () => {
    if (!skipping) return;
    try {
      await skip.mutateAsync({ key: skipping.key, reason });
      toast.success(`"${skipping.label}" skipped`);
      setSkipping(null);
      setReason('');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not skip the task'));
    }
  };

  return (
    <>
      <ol className="divide-y rounded-lg border" aria-label="Onboarding checklist">
        {tasks.map((task) => {
          const done = task.status === 'COMPLETED';
          const skipped = task.status === 'SKIPPED';
          const blocked = !task.satisfied && task.blockedBy.length > 0;
          return (
            <li key={task.key} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {done ? <CheckCircle2 className="h-5 w-5 text-green-600" /> : blocked ? <Lock className="h-5 w-5 text-muted-foreground" /> : <Circle className="h-5 w-5 text-muted-foreground" />}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={done || skipped ? 'font-medium text-muted-foreground' : 'font-medium'}>{task.label}</span>
                    {task.skippable ? <Badge variant="outline">Optional</Badge> : <Badge variant="secondary">Required</Badge>}
                    {done && <Badge variant="success">Done</Badge>}
                    {skipped && <Badge variant="warning">Skipped</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{task.description}</p>
                  {done && (task.completedByName || task.completedAt) && (
                    <p className="text-xs text-muted-foreground">
                      Completed{task.completedByName ? ` by ${task.completedByName}` : ''}
                      {task.completedAt ? ` on ${formatRegionalDate(task.completedAt)}` : ''}
                    </p>
                  )}
                  {skipped && (
                    <p className="text-xs text-muted-foreground">
                      Skipped{task.skippedByName ? ` by ${task.skippedByName}` : ''}: {task.skipReason}
                    </p>
                  )}
                  {blocked && <p className="text-xs text-muted-foreground">Waiting on: {task.blockedBy.map(label).join(', ')}</p>}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 pl-8 sm:justify-end sm:pl-0">
                {canManage && task.skippable && !done && !skipped && (
                  <Button variant="ghost" size="sm" onClick={() => setSkipping(task)} aria-label={`Skip ${task.label}`}>
                    Skip
                  </Button>
                )}
                {canManage && skipped && (
                  <Button variant="ghost" size="sm" disabled={unskip.isPending} onClick={() => unskip.mutate(task.key)} aria-label={`Undo skip: ${task.label}`}>
                    Undo skip
                  </Button>
                )}
                {task.key !== 'complete_onboarding' && (
                  <Button asChild variant={done ? 'outline' : 'default'} size="sm">
                    <Link to={task.path} aria-label={`${done ? 'Review' : 'Open'} ${task.label}`}>
                      {done ? 'Review' : 'Open'} <ArrowRight />
                    </Link>
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <Dialog open={!!skipping} onOpenChange={(open) => !open && setSkipping(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Skip “{skipping?.label}”?</DialogTitle>
            <DialogDescription>You can come back to it later. The reason is recorded on the checklist.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="skip-reason">Reason</Label>
            <Textarea id="skip-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: we will enter suppliers by hand" maxLength={300} aria-describedby="skip-reason-hint" />
            <p id="skip-reason-hint" className="text-xs text-muted-foreground">At least 3 characters.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSkipping(null)}>
              Cancel
            </Button>
            <Button onClick={submitSkip} disabled={reason.trim().length < 3 || skip.isPending}>
              Skip task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
