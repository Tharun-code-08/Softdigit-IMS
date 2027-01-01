import { useState } from 'react';
import { Select } from '@/components/ui/Select';
import { choiceOf, newStep, STEP_NAMES, type StepChoice } from '@/lib/crm-automation-words';
import type { CrmActionStep, CrmSetup, CrmStep } from '@/lib/crm-setup-api';
import { MOST, moved, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { ConditionList } from './ConditionList';
import { inputClass, MoveButtons, RemoveButton } from './parts';

/** Names to choose from, besides what the setup itself holds. */
export type Choices = { people: { id: string; name: string }[]; templates: { id: string; title: string }[]; connections: string[]; emailTemplates: { id: string; name: string }[] };

const UNITS = [
  [1440, 'days'],
  [60, 'hours'],
  [1, 'minutes'],
] as const;

/** A time typed as a number with its unit, kept in minutes. */
export function Duration({ minutes, label, onChange }: { minutes: number; label: string; onChange: (minutes: number) => void }) {
  // The unit stays as it was while the number is typed anew: "2 days" emptied and typed as 3 is 3 days.
  const [picked, setPicked] = useState<number | null>(null);
  const [fits] = UNITS.find(([unit]) => minutes >= unit && minutes % unit === 0) ?? UNITS[2];
  const size = picked && minutes % picked === 0 ? picked : fits;
  const count = minutes / size;
  const change = (next: number, unit: number) => {
    setPicked(unit);
    onChange(next * unit);
  };
  return (
    <span className="flex items-center gap-1">
      <input type="number" min={0} aria-label={label} value={count} onChange={(event) => change(Math.round(Number(event.target.value)), size)} className={`${inputClass} !w-20`} />
      <Select aria-label={`${label}: unit`} value={size} onChange={(event) => change(Math.max(count, 1), Number(event.target.value))} className="w-28">
        {UNITS.map(([value, word]) => (
          <option key={value} value={value}>
            {word}
          </option>
        ))}
      </Select>
    </span>
  );
}

function Pick({ label, value, empty, options, onChange }: { label: string; value: string; empty: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className="w-full sm:w-64">
      <option value="">{empty}</option>
      {value && !options.some(([key]) => key === value) && <option value={value}>Something that is gone</option>}
      {options.map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </Select>
  );
}

function Text({ label, value, max, placeholder, onChange }: { label: string; value: string; max: number; placeholder?: string; onChange: (value: string) => void }) {
  return <input aria-label={label} value={value} maxLength={max} placeholder={placeholder ?? label} onChange={(event) => onChange(event.target.value)} className={`${inputClass} sm:!w-64`} />;
}

function Action({ step, name, setup, choices, onChange }: { step: CrmActionStep; name: string; setup: CrmSetup; choices: Choices; onChange: (step: CrmStep) => void }) {
  const people = choices.people.map((one): [string, string] => [one.id, one.name]);
  if (step.action === 'assign') return <Pick label={`${name}: to whom`} value={step.to} empty="Choose" options={[['rule', 'Whom the assignment rules name'], ...people]} onChange={(to) => onChange({ ...step, to })} />;
  if (step.action === 'status') return <Pick label={`${name}: status`} value={step.statusKey} empty="Choose a status" options={setup.statuses.filter((one) => one.active && one.kind !== 'CONVERTED').map((one) => [one.key, one.name])} onChange={(statusKey) => onChange({ ...step, statusKey })} />;
  if (step.action === 'task')
    return (
      <>
        <Text label={`${name}: what to do`} value={step.title} max={200} onChange={(title) => onChange({ ...step, title })} />
        <span className="text-sm text-slate-500">in</span>
        <Duration minutes={step.inMinutes} label={`${name}: due in`} onChange={(inMinutes) => onChange({ ...step, inMinutes })} />
      </>
    );
  if (step.action === 'notify')
    return (
      <>
        <Pick label={`${name}: whom to tell`} value={step.who} empty="Choose" options={[['owner', 'The owner of the lead'], ...people]} onChange={(who) => onChange({ ...step, who })} />
        <Text label={`${name}: what to say`} value={step.text} max={200} onChange={(text) => onChange({ ...step, text })} />
      </>
    );
  if (step.action === 'label') return <Text label={`${name}: label`} value={step.label} max={40} onChange={(label) => onChange({ ...step, label })} />;
  if (step.action === 'points') return <input type="number" min={-100} max={100} aria-label={`${name}: points`} value={step.points} onChange={(event) => onChange({ ...step, points: Math.round(Number(event.target.value)) })} className={`${inputClass} !w-24`} />;
  if (step.action === 'approval')
    return (
      <>
        <Pick label={`${name}: who says yes`} value={step.approverId} empty="Choose a person" options={people} onChange={(approverId) => onChange({ ...step, approverId })} />
        <Text label={`${name}: what they are asked`} value={step.text} max={200} onChange={(text) => onChange({ ...step, text })} />
      </>
    );
  if (step.action === 'message') return <Pick label={`${name}: message`} value={step.templateId} empty="Choose an approved message" options={choices.templates.map((one) => [one.id, one.title])} onChange={(templateId) => onChange({ ...step, templateId })} />;
  if (step.action === 'email')
    return (
      <>
        <Pick label={`${name}: email`} value={step.templateId} empty="Choose an email text" options={choices.emailTemplates.map((one) => [one.id, one.name])} onChange={(templateId) => onChange({ ...step, templateId })} />
        <Select aria-label={`${name}: what it is`} value={step.purpose} onChange={(event) => onChange({ ...step, purpose: event.target.value as 'PROMOTION' | 'SERVICE' })} className="w-full sm:w-64">
          <option value="PROMOTION">An offer</option>
          <option value="SERVICE">About their enquiry or order</option>
        </Select>
      </>
    );
  return (
    <>
      <Pick label={`${name}: connection`} value={step.connection} empty="Choose a saved connection" options={choices.connections.map((one) => [one, one])} onChange={(connection) => onChange({ ...step, connection })} />
      <Text label={`${name}: address after it`} value={step.path} max={200} placeholder="/path (may be empty)" onChange={(path) => onChange({ ...step, path })} />
    </>
  );
}

/**
 * The steps of an automation, one under the other. A choice holds two lists of the same kind, up to the depth the
 * server takes. A step is a form row, not a box on a drawing: it can be filled in with the keyboard and on a phone.
 */
export function StepList({ steps, name, depth, setup, choices, onChange }: { steps: CrmStep[]; name: string; depth: number; setup: CrmSetup; choices: Choices; onChange: (steps: CrmStep[]) => void }) {
  const kinds = (Object.keys(STEP_NAMES) as StepChoice[]).filter((one) => one !== 'if' || depth < MOST.depth);
  return (
    <>
      <ol className="space-y-2">
        {steps.map((step, at) => {
          const own = `${name}, step ${at + 1}`;
          const change = (next: CrmStep) => onChange(replacedAt(steps, at, next));
          return (
            <li key={at} className="rounded-md border border-slate-200 bg-white p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-32 flex-1 text-sm font-medium text-slate-900">
                  {at + 1}. {STEP_NAMES[choiceOf(step)]}
                </span>
                <MoveButtons name={own} first={at === 0} last={at === steps.length - 1} onMove={(by) => onChange(moved(steps, at, by))} />
                <RemoveButton name={own} onClick={() => onChange(removedAt(steps, at))} />
              </div>
              {(step.kind === 'wait' || step.kind === 'wait_reply') && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm text-slate-500">{step.kind === 'wait' ? 'for' : 'at most'}</span>
                  <Duration minutes={step.minutes} label={`${own}: time`} onChange={(minutes) => change({ ...step, minutes })} />
                  <label className="flex items-center gap-1.5 text-sm text-slate-700">
                    <input type="checkbox" checked={step.workingHours} onChange={(event) => change({ ...step, workingHours: event.target.checked })} />
                    Go on in working hours only
                  </label>
                  {step.kind === 'wait_reply' && (
                    <label className="flex items-center gap-1.5 text-sm text-slate-700">
                      <input type="checkbox" checked={step.stopIfAnswered ?? false} onChange={(event) => change({ ...step, stopIfAnswered: event.target.checked })} />
                      Stop here if they answer
                    </label>
                  )}
                </div>
              )}
              {step.kind === 'do' && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Action step={step} name={own} setup={setup} choices={choices} onChange={change} />
                </div>
              )}
              {step.kind === 'if' && (
                <div className="mt-2 space-y-2">
                  <ConditionList conditions={step.all} name={own} least={1} setup={setup} choices={choices} onChange={(all) => change({ ...step, all })} />
                  {(['then', 'otherwise'] as const).map((branch) => (
                    <div key={branch} className="border-l-2 border-slate-200 pl-3">
                      <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{branch === 'then' ? 'If yes' : 'If no'}</p>
                      <StepList steps={step[branch]} name={`${own}, ${branch === 'then' ? 'yes' : 'no'}`} depth={depth + 1} setup={setup} choices={choices} onChange={(next) => change({ ...step, [branch]: next })} />
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Select aria-label={`${name}: add a step`} value="" onChange={(event) => event.target.value && onChange([...steps, newStep(event.target.value as StepChoice)])} className="mt-2 w-48">
        <option value="">Add a step…</option>
        {kinds.map((one) => (
          <option key={one} value={one}>
            {STEP_NAMES[one]}
          </option>
        ))}
      </Select>
    </>
  );
}
