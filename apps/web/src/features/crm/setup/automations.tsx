import { useState } from 'react';
import { ChoiceSelect, type Choice } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { ArrowDown, ArrowUp, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAutomationChoices } from '../hooks';
import type { ActionStep, Automation, AutomationChoices, AutomationStep, SetupDocument, TriggerType } from '../types';
import { isSimple, newStep, ONLY, READY, STEPS, TRIGGERS, type OnlyField, type StepChoice } from './automation-words';
import { moved, newKey } from './draft';

const options = (names: Record<string, string>): Choice[] => Object.entries(names).map(([value, label]) => ({ value, label }));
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

type Context = { setup: SetupDocument; choices: AutomationChoices };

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

function Steps({ steps, name, setup, choices, onChange }: Context & { steps: AutomationStep[]; name: string; onChange: (steps: AutomationStep[]) => void }) {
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
                <Button type="button" variant="ghost" size="icon" aria-label={`Move ${own} up`} disabled={at === 0} onClick={() => onChange(moved(steps, at, -1))}><ArrowUp aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="icon" aria-label={`Move ${own} down`} disabled={at === steps.length - 1} onClick={() => onChange(moved(steps, at, 1))}><ArrowDown aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${own}`} onClick={() => onChange(steps.filter((_, i) => i !== at))}><Trash2 aria-hidden="true" /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {step.kind === 'wait' || step.kind === 'wait_reply' ? (
                  <>
                    <span className="text-sm text-muted-foreground">{step.kind === 'wait' ? 'for' : 'at most'}</span>
                    <Duration label={`${own}, time`} minutes={step.minutes} onChange={(minutes) => change({ ...step, minutes })} />
                    <label className="flex items-center gap-2 text-sm"><Switch checked={step.workingHours} onCheckedChange={(workingHours) => change({ ...step, workingHours })} /> Working hours only</label>
                  </>
                ) : step.kind === 'do' ? <Action step={step} name={own} setup={setup} choices={choices} onChange={change} /> : null}
              </div>
            </li>
          );
        })}
      </ol>
      <ChoiceSelect aria-label={`Add a step to ${name}`} className="mt-2 w-56" value="" emptyLabel="Add a step…" onValueChange={(choice) => choice && onChange([...steps, newStep(choice as StepChoice)])} options={options(STEPS).filter((one) => one.value !== 'email' || setup.features.automationEmails)} />
    </>
  );
}

/** When this, for these leads: then that. One condition at most; anything richer is set up by SoftDigit. */
function Simple({ automation, setup, choices, onChange }: Context & { automation: Automation; onChange: (automation: Automation) => void }) {
  const change = (patch: Partial<Automation>) => onChange({ ...automation, ...patch });
  const name = automation.name || 'the automation';
  const only = automation.when[0];
  const values: Choice[] = only?.field === 'source' ? setup.sources.map((one) => ({ value: one.key, label: one.name }))
    : only?.field === 'temperature' ? [{ value: 'HOT', label: 'Hot' }, { value: 'WARM', label: 'Warm' }, { value: 'COLD', label: 'Cold' }]
    : [];
  const setOnly = (field: string) => change({ when: field ? [{ field: field as OnlyField, is: field === 'budget' ? 'at_least' : 'equals', value: '' }] : [] });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-12 text-sm font-medium">When</span>
        <ChoiceSelect aria-label={`When ${name} starts`} className="w-full sm:w-72" value={automation.trigger.type}
          onValueChange={(type) => change({ trigger: { type: type as TriggerType, to: type === 'date_reached' ? 'needed_by' : '' } })}
          options={options(TRIGGERS).filter((one) => one.value !== 'deal_stage' && (one.value !== 'by_hand' || setup.features.series))} />
        {automation.trigger.type === 'status_changed' ? (
          <ChoiceSelect aria-label={`Status that starts ${name}`} className="w-full sm:w-56" value={automation.trigger.to} emptyLabel="to any status"
            onValueChange={(to) => change({ trigger: { ...automation.trigger, to } })} options={setup.statuses.filter((one) => one.active).map((one) => ({ value: one.key, label: `to ${one.name}` }))} />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-12 text-sm font-medium">Only</span>
        <ChoiceSelect aria-label={`Which leads ${name} is for`} className="w-full sm:w-64" value={only?.field ?? ''} emptyLabel="for every lead" onValueChange={setOnly}
          options={Object.entries(ONLY).map(([value, label]) => ({ value, label: `when ${label}` }))} />
        {only ? values.length > 0 ? (
          <ChoiceSelect aria-label={`Value for ${name}`} className="w-full sm:w-48" value={only.value} emptyLabel="Choose…" onValueChange={(value) => change({ when: [{ ...only, value }] })} options={values} />
        ) : (
          <Input aria-label={`Value for ${name}`} className="w-48" value={only.value} maxLength={100} onChange={(e) => change({ when: [{ ...only, value: e.target.value }] })} />
        ) : null}
      </div>
      <Steps steps={automation.steps} name={name} setup={setup} choices={choices} onChange={(steps) => change({ steps })} />
    </div>
  );
}

export function AutomationsEditor({ value, setup, onChange }: { value: Automation[]; setup: SetupDocument; onChange: (value: Automation[]) => void }) {
  const loaded = useAutomationChoices(setup.features.automations);
  const choices = loaded.data ?? { people: [], templates: [], connections: [] };
  const add = (at: string) => {
    const ready = READY[Number(at)];
    let name = ready?.name ?? 'New automation';
    for (let n = 2; value.some((one) => one.name === name); n += 1) name = `${ready?.name ?? 'New automation'} ${n}`;
    onChange([...value, { key: newKey(name, value.map((one) => one.key), 'auto'), name, active: true, trigger: { type: ready?.trigger ?? 'lead_created', to: '' }, when: [], steps: ready?.steps ?? [newStep('task')], activeSince: null }]);
  };
  return (
    <>
      {value.length === 0 ? <p className="text-sm text-muted-foreground">Nothing happens by itself yet.</p> : null}
      <ul className="space-y-4">
        {value.map((one, at) => {
          const change = (next: Automation) => onChange(value.map((other, i) => (i === at ? next : other)));
          const name = one.name || `automation ${at + 1}`;
          return (
            <li key={one.key} className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-3">
                <Input aria-label={`Name of automation ${at + 1}`} className="max-w-sm" value={one.name} maxLength={80} onChange={(e) => change({ ...one, name: e.target.value })} />
                <Switch aria-label={`${name} is on`} checked={one.active} onCheckedChange={(active) => change({ ...one, active })} />
                {isSimple(one) ? <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((other) => other.key !== one.key))}><Trash2 aria-hidden="true" /></Button> : null}
              </div>
              {isSimple(one) ? <Simple automation={one} setup={setup} choices={choices} onChange={change} />
                : <p className="text-sm text-muted-foreground">{TRIGGERS[one.trigger.type]}. SoftDigit set this one up: you can switch it on or off, and ask us to change it.</p>}
            </li>
          );
        })}
      </ul>
      <ChoiceSelect aria-label="Add an automation" className="mt-3 w-full sm:w-80" value="" emptyLabel="Add an automation…" onValueChange={(at) => at && add(at)}
        options={[...READY.map((one, at) => ({ value: String(at), label: one.name })), { value: String(READY.length), label: 'Make my own' }]} />
    </>
  );
}
