import { buttonClass } from '@/components/ui/button';
import { Select } from '@/components/ui/Select';
import type { CrmDealRule, CrmPipeline } from '@/lib/crm-setup-api';
import { MOST, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { inputClass, RemoveButton } from './parts';

/** Where somebody can be asked: not before the stage a deal starts in, and not before a lost one. */
const askable = (pipelines: CrmPipeline[]) =>
  pipelines.flatMap((pipeline) => {
    const first = pipeline.stages.find((one) => one.active && one.kind === 'OPEN')?.key;
    return pipeline.stages.filter((one) => one.kind !== 'LOST' && one.key !== first).map((one) => ({ ref: `${pipeline.key}:${one.key}`, name: `${pipeline.name}: ${one.name}` }));
  });

/** Deals that need a yes by what they are, beside the stages that always ask. Everybody named by a rule that fits is asked, one after the other. */
export function DealRules({ rules, pipelines, people, onChange }: { rules: CrmDealRule[]; pipelines: CrmPipeline[]; people: { id: string; name: string }[]; onChange: (rules: CrmDealRule[]) => void }) {
  const stages = askable(pipelines);
  return (
    <>
      <h3 className="mb-1 mt-6 text-sm font-semibold text-slate-900">Which deals need an approval?</h3>
      {rules.length === 0 && <p className="text-sm text-slate-500">None by their worth or discount.</p>}
      <ol className="space-y-2">
        {rules.map((rule, i) => {
          const name = `approval rule ${i + 1}`;
          const change = (patch: Partial<CrmDealRule>) => onChange(replacedAt(rules, i, { ...rule, ...patch }));
          const who = (at: number, empty: string) => (
            <Select aria-label={`${at === 0 ? 'First' : 'Second'} approver of ${name}`} value={rule.approverIds[at] ?? ''} className="w-full sm:w-48"
              onChange={(event) => change({ approverIds: (at === 0 ? [event.target.value, ...rule.approverIds.slice(1)] : [rule.approverIds[0]!, event.target.value]).filter(Boolean) })}>
              <option value="">{empty}</option>
              {rule.approverIds[at] && !people.some((one) => one.id === rule.approverIds[at]) && <option value={rule.approverIds[at]}>Somebody who cannot work leads any more</option>}
              {people.filter((one) => !rule.approverIds.some((id, other) => id === one.id && other !== at)).map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Select>
          );
          return (
            <li key={i} className="rounded-md border border-slate-200 bg-white p-2.5">
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                <Select aria-label={`What ${name} looks at`} value={rule.by} onChange={(event) => change({ by: event.target.value as CrmDealRule['by'] })} className="w-64">
                  <option value="amount">Worth at least (₹)</option>
                  <option value="discount">Below the normal price by at least (%)</option>
                </Select>
                <input type="number" min={0} aria-label={`Limit of ${name}`} value={Number.isNaN(rule.from) ? '' : rule.from} onChange={(event) => change({ from: event.target.value === '' ? Number.NaN : Number(event.target.value) })} className={`${inputClass} !w-28`} />
                {who(0, 'Who approves?')}
                {rule.approverIds[0] && who(1, 'Nobody after that')}
                <RemoveButton name={name} onClick={() => onChange(removedAt(rules, i))} />
              </div>
              <fieldset className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <legend className="sr-only">Stages of {name}</legend>
                <span aria-hidden="true" className="text-slate-500">Before (none ticked: before it is won):</span>
                {stages.map((stage) => (
                  <label key={stage.ref} className="flex items-center gap-1">
                    <input type="checkbox" checked={rule.stages.includes(stage.ref)} onChange={(event) => change({ stages: event.target.checked ? [...rule.stages, stage.ref] : rule.stages.filter((one) => one !== stage.ref) })} />
                    {stage.name}
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {rules.length < MOST.dealRules && (
        <button type="button" onClick={() => onChange([...rules, { by: 'amount', from: Number.NaN, stages: [], approverIds: [] }])} className={buttonClass('secondary', 'sm', 'mt-2')}>
          Add an approval rule
        </button>
      )}
    </>
  );
}
