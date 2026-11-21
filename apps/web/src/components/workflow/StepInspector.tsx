import { useEffect, useId, useState, type ReactNode } from 'react';
import type { WorkflowCatalog, WorkflowGraphDef, WorkflowNodeDef } from '@/api/workflow-engine';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertTriangle, Plus, Trash2, X } from '@/components/ui/icons';
import {
  ACTION_CHOICES,
  ADDABLE_KINDS,
  CHANNELS,
  CONDITION_CHOICES,
  FINISH_REASONS,
  STEP_KINDS,
  TEAM_ROLES,
  TONES,
  connectionProblem,
  insertProblem,
  nextOf,
  nodeOf,
  outEdges,
  roleLabel,
  runOrder,
  stepSummary,
  stepTitle,
  type Problem,
  type StepKind,
} from './workflow-graph';

export const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

export interface StepInspectorProps {
  def: WorkflowGraphDef;
  step: WorkflowNodeDef;
  catalog?: WorkflowCatalog;
  problems: Problem[];
  onUpdate: (change: (node: WorkflowNodeDef) => WorkflowNodeDef) => void;
  /** Lead this step to `to` (null: to nothing); `when` picks a Check's branch. */
  onConnect: (to: string | null, when?: boolean) => void;
  /** Add a step of `kind` right after this one; `init` adjusts its settings. */
  onInsertAfter: (kind: StepKind, when?: boolean, init?: (node: WorkflowNodeDef) => WorkflowNodeDef) => void;
  onRemove: () => void;
  onClose: () => void;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs font-medium">{label}</label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const withParam = (params: Record<string, unknown> | undefined, name: string, value: unknown) => {
  const next = { ...(params ?? {}) };
  if (value === undefined || value === '') delete next[name];
  else next[name] = value;
  return next;
};

/** A number box that lets people clear it while typing; `onValue` gets undefined for empty. */
function NumberInput({ id, value, onValue, min = 0, step }: { id: string; value: number | undefined; onValue: (n: number | undefined) => void; min?: number; step?: number }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText((current) => (Number(current) === value && current !== '' ? current : value === undefined ? '' : String(value)));
  }, [value]);
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={min}
      step={step}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = e.target.value === '' ? undefined : Number(e.target.value);
        onValue(n !== undefined && Number.isFinite(n) && n >= min ? n : undefined);
      }}
    />
  );
}

function WaitSettings({ step, onUpdate }: Pick<StepInspectorProps, 'step' | 'onUpdate'>) {
  const hours = step.waitHours;
  const [unit, setUnit] = useState<'days' | 'hours'>(hours !== undefined && hours % 24 !== 0 ? 'hours' : 'days');
  const amount = hours === undefined ? undefined : unit === 'days' ? hours / 24 : hours;
  const set = (n: number | undefined, u = unit) => onUpdate((node) => ({ ...node, waitHours: n === undefined ? undefined : Math.round(u === 'days' ? n * 24 : n) }));
  return (
    <Field label="How long to wait" hint="The next step happens after this much time.">
      {(id) => (
        <div className="flex gap-2">
          <NumberInput id={id} value={amount} step={unit === 'days' ? 0.5 : 1} onValue={(n) => set(n)} />
          <select
            aria-label="Unit"
            className={selectClass}
            value={unit}
            onChange={(e) => {
              const u = e.target.value as 'days' | 'hours';
              setUnit(u);
              if (amount !== undefined) set(amount, u);
            }}
          >
            <option value="days">days</option>
            <option value="hours">hours</option>
          </select>
        </div>
      )}
    </Field>
  );
}

