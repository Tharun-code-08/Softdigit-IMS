import { useState } from 'react';
import { ChoiceSelect, type Choice } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { ActionStep, AutomationStep } from '../types';
import { Conditions, type Context } from './automation-conditions';
import { MOST, STEPS, newStep, type StepChoice } from './automation-words';
import { moved } from './draft';
import { Order } from './parts';

const UNITS: Choice[] = [{ value: '1440', label: 'days' }, { value: '60', label: 'hours' }, { value: '1', label: 'minutes' }];

/** A time typed as a number with its unit, kept in minutes. */
function Duration({ minutes, label, onChange }: { minutes: number; label: string; onChange: (minutes: number) => void }) {
  // The unit stays as it was while the number is typed anew: "2 days" emptied and typed as 3 is 3 days.
  const [picked, setPicked] = useState<number | null>(null);
  const fits = minutes >= 1440 && minutes % 1440 === 0 ? 1440 : minutes >= 60 && minutes % 60 === 0 ? 60 : 1;
  const size = picked && minutes % picked === 0 ? picked : fits;
  const count = minutes / size;
  const change = (next: number, unit: number) => {
    setPicked(unit);
    onChange(next * unit);
  };
  return (
    <span className="flex items-center gap-2">
      <Input type="number" min={0} aria-label={label} className="w-20" value={count} onChange={(e) => change(Math.round(Number(e.target.value)), size)} />
      <ChoiceSelect aria-label={`${label}, unit`} className="w-28" value={String(size)} onValueChange={(unit) => change(Math.max(count, 1), Number(unit))} options={UNITS} />
    </span>
  );
}

function Action({ step, name, setup, choices, onChange }: Context & { step: ActionStep; name: string; onChange: (step: AutomationStep) => void }) {
  const people = choices.people.map((one) => ({ value: one.id, label: one.name }));
  const pick = (label: string, value: string, list: Choice[], change: (value: string) => AutomationStep, empty = 'Choose…') => (
    <ChoiceSelect aria-label={`${name}, ${label}`} className="w-full sm:w-64" value={value} emptyLabel={empty} onValueChange={(next) => onChange(change(next))} options={list} />
  );
  const text = (label: string, value: string, max: number, change: (value: string) => AutomationStep) => (
    <Input aria-label={`${name}, ${label}`} placeholder={label} className="w-full sm:w-64" value={value} maxLength={max} onChange={(e) => onChange(change(e.target.value))} />
  );
  if (step.action === 'assign') return pick('to whom', step.to, [{ value: 'rule', label: 'Whom the assignment rules name' }, ...people], (to) => ({ ...step, to }));
  if (step.action === 'status') return pick('status', step.statusKey, setup.statuses.filter((one) => one.active && one.kind !== 'CONVERTED').map((one) => ({ value: one.key, label: one.name })), (statusKey) => ({ ...step, statusKey }));
  if (step.action === 'task')
    return (
      <>
        {text('what to do', step.title, 200, (title) => ({ ...step, title }))}
        <span className="text-sm text-muted-foreground">in</span>
        <Duration label={`${name}, due in`} minutes={step.inMinutes} onChange={(inMinutes) => onChange({ ...step, inMinutes })} />
      </>
    );
  if (step.action === 'notify')
    return (
      <>
        {pick('whom to tell', step.who, [{ value: 'owner', label: 'The owner of the lead' }, ...people], (who) => ({ ...step, who }))}
        {text('what to say', step.text, 200, (said) => ({ ...step, text: said }))}
      </>
    );
  if (step.action === 'approval')
    return (
      <>
        {pick('who says yes', step.approverId, people, (approverId) => ({ ...step, approverId }), 'Choose a person')}
        {text('what they are asked', step.text, 200, (asked) => ({ ...step, text: asked }))}
      </>
    );
  if (step.action === 'points') return <Input type="number" min={-100} max={100} aria-label={`${name}, points`} className="w-20" value={Number.isNaN(step.points) ? '' : step.points} onChange={(e) => onChange({ ...step, points: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) })} />;
  if (step.action === 'label') return text('label', step.label, 40, (label) => ({ ...step, label }));
  if (step.action === 'message') return pick('message', step.templateId, choices.templates.map((one) => ({ value: one.id, label: one.title })), (templateId) => ({ ...step, templateId }), 'Choose an approved message');
  if (step.action === 'email')
    return (
      <>
        {pick('email', step.templateId, (choices.emailTemplates ?? []).map((one) => ({ value: one.id, label: one.name })), (templateId) => ({ ...step, templateId }), 'Choose an email text')}
        <ChoiceSelect aria-label={`${name}, what it is`} className="w-full sm:w-64" value={step.purpose} onValueChange={(purpose) => onChange({ ...step, purpose: purpose as 'PROMOTION' | 'SERVICE' })} options={[{ value: 'PROMOTION', label: 'An offer' }, { value: 'SERVICE', label: 'About their enquiry or order' }]} />
      </>
    );
  return null;
}

