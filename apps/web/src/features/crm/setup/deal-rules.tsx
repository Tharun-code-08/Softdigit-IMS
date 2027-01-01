import { CheckList } from '@/components/shared/check-list';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Plus, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import type { DealRule, Named, SetupPipeline } from '../types';
import { stagesToAsk } from './deal-rule-problem';
import { replace } from './parts';

const BY = [{ value: 'amount', label: 'is worth at least (₹)' }, { value: 'discount', label: 'is below the normal price by at least (%)' }] as const;

/** Which deals need a yes, and whose. Several rules can fit one deal: then everybody they name is asked. */
export function DealRulesEditor({ value, onChange, pipelines, people }: { value: DealRule[]; onChange: (value: DealRule[]) => void; pipelines: SetupPipeline[]; people: Named[] }) {
  const stages = stagesToAsk(pipelines);
  const choices = (rule: DealRule, at: number) => [...people, ...(rule.approverIds[at] && !people.some((one) => one.id === rule.approverIds[at]) ? [{ id: rule.approverIds[at]!, name: 'Somebody not in this list' }] : [])]
    .filter((one) => !rule.approverIds.some((id, other) => id === one.id && other !== at)).map((one) => ({ value: one.id, label: one.name }));
  return (
    <>
      {value.length === 0 ? <p className="text-sm text-muted-foreground">No rules yet. Staff win a deal by themselves.</p> : null}
      <ol className="space-y-3">
        {value.map((rule, i) => {
          const name = `approval rule ${i + 1}`;
          const change = (part: Partial<DealRule>) => onChange(replace(value, i, part));
          return (
            <li key={i} className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>A deal that</span>
                <ChoiceSelect aria-label={`What ${name} looks at`} className="w-full sm:w-72" value={rule.by} onValueChange={(by) => change({ by: by as DealRule['by'] })} options={[...BY]} />
                <Input type="number" min={0} inputMode="decimal" aria-label={`Limit of ${name}`} className="w-28" value={Number.isNaN(rule.from) ? '' : rule.from} onChange={(e) => change({ from: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) })} />
                <Button type="button" variant="ghost" size="icon" className="ml-auto" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((_, at) => at !== i))}><Trash2 aria-hidden="true" /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>needs a yes from</span>
                <ChoiceSelect aria-label={`First approver of ${name}`} className="w-full sm:w-56" value={rule.approverIds[0] ?? ''} emptyLabel="Choose a person" onValueChange={(id) => change({ approverIds: [id, ...rule.approverIds.slice(1)].filter(Boolean) })} options={choices(rule, 0)} />
                {rule.approverIds[0] ? <><span>and then</span><ChoiceSelect aria-label={`Second approver of ${name}`} className="w-full sm:w-56" value={rule.approverIds[1] ?? ''} emptyLabel="nobody else" onValueChange={(id) => change({ approverIds: [rule.approverIds[0]!, ...(id ? [id] : [])] })} options={choices(rule, 1)} /></> : null}
              </div>
              <CheckList label={`Stages of ${name}`} caption="before it comes into (none ticked: before it is won)" options={stages} chosen={rule.stages} onChange={(chosen) => change({ stages: chosen })} />
            </li>
          );
        })}
      </ol>
      <Button type="button" variant="outline" className="mt-3" disabled={value.length >= 20} onClick={() => onChange([...value, { by: 'amount', from: Number.NaN, stages: [], approverIds: [] }])}><Plus aria-hidden="true" /> Add a rule</Button>
    </>
  );
}
