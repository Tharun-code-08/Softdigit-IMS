import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { Select } from '@/components/ui/Select';
import { automationOf, DATES, READY, TRIGGERS } from '@/lib/crm-automation-words';
import { crmSetupApi, type AutomationSample, type CrmAutomation, type CrmSetup, type CrmTriggerType, type CrmWorkingHours } from '@/lib/crm-setup-api';
import { keyFromName, MOST, NAME_LENGTH, peopleOf, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { ConditionList } from './ConditionList';
import { inputClass, RemoveButton, Switch, type EditorProps } from './parts';
import { StepList, type Choices } from './StepList';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What the trigger must change to, or which date is meant. */
function TriggerTo({ automation, setup, onChange }: { automation: CrmAutomation; setup: CrmSetup; onChange: (to: string) => void }) {
  const { type, to } = automation.trigger;
  const options: [string, string][] =
    type === 'status_changed' ? setup.statuses.map((one) => [one.key, one.name])
    : type === 'deal_stage' ? setup.pipelines.flatMap((pipeline) => pipeline.stages.map((one): [string, string] => [one.key, `${pipeline.name}: ${one.name}`]))
    : type === 'date_reached' ? Object.entries(DATES)
    : [];
  if (options.length === 0) return null;
  return (
    <Select aria-label={`${automation.name}: which`} value={to} onChange={(event) => onChange(event.target.value)} className="w-full sm:w-64">
      <option value="">{type === 'date_reached' ? 'Choose a date' : 'Any'}</option>
      {options.map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </Select>
  );
}

/** What this automation would do for a made-up lead, saved or not. */
function TryIt({ companyId, setup, automation, people }: { companyId: string; setup: CrmSetup; automation: CrmAutomation; people: Choices['people'] }) {
  const [sample, setSample] = useState<AutomationSample>({ source: setup.sources[0]?.key ?? '', status: 'new', temperature: '', city: '', product_group: '', budget: null, owner: '', label: [], replied: false });
  const trial = useMutation({
    mutationFn: async (tried: { setup: CrmSetup; sample: AutomationSample }) => ({ ...tried, result: await crmSetupApi.tryAutomation(companyId, tried.setup, automation.key, tried.sample) }),
  });
  // An answer belongs to what was asked: after a change it is no longer shown.
  const result = trial.data?.setup === setup && trial.data.sample === sample ? trial.data.result : null;
  const change = (patch: Partial<AutomationSample>) => setSample({ ...sample, ...patch });
  return (
    <details className="mt-3 rounded-md bg-slate-50 p-2.5">
      <summary className="cursor-pointer text-sm font-medium text-slate-900">Try it on a made-up lead</summary>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select aria-label={`${automation.name}: sample source`} value={sample.source} onChange={(event) => change({ source: event.target.value })} className="w-40">
          {setup.sources.map((one) => (
            <option key={one.key} value={one.key}>
              {one.name}
            </option>
          ))}
        </Select>
        <input aria-label={`${automation.name}: sample city`} placeholder="City" value={sample.city} maxLength={80} onChange={(event) => change({ city: event.target.value })} className={`${inputClass} !w-32`} />
        <input type="number" min={0} aria-label={`${automation.name}: sample budget`} placeholder="Budget" value={sample.budget ?? ''} onChange={(event) => change({ budget: event.target.value === '' ? null : Number(event.target.value) })} className={`${inputClass} !w-28`} />
        <Select aria-label={`${automation.name}: sample status`} value={sample.status} onChange={(event) => change({ status: event.target.value })} className="w-40">
          {setup.statuses.map((one) => (
            <option key={one.key} value={one.key}>
              {one.name}
            </option>
          ))}
        </Select>
        <Select aria-label={`${automation.name}: sample temperature`} value={sample.temperature} onChange={(event) => change({ temperature: event.target.value })} className="w-32">
          <option value="">Not scored</option>
          <option value="HOT">Hot</option>
          <option value="WARM">Warm</option>
          <option value="COLD">Cold</option>
        </Select>
        <Select aria-label={`${automation.name}: sample owner`} value={sample.owner} onChange={(event) => change({ owner: event.target.value })} className="w-40">
          <option value="">No owner</option>
          {people.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </Select>
        <input aria-label={`${automation.name}: sample product group`} placeholder="Product group" value={sample.product_group} maxLength={100} onChange={(event) => change({ product_group: event.target.value })} className={`${inputClass} !w-36`} />
        <input aria-label={`${automation.name}: sample label`} placeholder="Label" value={sample.label[0] ?? ''} maxLength={40} onChange={(event) => change({ label: event.target.value ? [event.target.value] : [] })} className={`${inputClass} !w-28`} />
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={sample.replied} onChange={(event) => change({ replied: event.target.checked })} />
          They answered
        </label>
        <button type="button" disabled={trial.isPending} onClick={() => trial.mutate({ setup, sample })} className={buttonClass('secondary', 'sm')}>
          Show what happens
        </button>
      </div>
      {trial.isError && <InlineError error={trial.error} />}
      {result && (
        <div role="status" className="mt-2 text-sm text-slate-700">
          {!result.starts && <p className="font-medium">It would not start for this lead.</p>}
          {result.because.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <ol className="ml-5 list-decimal">
            {result.steps.map((line, at) => (
              <li key={at}>{line}</li>
            ))}
          </ol>
          <p className="mt-1 text-xs text-slate-500">Nothing was saved or sent.</p>
        </div>
      )}
    </details>
  );
}

function Automation({ companyId, automation, setup, choices, onChange, onRemove }: { companyId: string; automation: CrmAutomation; setup: CrmSetup; choices: Choices; onChange: (automation: CrmAutomation) => void; onRemove: () => void }) {
  const change = (patch: Partial<CrmAutomation>) => onChange({ ...automation, ...patch });
  const name = automation.name || 'Automation';
  return (
    <section aria-label={name} className="mt-4 rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={`Name of ${name}`} value={automation.name} maxLength={80} onChange={(event) => change({ name: event.target.value })} className={`${inputClass} flex-1`} />
        <RemoveButton name={name} onClick={onRemove} />
        <Switch on={automation.active} label={`${name} is on`} onChange={(active) => change({ active })} />
      </div>
      <p className="mb-1 mt-3 text-xs font-semibold uppercase text-slate-500">When</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={`${name}: when`} value={automation.trigger.type} onChange={(event) => change({ trigger: { type: event.target.value as CrmTriggerType, to: '' } })} className="w-full sm:w-72">
          {(Object.keys(TRIGGERS) as CrmTriggerType[]).map((type) => (
            <option key={type} value={type}>
              {TRIGGERS[type]}
            </option>
          ))}
        </Select>
        <TriggerTo automation={automation} setup={setup} onChange={(to) => change({ trigger: { ...automation.trigger, to } })} />
      </div>
      <div className="mt-2 space-y-2">
        <ConditionList conditions={automation.when} name={name} setup={setup} choices={choices} onChange={(when) => change({ when })} />
      </div>
      <p className="mb-1 mt-3 text-xs font-semibold uppercase text-slate-500">Then</p>
      <StepList steps={automation.steps} name={name} depth={1} setup={setup} choices={choices} onChange={(steps) => change({ steps })} />
      <TryIt companyId={companyId} setup={setup} automation={automation} people={choices.people} />
    </section>
  );
}

/** Said in words, drawn by the AI, checked by a person: it arrives switched off and unsaved. */
function Describe({ companyId, setup, onDraft }: { companyId: string; setup: CrmSetup; onDraft: (automation: CrmAutomation) => void }) {
  const [words, setWords] = useState('');
  const draft = useMutation({
    mutationFn: () => crmSetupApi.draftAutomation(companyId, setup, words.trim()),
    onSuccess: ({ automation }) => {
      if (!automation) return;
      onDraft(automation);
      setWords('');
    },
  });
  return (
    <div className="mt-4">
      <p className="mb-1 text-sm font-medium text-slate-900">Or say it in words</p>
      <textarea aria-label="Describe an automation in words" placeholder="When a new lead from Instagram arrives, give it to the right person and remind them after two hours" rows={2} maxLength={1000} value={words} onChange={(event) => setWords(event.target.value)} className={inputClass} />
      <button type="button" disabled={draft.isPending || words.trim().length < 10} onClick={() => draft.mutate()} className={`mt-2 ${buttonClass('secondary', 'sm')}`}>
        {draft.isPending ? 'Drafting…' : 'Draft it with AI'}
      </button>
      {draft.isError && <InlineError error={draft.error} />}
      {draft.data && (
        <p role="status" className="mt-2 text-sm text-slate-700">
          {draft.data.automation ? `Drafted “${draft.data.automation.name}”, switched off. Check every step before you switch it on.` : draft.data.reason}
        </p>
      )}
    </div>
  );
}

function WorkingHours({ hours, onChange }: { hours: CrmWorkingHours; onChange: (hours: CrmWorkingHours) => void }) {
  const [holidays, setHolidays] = useState(hours.holidays.join(', '));
  return (
    <>
      <h3 className="mb-1 mt-6 text-sm font-semibold text-slate-900">When does the company work?</h3>
      <p className="mb-2 text-sm text-slate-500">A step marked “working hours only” goes on inside these.</p>
      <div className="flex flex-wrap items-center gap-3">
        {DAYS.map((day, at) => (
          <label key={day} className="flex items-center gap-1 text-sm text-slate-700">
            <input type="checkbox" checked={hours.days.includes(at)} onChange={(event) => onChange({ ...hours, days: event.target.checked ? [...hours.days, at].sort() : hours.days.filter((one) => one !== at) })} />
            {day}
          </label>
        ))}
        <input type="time" aria-label="Work starts" value={hours.from} onChange={(event) => onChange({ ...hours, from: event.target.value })} className={`${inputClass} !w-32`} />
        <span className="text-sm text-slate-500">to</span>
        <input type="time" aria-label="Work ends" value={hours.to} onChange={(event) => onChange({ ...hours, to: event.target.value })} className={`${inputClass} !w-32`} />
      </div>
      <label className="mt-3 block text-sm font-medium text-slate-900">
        Holidays
        <input
          value={holidays}
          placeholder="2027-01-26, 2027-08-15"
          onChange={(event) => {
            setHolidays(event.target.value);
            onChange({ ...hours, holidays: event.target.value.split(',').map((one) => one.trim()).filter((one) => /^\d{4}-\d{2}-\d{2}$/.test(one)) });
          }}
          className={`${inputClass} mt-1`}
        />
      </label>
    </>
  );
}

/** What the program does by itself for this customer: when, for which leads, and the steps. */
export function AutomationsEditor({ companyId, setup, shops, templates, connections, emailTemplates, change }: EditorProps) {
  const { automations } = setup;
  const choices: Choices = { people: peopleOf(shops), templates, connections, emailTemplates };
  const add = (at: number) => {
    const ready = READY[at] ?? null;
    const taken = automations.map((one) => one.name);
    let name = ready?.name ?? 'New automation';
    for (let n = 2; taken.includes(name); n += 1) name = `${ready?.name ?? 'New automation'} ${n}`;
    change('automations', [...automations, automationOf(keyFromName(name.slice(0, NAME_LENGTH), automations.map((one) => one.key), 'auto'), ready, name)]);
  };
  return (
    <>
      {!setup.features.automations && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Automations are switched off for this customer. Nothing below runs until you switch the feature on.</p>}
      {automations.length === 0 && <p className="text-sm text-slate-500">There is none yet.</p>}
      {automations.map((automation, at) => (
        <Automation key={automation.key} companyId={companyId} automation={automation} setup={setup} choices={choices}
          onChange={(next) => change('automations', replacedAt(automations, at, next))} onRemove={() => change('automations', removedAt(automations, at))} />
      ))}
      {automations.length < MOST.automations && (
        <Select aria-label="Add an automation" value="" onChange={(event) => event.target.value !== '' && add(Number(event.target.value))} className="mt-4 w-full sm:w-80">
          <option value="">Add an automation…</option>
          <option value={READY.length}>Empty</option>
          {READY.map((one, at) => (
            <option key={one.name} value={at}>
              {one.name}
            </option>
          ))}
        </Select>
      )}
      {automations.length < MOST.automations && (
        <Describe companyId={companyId} setup={setup} onDraft={(drawn) => change('automations', [...automations, { ...drawn, key: keyFromName(drawn.name, automations.map((one) => one.key), 'auto'), active: false }])} />
      )}
      <WorkingHours hours={setup.workingHours} onChange={(hours) => change('workingHours', hours)} />
    </>
  );
}