/** What is beside a step that is no action. */
function Waiting({ step, name, onChange }: { step: Extract<AutomationStep, { kind: 'wait' | 'wait_reply' }>; name: string; onChange: (step: AutomationStep) => void }) {
  return (
    <>
      <span className="text-sm text-muted-foreground">{step.kind === 'wait' ? 'for' : 'at most'}</span>
      <Duration label={`${name}, time`} minutes={step.minutes} onChange={(minutes) => onChange({ ...step, minutes })} />
      <label className="flex items-center gap-2 text-sm"><Switch checked={step.workingHours} onCheckedChange={(workingHours) => onChange({ ...step, workingHours })} /> Working hours only</label>
      {step.kind === 'wait_reply' ? <label className="flex items-center gap-2 text-sm"><Switch aria-label={`${name}, stop if they answer`} checked={step.stopIfAnswered === true} onCheckedChange={(stopIfAnswered) => onChange({ ...step, stopIfAnswered })} /> Stop if they answer</label> : null}
    </>
  );
}

/** The steps, one under the other. A choice holds two such lists, as deep as the server takes them. */
export function Steps({ steps, name, depth = 1, onChange, ...context }: Context & { steps: AutomationStep[]; name: string; depth?: number; onChange: (steps: AutomationStep[]) => void }) {
  const kinds = (Object.keys(STEPS) as StepChoice[]).filter((one) => (one === 'if' ? depth < MOST.depth : one !== 'email' || context.setup.features.automationEmails));
  return (
    <>
      <ol className="space-y-2">
        {steps.map((step, at) => {
          const own = `step ${at + 1} of ${name}`;
          const change = (next: AutomationStep) => onChange(steps.map((one, i) => (i === at ? next : one)));
          const kind = step.kind === 'do' ? step.action : step.kind;
          return (
            <li key={at} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 text-sm font-medium">{at + 1}. {STEPS[kind as StepChoice]}</span>
                <Order name={own} at={at} last={steps.length - 1} onMove={(by) => onChange(moved(steps, at, by))} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${own}`} onClick={() => onChange(steps.filter((_, i) => i !== at))}><Trash2 aria-hidden="true" /></Button>
              </div>
              {step.kind === 'if' ? (
                <>
                  <Conditions conditions={step.all} name={own} least={1} onChange={(all) => change({ ...step, all })} {...context} />
                  {(['then', 'otherwise'] as const).map((branch) => (
                    <div key={branch} className="space-y-2 border-l border-border pl-3">
                      <p className="text-sm text-muted-foreground">{branch === 'then' ? 'If so' : 'Otherwise'}</p>
                      <Steps steps={step[branch]} name={`${own}, ${branch === 'then' ? 'if so' : 'otherwise'}`} depth={depth + 1} onChange={(next) => change({ ...step, [branch]: next })} {...context} />
                    </div>
                  ))}
                </>
              ) : step.kind === 'stop' ? null : (
                <div className="flex flex-wrap items-center gap-2">
                  {step.kind === 'do' ? <Action step={step} name={own} onChange={change} {...context} /> : <Waiting step={step} name={own} onChange={change} />}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <ChoiceSelect aria-label={`Add a step to ${name}`} className="mt-2 w-56" value="" emptyLabel="Add a step…" onValueChange={(choice) => choice && onChange([...steps, newStep(choice as StepChoice)])} options={kinds.map((value) => ({ value, label: STEPS[value] }))} />
    </>
  );
}
