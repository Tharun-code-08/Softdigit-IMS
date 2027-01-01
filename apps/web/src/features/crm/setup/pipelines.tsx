import { useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getApiErrorMessage } from '@/lib/api-error';
import { useMergeStage } from '../hooks';
import type { SetupLostReason, SetupPipeline, SetupStage } from '../types';
import { count } from '../words';
import { MOST_STAGES, moved, newKey } from './draft';
import { AddByName, Order, replace } from './parts';

const NO_NEEDS: SetupStage['needs'] = { value: false, expectedOn: false, products: false, quotation: false, approval: false };
const KIND = { OPEN: '', WON: 'the sale is won', LOST: 'the sale is lost' } as const;
const open = (key: string, name: string, chance: number): SetupStage => ({ key, name, kind: 'OPEN', chance, active: true, needs: NO_NEEDS });
const START: SetupStage[] = [open('new', 'New', 10), { ...open('won', 'Won', 100), kind: 'WON' }, { ...open('lost', 'Lost', 0), kind: 'LOST' }];

type Editor = {
  value: SetupPipeline[];
  /** As it is published: deals may stand in these stages, so they are switched off or merged, never removed. */
  live: SetupPipeline[];
  onChange: (value: SetupPipeline[]) => void;
  version: number;
  /** Something on the page is not saved yet. A merge works at once and loads the page anew. */
  unsaved: boolean;
};

