import type { CrmPipeline, CrmStage } from '@/lib/crm-setup-api';
import { keyFromName, MOST, moved, NAME_LENGTH, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { AddByName, inputClass, MoveButtons, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

const KIND = { OPEN: 'Being worked on', WON: 'The sale is won', LOST: 'The sale is lost' } as const;

/** The pipelines with their stages, and why a sale can be lost. What deals may use is switched off, never removed. */
export function StagesEditor({ setup, live, change }: EditorProps) {
  const { pipelines, lostReasons } = setup;
  return (
    <>
      {pipelines.map((pipeline, i) => (
        <Pipeline key={pipeline.key} pipeline={pipeline} live={live.pipelines.find((one) => one.key === pipeline.key)} onChange={(next) => change('pipelines', replacedAt(pipelines, i, next))}
          onRemove={() => change('pipelines', removedAt(pipelines, i))} />
      ))}
      <AddByName
        label="New pipeline"
        button="Add a pipeline"
        existing={pipelines.map((one) => one.name)}
        full={pipelines.length >= MOST.pipelines}
        onAdd={(name) => change('pipelines', [...pipelines, {
          key: keyFromName(name, pipelines.map((one) => one.key), 'pipeline'), name, active: true,
          stages: [{ key: 'new', name: 'New', kind: 'OPEN', chance: 10, active: true }, { key: 'won', name: 'Won', kind: 'WON', chance: 100, active: true }, { key: 'lost', name: 'Lost', kind: 'LOST', chance: 0, active: true }],
        }])}
      />

      <h3 className="mb-1 mt-6 text-sm font-semibold text-slate-900">Why can a sale be lost?</h3>
      <Rows>
        {lostReasons.map((reason, i) => (
          <Row key={reason.key} title={<input aria-label={`Name of reason ${i + 1}`} value={reason.name} maxLength={NAME_LENGTH} onChange={(e) => change('lostReasons', replacedAt(lostReasons, i, { ...reason, name: e.target.value }))} className={inputClass} />}>
            {!live.lostReasons.some((one) => one.key === reason.key) && <RemoveButton name={reason.name} onClick={() => change('lostReasons', removedAt(lostReasons, i))} />}
            <Switch on={reason.active} label={reason.name || `Reason ${i + 1}`} onChange={(active) => change('lostReasons', replacedAt(lostReasons, i, { ...reason, active }))} />
          </Row>
        ))}
      </Rows>
      <AddByName
        label="New reason"
        button="Add a reason"
        existing={lostReasons.map((one) => one.name)}
        full={lostReasons.length >= MOST.lostReasons}
        onAdd={(name) => change('lostReasons', [...lostReasons, { key: keyFromName(name, lostReasons.map((one) => one.key), 'reason'), name, active: true }])}
      />
    </>
  );
}

function Pipeline({ pipeline, live, onChange, onRemove }: { pipeline: CrmPipeline; live: CrmPipeline | undefined; onChange: (next: CrmPipeline) => void; onRemove: () => void }) {
  const { stages } = pipeline;
  const set = (next: CrmStage[]) => onChange({ ...pipeline, stages: next });
  /** A new stage is an open one, placed before the sale is won. */
  const add = (name: string) => {
    const at = stages.findIndex((one) => one.kind !== 'OPEN');
    const stage: CrmStage = { key: keyFromName(name, stages.map((one) => one.key), 'stage'), name, kind: 'OPEN', chance: 50, active: true };
    set(at < 0 ? [...stages, stage] : [...stages.slice(0, at), stage, ...stages.slice(at)]);
  };
  return (
    <section aria-label={pipeline.name || 'Pipeline'} className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Name of the pipeline" value={pipeline.name} maxLength={NAME_LENGTH} onChange={(e) => onChange({ ...pipeline, name: e.target.value })} className={`${inputClass} max-w-64 font-semibold`} />
        {!live && <RemoveButton name={pipeline.name} onClick={onRemove} />}
        <Switch on={pipeline.active} label={`Pipeline ${pipeline.name}`} onChange={(active) => onChange({ ...pipeline, active })} />
      </div>
      <Rows>
        {stages.map((stage, i) => {
          const name = stage.name || `Stage ${i + 1}`;
          return (
            <Row key={stage.key} title={<input aria-label={`Name of stage ${i + 1}`} value={stage.name} maxLength={NAME_LENGTH} onChange={(e) => set(replacedAt(stages, i, { ...stage, name: e.target.value }))} className={inputClass} />} note={KIND[stage.kind]}>
              {stage.kind === 'OPEN' && (
                <label className="flex items-center gap-1 text-xs text-slate-500">
                  Chance
                  <input type="number" min={0} max={100} aria-label={`Chance of ${name}, in percent`} value={Number.isNaN(stage.chance) ? '' : stage.chance} onChange={(e) => set(replacedAt(stages, i, { ...stage, chance: e.target.value === '' ? Number.NaN : Number(e.target.value) }))} className={`${inputClass} w-20`} />
                  %
                </label>
              )}
              {!live?.stages.some((one) => one.key === stage.key) && <RemoveButton name={name} onClick={() => set(removedAt(stages, i))} />}
              <MoveButtons name={name} first={i === 0} last={i === stages.length - 1} onMove={(by) => set(moved(stages, i, by))} />
              <Switch on={stage.active} label={name} onChange={(active) => set(replacedAt(stages, i, { ...stage, active }))} />
            </Row>
          );
        })}
      </Rows>
      <AddByName label="New stage" button="Add a stage" existing={stages.map((one) => one.name)} full={stages.length >= MOST.stages} onAdd={add} />
    </section>
  );
}
