import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { HeatPill, Panel } from '../components/bits';
import { FollowUpField } from '../components/FollowUpField';
import { useVerifyLead } from '../hooks';
import type { LeadDetail, VerifyResult } from '../types';
import { dayFromToday, followUpProblem, plannedFor, toMoment, type DayTime } from '../when';
import { MARKS, toVerify } from '../words';

const FOUND: Record<VerifyResult, string> = { INTERESTED: 'Interested', MISTAKE: 'It was a mistake', NO_ANSWER: 'No answer', TRY_AGAIN: 'Try again later' };

/** What the AI made of the lead, and, for a doubtful one, what a call found. It changes no status by itself. */
export function ScoreCard({ lead, judging, mayWrite, onMistake }: { lead: LeadDetail; judging: boolean; mayWrite: boolean; onMistake: () => void }) {
  const verify = useVerifyLead(lead.id);
  const [again, setAgain] = useState<DayTime | null>(null);
  const { judgement, temperature, marks = [] } = lead;
  const open = toVerify(lead.verify);
  const problem = again && followUpProblem(again);
  const added = lead.addedPoints ? `${lead.addedPoints > 0 ? '+' : ''}${lead.addedPoints}` : '';

  const say = (result: VerifyResult, followUpAt?: string) =>
    verify.mutate({ result, ...(followUpAt ? { followUpAt } : {}) }, {
      onSuccess: () => {
        setAgain(null);
        toast.success('Saved');
        if (result === 'MISTAKE') onMistake();
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save')),
    });

  // AI scoring off: nothing of a judgement shows, only the shop's own points.
  if (!judging) return <Panel title="Score"><p className="text-sm">{added} points from automations</p></Panel>;

  return (
    <Panel title="AI score">
      <div className="space-y-3 text-sm">
        {temperature ? (
          <p className="flex items-center gap-2"><HeatPill temperature={temperature} /><span className="text-muted-foreground">{lead.points} points{added ? `, with ${added} from automations` : ''}</span></p>
        ) : <p className="text-muted-foreground">Not judged.{added ? ` ${added} points from automations.` : ''}</p>}
        {judgement ? <p>{judgement.reason}</p> : null}
        {judgement?.nextStep ? <p><span className="font-medium">Suggested next step: </span>{judgement.nextStep}</p> : null}
        {marks.length > 0 ? <ul className="list-disc pl-5 text-destructive">{marks.map((mark) => <li key={mark}>{MARKS[mark]}</li>)}</ul> : null}
        {open && mayWrite ? (
          <div className="space-y-2">
            <p className="font-medium">Call them, then say what you found:</p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(FOUND) as VerifyResult[]).map((result) => (
                <Button key={result} type="button" size="sm" variant="outline" disabled={verify.isPending} aria-expanded={result === 'TRY_AGAIN' ? again !== null : undefined}
                  onClick={() => (result === 'TRY_AGAIN' ? setAgain((now) => (now ? null : plannedFor(dayFromToday(1)))) : say(result))}>{FOUND[result]}</Button>
              ))}
            </div>
            {again ? (
              <div className="space-y-2">
                <FollowUpField label="Try again on" optional={false} value={again} onChange={setAgain} />
                {problem ? <p className="text-destructive">{problem}</p> : null}
                <Button type="button" size="sm" loading={verify.isPending} disabled={!again.day || Boolean(problem)} onClick={() => say('TRY_AGAIN', toMoment(again) ?? undefined)}>Save</Button>
              </div>
            ) : null}
          </div>
        ) : null}
        {judgement ? <p className="text-xs text-muted-foreground">Judged by AI from the enquiry. It can be wrong: check before you act on it.</p> : null}
      </div>
    </Panel>
  );
}