export function PipelinesEditor({ value, live, onChange, version, unsaved }: Editor) {
  const [merging, setMerging] = useState<{ pipeline: SetupPipeline; stage: SetupStage } | null>(null);
  return (
    <>
      <ul className="space-y-4">
        {value.map((pipeline, at) => (
          <li key={pipeline.key} className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-3">
              <Input aria-label={`Name of pipeline ${at + 1}`} className="max-w-xs" value={pipeline.name} maxLength={60} onChange={(e) => onChange(replace(value, at, { name: e.target.value }))} />
              {value.length > 1 ? <Switch aria-label={`${pipeline.name} is on`} checked={pipeline.active} onCheckedChange={(active) => onChange(replace(value, at, { active }))} /> : null}
              {live.some((one) => one.key === pipeline.key) ? null : <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${pipeline.name}`} onClick={() => onChange(value.filter((one) => one.key !== pipeline.key))}><Trash2 aria-hidden="true" /></Button>}
            </div>
            <Stages pipeline={pipeline} live={live.find((one) => one.key === pipeline.key)} unsaved={unsaved} onChange={(stages) => onChange(replace(value, at, { stages }))} onMerge={(stage) => setMerging({ pipeline, stage })} />
          </li>
        ))}
      </ul>
      <AddByName label="New way of selling, with its own stages" button="Add pipeline" disabled={value.length >= 10} onAdd={(name) => onChange([...value, { key: newKey(name, value.map((one) => one.key), 'pipeline'), name, active: true, stages: START }])} />
      {merging ? <MergeDialog {...merging} version={version} onClose={() => setMerging(null)} /> : null}
    </>
  );
}

function Stages({ pipeline, live, unsaved, onChange, onMerge }: { pipeline: SetupPipeline; live: SetupPipeline | undefined; unsaved: boolean; onChange: (stages: SetupStage[]) => void; onMerge: (stage: SetupStage) => void }) {
  const { stages } = pipeline;
  // Open stages in their order, then won and lost: a sale ends at the end.
  const opened = stages.filter((one) => one.kind === 'OPEN');
  const closed = stages.filter((one) => one.kind !== 'OPEN');
  const set = (key: string, change: Partial<SetupStage>) => onChange(stages.map((one) => (one.key === key ? { ...one, ...change } : one)));
  const published = (key: string) => live?.stages.some((one) => one.key === key) === true;
  return (
    <>
      <ol className="space-y-2">
        {[...opened, ...closed].map((stage, i) => {
          const name = stage.name || `stage ${i + 1}`;
          const at = opened.indexOf(stage);
          return (
            <li key={stage.key} className="flex flex-wrap items-center gap-2">
              <Input aria-label={`Name of stage ${i + 1} of ${pipeline.name}`} className="max-w-xs" value={stage.name} maxLength={60} onChange={(e) => set(stage.key, { name: e.target.value })} />
              {at >= 0 ? (
                <>
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Input type="number" min={0} max={100} inputMode="numeric" aria-label={`Chance of ${name}, in percent`} className="w-20" value={Number.isNaN(stage.chance) ? '' : stage.chance} onChange={(e) => set(stage.key, { chance: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) })} />% chance
                  </label>
                  <Order name={name} at={at} last={opened.length - 1} onMove={(by) => onChange([...moved(opened, at, by), ...closed])} />
                </>
              ) : <span className="text-sm text-muted-foreground">{KIND[stage.kind]}</span>}
              <Switch aria-label={`${name} is on`} checked={stage.active} onCheckedChange={(active) => set(stage.key, { active })} />
              {published(stage.key)
                ? stages.some((one) => one.key !== stage.key && one.kind === stage.kind && one.active && published(one.key)) ? <Button type="button" size="sm" variant="ghost" aria-label={`Merge ${name} into another stage`} disabled={unsaved} title={unsaved ? 'Save or discard your other changes first' : undefined} onClick={() => onMerge(stage)}>Merge</Button> : null
                : <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={() => onChange(stages.filter((one) => one.key !== stage.key))}><Trash2 aria-hidden="true" /></Button>}
            </li>
          );
        })}
      </ol>
      <AddByName label="New stage" button="Add stage" disabled={stages.length >= MOST_STAGES} onAdd={(name) => onChange([...opened, open(newKey(name, stages.map((one) => one.key), 'stage'), name, 50), ...closed])} />
    </>
  );
}

/** Works at once: the deals of one stage go into another, and the stage goes off. */
function MergeDialog({ pipeline, stage, version, onClose }: { pipeline: SetupPipeline; stage: SetupStage; version: number; onClose: () => void }) {
  const merge = useMergeStage();
  const [into, setInto] = useState('');
  const options = pipeline.stages.filter((one) => one.key !== stage.key && one.kind === stage.kind && one.active).map((one) => ({ value: one.key, label: one.name }));
  const submit = () =>
    merge.mutate({ version, pipelineKey: pipeline.key, from: stage.key, into }, {
      onSuccess: ({ moved: deals }) => { toast.success(deals === 0 ? 'Merged. No deal stood in it' : `Merged. ${count(deals, 'deal')} moved`); onClose(); },
    });
  return (
    <Dialog open onOpenChange={(shown) => { if (!shown) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Merge "{stage.name}" into another stage</DialogTitle>
          <DialogDescription>Its deals move to the stage you choose, each with a line in its history, and "{stage.name}" goes off. Nothing else happens to them. You can take it back under Earlier versions.</DialogDescription>
        </DialogHeader>
        <ChoiceSelect aria-label="Merge into" value={into} emptyLabel="Choose a stage" onValueChange={setInto} options={options} />
        <FormErrorBanner message={merge.error ? getApiErrorMessage(merge.error, 'Could not merge the stages') : ''} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={!into} loading={merge.isPending} onClick={submit}>Merge</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LostReasonsEditor({ value, live, onChange }: { value: SetupLostReason[]; live: readonly string[]; onChange: (value: SetupLostReason[]) => void }) {
  return (
    <>
      <ul className="space-y-2">
        {value.map((one, i) => (
          <li key={one.key} className="flex items-center gap-3">
            <Input aria-label={`Name of reason ${i + 1}`} className="max-w-xs" value={one.name} maxLength={60} onChange={(e) => onChange(replace(value, i, { name: e.target.value }))} />
            <Order name={one.name || `reason ${i + 1}`} at={i} last={value.length - 1} onMove={(by) => onChange(moved(value, i, by))} />
            <Switch aria-label={`${one.name} is on`} checked={one.active} onCheckedChange={(active) => onChange(replace(value, i, { active }))} />
            {live.includes(one.key) ? null : <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${one.name}`} onClick={() => onChange(value.filter((other) => other.key !== one.key))}><Trash2 aria-hidden="true" /></Button>}
          </li>
        ))}
      </ul>
      <AddByName label="New reason" button="Add reason" disabled={value.length >= 30} onAdd={(name) => onChange([...value, { key: newKey(name, value.map((one) => one.key), 'reason'), name, active: true }])} />
    </>
  );
}