function ActionSettings({ step, catalog, onUpdate }: Pick<StepInspectorProps, 'step' | 'catalog' | 'onUpdate'>) {
  const action = step.action ?? { type: '' };
  const known = ACTION_CHOICES.some((c) => c.value === action.type);
  const other = catalog?.actions.find((a) => a.type === action.type);
  const setType = (type: string) =>
    onUpdate((node) => ({
      ...node,
      action:
        type === 'notify.customer'
          ? { type, channel: 'AUTO', tone: 'reminder' }
          : type === 'approval'
            ? { type, params: { approverRole: 'OWNER' } }
            : { type, params: {} },
    }));
  const setParam = (name: string, value: unknown) => onUpdate((node) => ({ ...node, action: { ...action, params: withParam(action.params, name, value) } }));
  return (
    <>
      <Field label="What should happen?">
        {(id) => (
          <select id={id} className={selectClass} value={action.type} onChange={(e) => setType(e.target.value)}>
            {!known && <option value={action.type}>{other?.description || action.type || 'Choose…'}</option>}
            {ACTION_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        )}
      </Field>
      {action.type === 'notify.customer' && (
        <>
          <Field label="Kind of message" hint="Softer messages first, firmer ones later works best.">
            {(id) => (
              <select id={id} className={selectClass} value={action.tone ?? 'reminder'} onChange={(e) => onUpdate((node) => ({ ...node, action: { ...action, tone: e.target.value } }))}>
                {TONES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            )}
          </Field>
          <Field label="Send it by" hint="Only on channels the customer has agreed to.">
            {(id) => (
              <select id={id} className={selectClass} value={action.channel ?? 'AUTO'} onChange={(e) => onUpdate((node) => ({ ...node, action: { ...action, channel: e.target.value } }))}>
                {!CHANNELS.some((c) => c.value === (action.channel ?? 'AUTO')) && <option value={action.channel}>{action.channel}</option>}
                {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            )}
          </Field>
        </>
      )}
      {action.type === 'approval' && (
        <>
          <Field label="Who decides?" hint="They get a request to approve or decline.">
            {(id) => (
              <select id={id} className={selectClass} value={String(action.params?.approverRole ?? 'OWNER')} onChange={(e) => setParam('approverRole', e.target.value)}>
                {TEAM_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            )}
          </Field>
          <Field label="What are they asked? (optional)">
            {(id) => <Input id={id} value={String(action.params?.description ?? '')} placeholder="For example: Send this to a collection agency?" onChange={(e) => setParam('description', e.target.value)} />}
          </Field>
        </>
      )}
      {action.type === 'webhook' && (
        <>
          <Field label="Saved connection" hint="The name of a connection set up under Integrations.">
            {(id) => <Input id={id} value={String(action.params?.connection ?? '')} onChange={(e) => onUpdate((node) => ({ ...node, action: { ...action, params: withParam(withParam(action.params, 'url', undefined), 'connection', e.target.value) } }))} />}
          </Field>
          <Field label="…or a web address" hint="An https:// address your administrator has allowed.">
            {(id) => <Input id={id} value={String(action.params?.url ?? '')} placeholder="https://" onChange={(e) => onUpdate((node) => ({ ...node, action: { ...action, params: withParam(withParam(action.params, 'connection', undefined), 'url', e.target.value) } }))} />}
          </Field>
        </>
      )}
      {!known && action.type && (
        <p className="text-xs text-muted-foreground">{other?.executable === false ? 'This action is not available yet, so this step does nothing for now. ' : ''}Its other settings stay as they are.</p>
      )}
    </>
  );
}

function CheckSettings({ step, catalog, onUpdate }: Pick<StepInspectorProps, 'step' | 'catalog' | 'onUpdate'>) {
  const condition = step.condition ?? { type: '' };
  const choice = CONDITION_CHOICES.find((c) => c.value === condition.type);
  const described = catalog?.conditions.find((c) => c.type === condition.type)?.description;
  return (
    <>
      <Field label="What should be checked?" hint="Invoices that match go the Yes way; the rest go the No way.">
        {(id) => (
          <select id={id} className={selectClass} value={condition.type} onChange={(e) => onUpdate((node) => ({ ...node, condition: { type: e.target.value } }))}>
            {!choice && <option value={condition.type}>{described || condition.type || 'Choose…'}</option>}
            {CONDITION_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        )}
      </Field>
      {choice?.number && (
        <Field label={choice.number.label}>
          {(id) => (
            <NumberInput
              id={id}
              value={typeof condition.params?.[choice.number!.param] === 'number' ? (condition.params[choice.number!.param] as number) : undefined}
              onValue={(n) => onUpdate((node) => ({ ...node, condition: { ...condition, params: withParam(condition.params, choice.number!.param, n) } }))}
            />
          )}
        </Field>
      )}
    </>
  );
}

function FinishSettings({ step, onUpdate }: Pick<StepInspectorProps, 'step' | 'onUpdate'>) {
  const reason = step.terminalReason ?? '';
  const preset = FINISH_REASONS.some((r) => r.value === reason);
  const [custom, setCustom] = useState(!preset && reason !== '');
  return (
    <>
      <Field label="How did it end?" hint="Recorded on the invoice's reminder history.">
        {(id) => (
          <select
            id={id}
            className={selectClass}
            value={custom ? '__custom' : reason}
            onChange={(e) => {
              const v = e.target.value;
              setCustom(v === '__custom');
              if (v !== '__custom') onUpdate((node) => ({ ...node, terminalReason: v }));
            }}
          >
            {FINISH_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            <option value="__custom">Something else…</option>
          </select>
        )}
      </Field>
      {custom && (
        <Field label="In your words">
          {(id) => <Input id={id} value={reason} onChange={(e) => onUpdate((node) => ({ ...node, terminalReason: e.target.value || undefined }))} />}
        </Field>
      )}
    </>
  );
}

/** A dropdown of the steps `from` may lead to; steps that would make a loop are shown but can't be picked. */
function NextStepSelect({ def, from, when, label, catalog, onConnect }: { def: WorkflowGraphDef; from: string; when?: boolean; label: string; catalog?: WorkflowCatalog; onConnect: StepInspectorProps['onConnect'] }) {
  const current = nextOf(def, from, when) ?? '';
  const options = runOrder(def).filter((k) => k !== from && nodeOf(def, k)?.kind !== 'ENTRY');
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} className={selectClass} value={current} onChange={(e) => onConnect(e.target.value || null, when)}>
          <option value="">Nothing yet — choose a step</option>
          {options.map((k) => {
            const node = nodeOf(def, k) as WorkflowNodeDef;
            const blocked = k !== current && connectionProblem(def, from, k);
            return (
              <option key={k} value={k} disabled={Boolean(blocked)}>
                {stepTitle(node)}: {node.label?.trim() || stepSummary(node, catalog)}{blocked ? ' (would loop back)' : ''}
              </option>
            );
          })}
        </select>
      )}
    </Field>
  );
}

function AddAfter({ def, from, when, title, onInsertAfter }: { def: WorkflowGraphDef; from: string; when?: boolean; title: string; onInsertAfter: StepInspectorProps['onInsertAfter'] }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">{title}</div>
      <div className="flex flex-wrap gap-1.5">
        {ADDABLE_KINDS.map((kind) => {
          const problem = insertProblem(def, from, kind, when);
          return (
            <Button key={kind} type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={Boolean(problem)} title={problem ?? STEP_KINDS[kind].hint} onClick={() => onInsertAfter(kind, when)}>
              <Plus size={12} className="mr-0.5" style={{ color: STEP_KINDS[kind].color }} />
              {STEP_KINDS[kind].title}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** Edit the selected step: its settings, where it leads, and steps to add after it. */
export function StepInspector({ def, step, catalog, problems, onUpdate, onConnect, onInsertAfter, onRemove, onClose }: StepInspectorProps) {
  const info = STEP_KINDS[step.kind];
  const summary = stepSummary(step, catalog);
  const next = outEdges(def, step.key);
  const bridged = step.kind !== 'CONDITION' && step.kind !== 'ENTRY' && next.length === 1 && def.edges.some((e) => e.to === step.key);
  const approvalNext = step.action?.type === 'approval' ? nodeOf(def, nextOf(def, step.key) ?? '') : undefined;
  const needsApprovalCheck = step.action?.type === 'approval' && !(approvalNext?.kind === 'CONDITION' && approvalNext.condition?.type === 'approvalReceived');

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: info.color }}>{stepTitle(step)}</div>
          <p className="text-xs text-muted-foreground">{info.hint}</p>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onClose} aria-label="Close step settings">
          <X size={14} />
        </Button>
      </div>

      {problems.length > 0 && (
        <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs" role="status">
          {problems.map((p, i) => (
            <div key={i} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" /> {p.message}</div>
          ))}
        </div>
      )}

      {step.kind === 'ENTRY' ? (
        <p className="text-sm">Every new invoice starts here, so this step can&apos;t be changed or removed. Choose what happens first below.</p>
      ) : (
        <Field label="Name (optional)" hint="Shown on the step instead of the description.">
          {(id) => <Input id={id} value={step.label ?? ''} placeholder={summary} maxLength={80} onChange={(e) => onUpdate((node) => ({ ...node, label: e.target.value || undefined }))} />}
        </Field>
      )}

      {step.kind === 'ACTION' && <ActionSettings step={step} catalog={catalog} onUpdate={onUpdate} />}
      {step.kind === 'WAIT' && <WaitSettings step={step} onUpdate={onUpdate} />}
      {step.kind === 'CONDITION' && <CheckSettings step={step} catalog={catalog} onUpdate={onUpdate} />}
      {step.kind === 'ESCALATE' && (
        <Field label="Who follows up?" hint="Your team gets an in-app alert about the invoice; this says who owns it.">
          {(id) => (
            <select id={id} className={selectClass} value={step.escalateTo ?? ''} onChange={(e) => onUpdate((node) => ({ ...node, escalateTo: e.target.value || undefined }))}>
              {!step.escalateTo && <option value="">Choose…</option>}
              {step.escalateTo && !TEAM_ROLES.includes(step.escalateTo) && <option value={step.escalateTo}>{roleLabel(step.escalateTo)}</option>}
              {TEAM_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
          )}
        </Field>
      )}
      {step.kind === 'TERMINAL' && <FinishSettings key={step.key} step={step} onUpdate={onUpdate} />}

      {needsApprovalCheck && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="w-full"
          onClick={() => onInsertAfter('CONDITION', undefined, (node) => ({ ...node, condition: { type: 'approvalReceived' } }))}
        >
          Add the &ldquo;Was it approved?&rdquo; check after this step
        </Button>
      )}

      {step.kind !== 'TERMINAL' && (
        <div className="space-y-3 border-t pt-3">
          <div className="text-sm font-medium">What happens next</div>
          {step.kind === 'CONDITION' ? (
            <>
              <NextStepSelect def={def} from={step.key} when label="If yes, go to" catalog={catalog} onConnect={onConnect} />
              <NextStepSelect def={def} from={step.key} when={false} label="If no, go to" catalog={catalog} onConnect={onConnect} />
              <AddAfter def={def} from={step.key} when title="Add a new step on the Yes path" onInsertAfter={onInsertAfter} />
              <AddAfter def={def} from={step.key} when={false} title="Add a new step on the No path" onInsertAfter={onInsertAfter} />
            </>
          ) : (
            <>
              <NextStepSelect def={def} from={step.key} label="Then go to" catalog={catalog} onConnect={onConnect} />
              <AddAfter def={def} from={step.key} title="Add a new step right after this one" onInsertAfter={onInsertAfter} />
            </>
          )}
        </div>
      )}

      {step.kind !== 'ENTRY' && (
        <div className="border-t pt-3">
          <Button type="button" size="sm" variant="outline" className="w-full text-destructive" onClick={onRemove}>
            <Trash2 size={14} className="mr-1" /> Remove this step
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">
            {bridged ? 'The steps before and after it are joined back up. ' : ''}You can undo this.
          </p>
        </div>
      )}
    </div>
  );
}
