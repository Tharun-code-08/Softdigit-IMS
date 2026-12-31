import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { Panel } from '../components/bits';
import { useFailedRuns, useLeadRuns, useRunAction, useTestAutomation } from '../hooks';
import type { AutomationRun, RunState, Setup } from '../types';
import { whenText } from '../when';

const STATE: Record<RunState, [string, BadgeProps['variant']]> = {
  RUNNING: ['Running', 'info'], WAITING: ['Waiting', 'secondary'], APPROVAL: ['Waiting for a yes', 'warning'], DONE: ['Done', 'success'], STOPPED: ['Stopped', 'outline'], FAILED: ['Failed', 'destructive'],
};

function Run({ run, mayWrite, withLead }: { run: AutomationRun; mayWrite: boolean; withLead?: boolean }) {
  const act = useRunAction(run.leadId);
  const [label, tone] = STATE[run.state];
  const open = run.state === 'RUNNING' || run.state === 'WAITING' || run.state === 'APPROVAL';
  // Nobody knows whether it arrived: only a person can say.
  const unsure = run.state === 'FAILED' && run.steps.at(-1)?.state === 'UNSURE';
  const say = (action: 'stop' | 'retry', sent?: boolean) => act.mutate({ id: run.id, action, sent }, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not do that')) });
  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 font-medium">{run.name}</span>
        <Badge variant={tone}>{label}</Badge>
      </div>
      {withLead ? <Link to={`/crm/leads/${run.leadId}`} className="block font-semibold hover:underline">{run.leadName}</Link> : null}
      <p className="text-xs text-muted-foreground">Started: {whenText(run.createdAt)}{run.resumeAt ? ` · Goes on: ${whenText(run.resumeAt)}` : ''}</p>
      {run.steps.length > 0 ? (
        <ol className="list-decimal space-y-0.5 pl-5">
          {run.steps.map((step, at) => <li key={at} className={step.error ? 'text-destructive' : undefined}>{step.error ?? step.note ?? 'Being sent'}{step.state === 'SKIPPED' ? <span className="text-muted-foreground"> (left out)</span> : null}</li>)}
        </ol>
      ) : null}
      {run.reason ? <p className="text-muted-foreground">{run.reason}</p> : null}
      {mayWrite && (open || run.state === 'FAILED') ? (
        <div className="flex flex-wrap gap-2">
          {open ? <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => say('stop')}>Stop</Button> : null}
          {run.state === 'FAILED' ? <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => say('retry')}>{unsure ? 'It did not go: send again' : 'Try again'}</Button> : null}
          {unsure ? <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => say('retry', true)}>It was sent: go on</Button> : null}
        </div>
      ) : null}
    </li>
  );
}

/** What an automation would do for this lead, for whoever may change automations. */
function TryOne({ leadId, setup }: { leadId: string; setup: Setup }) {
  const [key, setKey] = useState('');
  const test = useTestAutomation(leadId);
  const run = (next: string) => {
    setKey(next);
    const automation = setup.document.automations.find((one) => one.key === next);
    if (automation) test.mutate(automation);
  };
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <ChoiceSelect aria-label="Try an automation on this lead" className="w-full" value={key} emptyLabel="Try one on this lead…" onValueChange={run} options={setup.document.automations.map((one) => ({ value: one.key, label: one.name }))} />
      {key && test.isError ? <p className="text-destructive">{getApiErrorMessage(test.error, 'Could not try it')}</p> : null}
      {key && test.data ? (
        <div role="status" className="space-y-1">
          {!test.data.starts ? <p className="font-medium">It would not start for this lead.</p> : null}
          {test.data.because.map((line) => <p key={line} className="text-muted-foreground">{line}</p>)}
          <ol className="list-decimal pl-5">{test.data.steps.map((line, at) => <li key={at}>{line}</li>)}</ol>
          <p className="text-xs text-muted-foreground">Nothing was saved or sent.</p>
        </div>
      ) : null}
    </div>
  );
}

/** What automations could not do, so that nobody has to open lead after lead to find it. */
export function FailedRuns({ mayWrite }: { mayWrite: boolean }) {
  const runs = useFailedRuns();
  if (!runs.data?.length) return null;
  return (
    <Panel title="Automations that failed">
      <ul className="space-y-3 text-sm">{runs.data.map((run) => <Run key={run.id} run={run} mayWrite={mayWrite} withLead />)}</ul>
    </Panel>
  );
}

export function AutomationsCard({ leadId, setup, mayWrite }: { leadId: string; setup: Setup | undefined; mayWrite: boolean }) {
  const runs = useLeadRuns(leadId);
  const user = useAuthStore((s) => s.user);
  const mayTry = hasPermission(user, 'crm_config:write') && Boolean(setup?.document.automations.length);
  if (!runs.data?.length && !mayTry) return null;
  return (
    <Panel title="Automations">
      <div className="space-y-3 text-sm">
        {runs.data?.length ? <ul className="space-y-3">{runs.data.map((run) => <Run key={run.id} run={run} mayWrite={mayWrite} />)}</ul> : <p className="text-muted-foreground">None has run for this lead.</p>}
        {mayTry && setup ? <TryOne leadId={leadId} setup={setup} /> : null}
      </div>
    </Panel>
  );
}
