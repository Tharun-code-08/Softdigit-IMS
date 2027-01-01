import { ChoiceSelect, type Choice } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAutomationChoices } from '../hooks';
import type { Automation, SetupDocument, TriggerType } from '../types';
import { Conditions, type Context } from './automation-conditions';
import { Steps } from './automation-steps';
import { DATES, READY, TRIGGERS, callsOut, newStep } from './automation-words';
import { newKey } from './draft';

/** Which status, stage or date of the trigger is meant. Nothing for the others. */
function whichOf(type: TriggerType, setup: SetupDocument): { options: Choice[]; empty: string } | null {
  if (type === 'status_changed') return { options: setup.statuses.filter((one) => one.active).map((one) => ({ value: one.key, label: `to ${one.name}` })), empty: 'to any status' };
  if (type === 'date_reached') return { options: Object.entries(DATES).map(([value, label]) => ({ value, label })), empty: 'Choose which date…' };
  if (type !== 'deal_stage') return null;
  const pipelines = setup.pipelines.filter((one) => one.active);
  // Two pipelines may have a stage of one key; it means both, and stands here once.
  const stages = new Map(pipelines.flatMap((pipeline) => pipeline.stages.filter((one) => one.active).map((one) => [one.key, `to ${one.name}${pipelines.length > 1 ? ` (${pipeline.name})` : ''}`] as const)).reverse());
  return { options: [...stages].reverse().map(([value, label]) => ({ value, label })), empty: 'to any stage' };
}

/** When this, for these leads: then that. */
function Form({ automation, onChange, ...context }: Context & { automation: Automation; onChange: (automation: Automation) => void }) {
  const { setup } = context;
  const change = (patch: Partial<Automation>) => onChange({ ...automation, ...patch });
  const name = automation.name || 'the automation';
  const which = whichOf(automation.trigger.type, setup);
  const triggers = (Object.keys(TRIGGERS) as TriggerType[]).filter((one) => automation.trigger.type === one || (one === 'deal_stage' ? setup.features.deals : one !== 'by_hand' || setup.features.series));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-12 text-sm font-medium">When</span>
        <ChoiceSelect aria-label={`When ${name} starts`} className="w-full sm:w-72" value={automation.trigger.type} onValueChange={(type) => change({ trigger: { type: type as TriggerType, to: type === 'date_reached' ? 'needed_by' : '' } })} options={triggers.map((value) => ({ value, label: TRIGGERS[value] }))} />
        {which ? <ChoiceSelect aria-label={`What starts ${name} exactly`} className="w-full sm:w-56" value={automation.trigger.to} emptyLabel={which.empty} onValueChange={(to) => change({ trigger: { ...automation.trigger, to } })} options={which.options} /> : null}
      </div>
      <Conditions conditions={automation.when} name={name} onChange={(when) => change({ when })} {...context} />
      <Steps steps={automation.steps} name={name} onChange={(steps) => change({ steps })} {...context} />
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
          const theirs = callsOut(one);
          return (
            <li key={one.key} className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-3">
                <Input aria-label={`Name of automation ${at + 1}`} className="max-w-sm" value={one.name} maxLength={80} onChange={(e) => change({ ...one, name: e.target.value })} />
                <Switch aria-label={`${name} is on`} checked={one.active} onCheckedChange={(active) => change({ ...one, active })} />
                {theirs ? null : <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((other) => other.key !== one.key))}><Trash2 aria-hidden="true" /></Button>}
              </div>
              {theirs
                ? <p className="text-sm text-muted-foreground">{TRIGGERS[one.trigger.type]}. It calls another system, so SoftDigit set it up: you can switch it on or off, and ask us to change it.</p>
                : <Form automation={one} setup={setup} choices={choices} onChange={change} />}
            </li>
          );
        })}
      </ul>
      <ChoiceSelect aria-label="Add an automation" className="mt-3 w-full sm:w-80" value="" emptyLabel="Add an automation…" onValueChange={(at) => at && add(at)}
        options={[...READY.map((one, at) => ({ value: String(at), label: one.name })), { value: String(READY.length), label: 'Make my own' }]} />
    </>
  );
}
