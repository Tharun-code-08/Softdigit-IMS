import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type NodeChangeset,
  type OnDelete,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toast } from 'sonner';
import * as wf from '@/api/workflow-engine';
import type { PublishedWorkflow, SimulatedStep, WorkflowCatalog, WorkflowGraphDef, WorkflowNodeDef } from '@/api/workflow-engine';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertTriangle, CheckCircle2, Eye, Plus, RefreshCw, Sparkles, X } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { StepInspector, selectClass } from './StepInspector';
import { NO_COLOR, StepNode, YES_COLOR, type StepFlowNode } from './StepNode';
import {
  ADDABLE_KINDS,
  STEP_KINDS,
  addLoose,
  clearDraft,
  connect,
  disconnect,
  findProblems,
  insertAfter,
  insertProblem,
  layoutGraph,
  loadDraft,
  nextOf,
  nodeOf,
  reaches,
  removeStep,
  runOrder,
  samePlan,
  saveDraft,
  stepSummary,
  stepTitle,
  updateStep,
  type Point,
  type Problem,
  type StepKind,
} from './workflow-graph';
import { formatRegionalDateTime } from '@/lib/format-money';

const nodeTypes = { step: StepNode };
const ROW = 130;
const HALF_COL = 130;

type Layout = Record<string, { position: Point; measured?: { width?: number; height?: number } }>;
type Snapshot = { def: WorkflowGraphDef; positions: Record<string, Point> };

const toLayout = (positions: Record<string, Point>, keep: Layout = {}): Layout =>
  Object.fromEntries(Object.entries(positions).map(([k, position]) => [k, { position, measured: keep[k]?.measured }]));
const positionsOf = (layout: Layout) => Object.fromEntries(Object.entries(layout).map(([k, v]) => [k, v.position]));

/** Problems the server reported, with step keys in its messages swapped for the names people see. */
function serverProblems(err: unknown, def: WorkflowGraphDef, catalog?: WorkflowCatalog): Problem[] {
  const data = (err as { response?: { data?: { error?: { details?: unknown } } } })?.response?.data;
  const details = Array.isArray(data?.error?.details) ? (data.error.details as Array<{ message?: string; nodeKey?: string }>) : [];
  return details.map((d) => ({ nodeKey: d.nodeKey, message: nameSteps(String(d.message ?? 'Problem'), def, catalog) }));
}

function nameSteps(message: string, def: WorkflowGraphDef, catalog?: WorkflowCatalog): string {
  return message.replace(/"([^"]+)"/g, (whole, key: string) => {
    const node = nodeOf(def, key);
    return node ? `"${node.label?.trim() || stepSummary(node, catalog)}"` : whole;
  });
}

export interface WorkflowDesignerProps {
  /** The plan that is live now; the designer starts from it (or from a kept draft of it). */
  live: WorkflowGraphDef;
  liveVersion: number;
  /** The version number publishing will create (a company's first plan of its own is 1). */
  nextVersion?: number;
  catalog?: WorkflowCatalog;
  /** Where this browser keeps an unpublished draft. */
  storageKey: string;
  onPublished: (published: PublishedWorkflow) => void;
}

/**
 * The reminder-plan designer. A beginner can build a plan without dragging
 * anything: click a step to change it in plain words, add steps after it, and
 * pick where each step leads from a list. Problems show on the steps as you go,
 * a preview shows what an invoice would go through, and publishing asks first.
 */
export function WorkflowDesigner(props: WorkflowDesignerProps) {
  return (
    <ReactFlowProvider>
      <Designer {...props} />
    </ReactFlowProvider>
  );
}

function Designer({ live, liveVersion, nextVersion, catalog, storageKey, onPublished }: WorkflowDesignerProps) {
  const [restored] = useState(() => {
    const draft = loadDraft(storageKey, liveVersion);
    return draft && !samePlan(draft.def, live) ? draft : null;
  });
  const [def, setDef] = useState<WorkflowGraphDef>(restored?.def ?? live);
  const [layout, setLayout] = useState<Layout>(() => toLayout({ ...layoutGraph(restored?.def ?? live), ...(restored?.positions ?? {}) }));
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [reported, setReported] = useState<Problem[]>([]);
  const [showRestored, setShowRestored] = useState(Boolean(restored));
  const [busy, setBusy] = useState<'check' | 'publish' | 'preview' | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [preview, setPreview] = useState<{ open: boolean; scenario: 'never' | 'pays' | 'replies'; day: number; steps?: SimulatedStep[]; error?: string }>({ open: false, scenario: 'never', day: 5 });
  const flow = useReactFlow<StepFlowNode>();

  const dirty = !samePlan(def, live);
  const local = useMemo(() => findProblems(def, catalog), [def, catalog]);
  const problems = useMemo(() => [...local, ...reported.filter((r) => !local.some((l) => l.nodeKey === r.nodeKey && l.message === r.message))], [local, reported]);
  const byStep = useMemo(() => {
    const map = new Map<string, Problem[]>();
    for (const p of problems) if (p.nodeKey) map.set(p.nodeKey, [...(map.get(p.nodeKey) ?? []), p]);
    return map;
  }, [problems]);
  const selectedStep = selected ? nodeOf(def, selected) : undefined;

  // Keep the unpublished draft in this browser, so leaving the page loses nothing.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (dirty) saveDraft(storageKey, { baseVersion: liveVersion, def, positions: positionsOf(layout), savedAt: new Date().toISOString() });
      else clearDraft(storageKey);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [def, layout, dirty, storageKey, liveVersion]);

  // Typing in one field is one change to undo, not one per letter.
  const lastEdit = useRef<{ tag: string; at: number } | null>(null);
  const commit = useCallback(
    (next: WorkflowGraphDef, opts: { select?: string | null; place?: Record<string, Point>; coalesce?: string } = {}) => {
      const now = Date.now();
      const same = opts.coalesce !== undefined && lastEdit.current?.tag === opts.coalesce && now - lastEdit.current.at < 1500;
      if (!same) setHistory((h) => [...h.slice(-49), { def, positions: positionsOf(layout) }]);
      lastEdit.current = opts.coalesce !== undefined ? { tag: opts.coalesce, at: now } : null;
      setDef(next);
      if (opts.place) setLayout((l) => ({ ...l, ...toLayout(opts.place!, l) }));
      if (opts.select !== undefined) setSelected(opts.select);
      setReported([]);
      setSelectedEdge(null);
      setPreview((p) => ({ ...p, steps: undefined, error: undefined }));
    },
    [def, layout],
  );

  const undo = useCallback(() => {
    const last = history.at(-1);
    if (!last) return;
    lastEdit.current = null;
    setHistory((h) => h.slice(0, -1));
    setDef(last.def);
    setLayout((l) => ({ ...l, ...toLayout(last.positions, l) }));
    setSelected((s) => (s && nodeOf(last.def, s) ? s : null));
    setSelectedEdge(null);
    setReported([]);
  }, [history]);

  const centerOn = useCallback(
    (key: string, at?: Point) => {
      const p = at ?? layout[key]?.position;
      if (p) window.requestAnimationFrame(() => void flow.setCenter(p.x + 110, p.y + 45, { zoom: Math.max(flow.getZoom(), 0.85), duration: 300 }));
    },
    [flow, layout],
  );

  const select = useCallback(
    (key: string | null) => {
      setSelected(key);
      setSelectedEdge(null);
      if (key) centerOn(key);
    },
    [centerOn],
  );

  /** Where a step added after `after` goes: just below it; everything after the new step moves down a row. */
  const placeAfter = useCallback(
    (next: WorkflowGraphDef, after: string, key: string, when?: boolean): Record<string, Point> => {
      const base = layout[after]?.position ?? { x: 0, y: 0 };
      const at = { x: base.x + (when === true ? -HALF_COL : when === false ? HALF_COL : 0), y: base.y + ROW };
      const moved: Record<string, Point> = { [key]: at };
      for (const n of next.nodes) {
        const p = layout[n.key]?.position;
        if (p && n.key !== key && p.y >= at.y - ROW / 2 && reaches(next, key, n.key)) moved[n.key] = { x: p.x, y: p.y + ROW };
      }
      return moved;
    },
    [layout],
  );

  const addAfter = useCallback(
    (after: string, kind: StepKind, when?: boolean, init?: (node: WorkflowNodeDef) => WorkflowNodeDef) => {
      const result = insertAfter(def, after, kind, when);
      if (result.error !== undefined) return void toast.error(result.error);
      const next = init && result.key ? updateStep(result.def, result.key, init) : result.def;
      const place = placeAfter(next, after, result.key as string, nodeOf(def, after)?.kind === 'CONDITION' ? (when ?? true) : undefined);
      commit(next, { select: result.key, place });
      centerOn(result.key as string, place[result.key as string]);
    },
    [def, commit, placeAfter, centerOn],
  );

  /** The toolbar: after the selected step when that works, otherwise on its own below the plan. */
  const addStep = (kind: StepKind) => {
    if (selected) {
      const node = nodeOf(def, selected);
      const when = node?.kind === 'CONDITION' ? nextOf(def, selected, true) === undefined || nextOf(def, selected, false) !== undefined : undefined;
      if (!insertProblem(def, selected, kind, when)) return addAfter(selected, kind, when);
    }
    const result = addLoose(def, kind);
    if (result.error !== undefined || !result.key) return;
    const all = Object.values(layout).map((l) => l.position);
    const at = { x: all.length ? Math.min(...all.map((p) => p.x)) : 0, y: all.length ? Math.max(...all.map((p) => p.y)) + ROW : 0 };
    commit(result.def, { select: result.key, place: { [result.key]: at } });
    centerOn(result.key, at);
  };

  const remove = useCallback(
    (key: string) => {
      const result = removeStep(def, key);
      if (result.error !== undefined) return void toast.error(result.error);
      commit(result.def, { select: null });
      toast.success('Step removed', { action: { label: 'Undo', onClick: () => undo() } });
    },
    [def, commit, undo],
  );

  const tidy = () => {
    setHistory((h) => [...h.slice(-49), { def, positions: positionsOf(layout) }]);
    setLayout((l) => toLayout(layoutGraph(def), l));
    window.requestAnimationFrame(() => void flow.fitView({ duration: 300 }));
  };

  const discard = () => {
    commit(live, { select: null, place: layoutGraph(live) });
    setShowRestored(false);
    clearDraft(storageKey);
    window.requestAnimationFrame(() => void flow.fitView({ duration: 300 }));
  };

  // ── Canvas events ───────────────────────────────────────────────────────────
  const nodes: StepFlowNode[] = useMemo(
    () =>
      def.nodes.map((step) => ({
        id: step.key,
        type: 'step' as const,
        position: layout[step.key]?.position ?? { x: 0, y: 0 },
        measured: layout[step.key]?.measured,
        selected: step.key === selected,
        deletable: step.kind !== 'ENTRY',
        data: { step, title: stepTitle(step), summary: stepSummary(step, catalog), problems: (byStep.get(step.key) ?? []).map((p) => p.message) },
      })),
    [def, layout, selected, catalog, byStep],
  );

  const edges: Edge[] = useMemo(
    () =>
      def.edges.map((e, i) => {
        const id = `${i}:${e.from}>${e.to}`;
        const color = e.when === true ? YES_COLOR : e.when === false ? NO_COLOR : undefined;
        return {
          id,
          source: e.from,
          target: e.to,
          sourceHandle: e.when === true ? 'yes' : e.when === false ? 'no' : undefined,
          selected: id === selectedEdge,
          interactionWidth: 24,
          style: { strokeWidth: 2, ...(color ? { stroke: color } : {}) },
          markerEnd: { type: MarkerType.ArrowClosed, ...(color ? { color } : {}) },
        };
      }),
    [def, selectedEdge],
  );

  const onNodesChange = useCallback(
    (changes: NodeChangeset<StepFlowNode>) => {
      const list = changes.toArray();
      // Removal is handled once, with its arrows, in onDelete.
      const moved = changes.applyTo(nodes);
      setLayout((l) => ({ ...l, ...Object.fromEntries(moved.map((n) => [n.id, { position: n.position, measured: n.measured }])) }));
      const on = list.filter((c) => c.type === 'select' && c.selected).map((c) => c.id);
      const off = list.filter((c) => c.type === 'select' && !c.selected).map((c) => c.id);
      if (on.length) {
        setSelected(on[on.length - 1]);
        setSelectedEdge(null);
      } else if (selected && off.includes(selected)) {
        setSelected(null);
      }
    },
    [nodes, selected],
  );

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    for (const c of changes.toArray()) {
      if (c.type !== 'select') continue;
      if (c.selected) {
        setSelectedEdge(c.id);
        setSelected(null);
      } else {
        setSelectedEdge((cur) => (cur === c.id ? null : cur));
      }
    }
  }, []);

  const onDelete: OnDelete<StepFlowNode, Edge> = useCallback(
    ({ nodes: gone, edges: cut }) => {
      const removing = new Set(gone.map((n) => n.id));
      const drop = new Set(cut.filter((e) => !removing.has(e.source) && !removing.has(e.target)).map((e) => Number(e.id.split(':')[0])));
      let next: WorkflowGraphDef = { ...def, edges: def.edges.filter((_, i) => !drop.has(i)) };
      for (const key of removing) next = removeStep(next, key).def ?? next;
      if (removing.size || drop.size) commit(next, { select: null });
    },
    [def, commit],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      const when = c.sourceHandle === 'yes' ? true : c.sourceHandle === 'no' ? false : undefined;
      const result = connect(def, c.source, c.target, when);
      if (result.error !== undefined) toast.error(result.error);
      else commit(result.def);
    },
    [def, commit],
  );

  const isValidConnection = useCallback(
    (c: Edge | Connection) => {
      const node = nodeOf(def, c.source);
      return Boolean(node && node.kind !== 'TERMINAL' && c.source !== c.target && nodeOf(def, c.target)?.kind !== 'ENTRY' && !reaches(def, c.target, c.source));
    },
    [def],
  );

  const onKeyDown = (e: KeyboardEvent) => {
    const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]');
    if (!typing && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    }
  };

  // ── Check, preview, publish ────────────────────────────────────────────────
  const check = async (): Promise<boolean> => {
    if (local.length) {
      toast.error(local.length === 1 ? 'One thing needs fixing first.' : `${local.length} things need fixing first.`);
      setSelected(null);
      return false;
    }
    setBusy('check');
    try {
      const result = await wf.validateWorkflow(def.key, def);
      const found = (result?.errors ?? []).map((e) => ({ nodeKey: e.nodeKey, message: nameSteps(e.message, def, catalog) }));
      setReported(found);
      if (found.length) {
        toast.error('The plan needs a few fixes before it can go live.');
        setSelected(null);
        return false;
      }
      return true;
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not check the plan.'));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const askToPublish = async () => {
    if (await check()) setConfirmOpen(true);
  };

  const publish = async () => {
    setBusy('publish');
    try {
      const published = await wf.publishWorkflow(def.key, def);
      clearDraft(storageKey);
      toast.success(`Published. Version ${published.version} is live for new invoices.`);
      setConfirmOpen(false);
      onPublished(published);
    } catch (err) {
      const found = serverProblems(err, def, catalog);
      if (found.length) setReported(found);
      toast.error(getApiErrorMessage(err, 'Could not publish the plan.'));
      setConfirmOpen(false);
    } finally {
      setBusy(null);
    }
  };

  const runPreview = async () => {
    setBusy('preview');
    try {
      const steps = await wf.simulate({
        graph: def,
        ...(preview.scenario === 'pays' ? { paidOnDay: preview.day } : {}),
        ...(preview.scenario === 'replies' ? { repliedOnDay: preview.day } : {}),
      });
      setPreview((p) => ({ ...p, steps, error: undefined }));
    } catch (err) {
      setPreview((p) => ({ ...p, steps: undefined, error: getApiErrorMessage(err, 'Could not preview the plan.') }));
    } finally {
      setBusy(null);
    }
  };

  // Open on the first few rows at a readable size; the fit button shows the whole plan.
  const firstRows = useMemo(() => {
    const top = Math.min(...Object.values(layout).map((l) => l.position.y), 0);
    return def.nodes.filter((n) => (layout[n.key]?.position.y ?? 0) <= top + ROW * 5).map((n) => ({ id: n.key }));
    // Only for the first fit; later edits must not refit the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3" onKeyDown={onKeyDown}>
      {showRestored && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm" role="status">
          <span>We kept the changes you hadn&apos;t published yet{restored ? ` (from ${formatRegionalDateTime(restored.savedAt)})` : ''}.</span>
          <span className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={discard}>Discard them</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowRestored(false)} aria-label="Dismiss"><X size={14} /></Button>
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Add a step:</span>
        {ADDABLE_KINDS.map((kind) => (
          <Button key={kind} type="button" size="sm" variant="outline" onClick={() => addStep(kind)}>
            <Plus size={14} className="mr-1" style={{ color: STEP_KINDS[kind].color }} />
            {STEP_KINDS[kind].title}
          </Button>
        ))}
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={undo} disabled={!history.length} title="Undo the last change (Ctrl+Z)">
            <RefreshCw size={14} className="mr-1 -scale-x-100" /> Undo
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={tidy} title="Line the steps up neatly from top to bottom">
            <Sparkles size={14} className="mr-1" /> Tidy up
          </Button>
          {dirty && (
            <Button type="button" size="sm" variant="ghost" onClick={discard} title="Go back to the plan that is live now">
              Discard changes
            </Button>
          )}
        </span>
      </div>

      <p className="-mt-1 text-xs text-muted-foreground">
        {selectedStep && selectedStep.kind !== 'TERMINAL'
          ? `New steps go right after "${selectedStep.label?.trim() || stepSummary(selectedStep, catalog)}".`
          : 'Tip: click a step first, and the new step goes right after it. Otherwise it is added at the bottom, and you choose what leads to it.'}
      </p>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="h-[440px] overflow-hidden rounded-md border lg:h-[600px]" aria-label="Plan canvas">
          <ReactFlow<StepFlowNode, Edge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onDelete={onDelete}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            deleteKeyCode={['Backspace', 'Delete']}
            connectionRadius={36}
            minZoom={0.2}
            maxZoom={1.5}
            fitView
            fitViewOptions={{ nodes: firstRows, maxZoom: 1 }}
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <aside className="rounded-md border p-3 lg:max-h-[600px] lg:overflow-y-auto" aria-label="Step settings">
          {selectedStep ? (
            <StepInspector
              key={selectedStep.key}
              def={def}
              step={selectedStep}
              catalog={catalog}
              problems={byStep.get(selectedStep.key) ?? []}
              onUpdate={(change) => commit(updateStep(def, selectedStep.key, change), { coalesce: `edit:${selectedStep.key}` })}
              onConnect={(to, when) => {
                if (to === null) return commit(disconnect(def, selectedStep.key, when));
                const result = connect(def, selectedStep.key, to, when);
                if (result.error !== undefined) toast.error(result.error);
                else commit(result.def);
              }}
              onInsertAfter={(kind, when, init) => addAfter(selectedStep.key, kind, when, init)}
              onRemove={() => remove(selectedStep.key)}
              onClose={() => setSelected(null)}
            />
          ) : selectedEdge ? (
            <ArrowPanel def={def} edgeId={selectedEdge} catalog={catalog} onRemove={(index) => commit({ ...def, edges: def.edges.filter((_, i) => i !== index) })} onClose={() => setSelectedEdge(null)} />
          ) : (
            <PlanOverview def={def} catalog={catalog} problems={problems} onRename={(name) => commit({ ...def, name }, { coalesce: 'rename' })} onSelect={select} />
          )}
        </aside>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
        {problems.length ? (
          <button type="button" className="flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400" onClick={() => setSelected(null)}>
            <AlertTriangle size={15} /> {problems.length === 1 ? '1 thing to fix before you can publish' : `${problems.length} things to fix before you can publish`}
          </button>
        ) : (
          <span className="flex items-center gap-1.5 text-sm font-medium text-green-700 dark:text-green-400">
            <CheckCircle2 size={15} /> {dirty ? 'Ready to publish' : 'This is the plan that is live now'}
          </span>
        )}
        {dirty && <Badge variant="outline">Unpublished changes</Badge>}
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setPreview((p) => ({ ...p, open: !p.open }))} aria-expanded={preview.open}>
            <Eye size={15} className="mr-1" /> Preview
          </Button>
          <Button type="button" onClick={askToPublish} disabled={!dirty || busy !== null} title={dirty ? undefined : 'Change something first'}>
            {busy === 'check' ? 'Checking…' : 'Publish'}
          </Button>
        </span>
      </div>

      {preview.open && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="text-sm font-medium">Preview: what an invoice goes through</div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs font-medium">
              <span>What if the customer…</span>
              <select className={selectClass} value={preview.scenario} onChange={(e) => setPreview((p) => ({ ...p, scenario: e.target.value as typeof p.scenario, steps: undefined }))}>
                <option value="never">never pays</option>
                <option value="pays">pays after some days</option>
                <option value="replies">replies after some days</option>
              </select>
            </label>
            {preview.scenario !== 'never' && (
              <label className="w-28 space-y-1 text-xs font-medium">
                <span>After (days)</span>
                <Input type="number" min={0} value={preview.day} onChange={(e) => setPreview((p) => ({ ...p, day: Math.max(0, Number(e.target.value) || 0), steps: undefined }))} />
              </label>
            )}
            <Button type="button" onClick={runPreview} disabled={busy === 'preview' || local.length > 0}>
              {busy === 'preview' ? 'Working…' : 'Show me'}
            </Button>
          </div>
          {local.length > 0 && <p className="text-xs text-muted-foreground">Fix the steps marked in red first; then the preview can run.</p>}
          {preview.error && <p className="text-sm text-destructive">{preview.error}</p>}
          {preview.steps && (
            <ol className="space-y-1 text-sm">
              {preview.steps.map((s, i) => {
                const node = nodeOf(def, s.nodeKey);
                return (
                  <li key={i} className="flex gap-3">
                    <span className="w-16 shrink-0 text-muted-foreground">Day {s.day}</span>
                    <span>
                      <span className="font-medium" style={{ color: node ? STEP_KINDS[node.kind].color : undefined }}>{node ? stepTitle(node) : s.kind}</span>
                      {node ? ` — ${node.label?.trim() || stepSummary(node, catalog)}` : ''}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">Nothing is sent in a preview. Day 0 is when the invoice enters the plan; checks other than payment and replies count as &ldquo;no&rdquo;.</p>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={(open) => busy !== 'publish' && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish this reminder plan?</AlertDialogTitle>
            <AlertDialogDescription>
              New invoices will follow it from now on. Invoices already being reminded keep the plan they started with. {nextVersion ? `It is saved as version ${nextVersion}; earlier versions stay in the history.` : 'Earlier versions stay in the history.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === 'publish'}>Not yet</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy === 'publish'}
              onClick={(e) => {
                e.preventDefault();
                void publish();
              }}
            >
              {busy === 'publish' ? 'Publishing…' : 'Publish'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ArrowPanel({ def, edgeId, catalog, onRemove, onClose }: { def: WorkflowGraphDef; edgeId: string; catalog?: WorkflowCatalog; onRemove: (index: number) => void; onClose: () => void }) {
  const index = Number(edgeId.split(':')[0]);
  const edge = def.edges[index];
  if (!edge) return null;
  const name = (key: string) => {
    const node = nodeOf(def, key);
    return node ? node.label?.trim() || stepSummary(node, catalog) : key;
  };
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between">
        <div className="text-sm font-medium">Arrow</div>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onClose} aria-label="Close"><X size={14} /></Button>
      </div>
      <p className="text-sm">
        From <strong>{name(edge.from)}</strong>
        {edge.when === true ? ' (if yes)' : edge.when === false ? ' (if no)' : ''} to <strong>{name(edge.to)}</strong>.
      </p>
      <Button type="button" size="sm" variant="outline" className="w-full text-destructive" onClick={() => onRemove(index)}>Remove this arrow</Button>
      <p className="text-xs text-muted-foreground">Or press Delete. To point it somewhere else, click the step it starts from and pick a new next step.</p>
    </div>
  );
}

function PlanOverview({ def, catalog, problems, onRename, onSelect }: { def: WorkflowGraphDef; catalog?: WorkflowCatalog; problems: Problem[]; onRename: (name: string) => void; onSelect: (key: string) => void }) {
  const order = runOrder(def);
  const flagged = new Set(problems.map((p) => p.nodeKey).filter(Boolean));
  const general = problems.filter((p) => !p.nodeKey);
  return (
    <div className="space-y-4">
      <label className="block space-y-1">
        <span className="text-xs font-medium">Plan name</span>
        <Input value={def.name} maxLength={120} onChange={(e) => onRename(e.target.value)} />
      </label>

      <div className="space-y-1.5 rounded-md bg-muted/40 p-3 text-sm">
        <div className="font-medium">How to change your plan</div>
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
          <li>Click a step to change it, or to add a new step right after it.</li>
          <li>To join two steps, pick the next step from the list, or drag from the dot under a step to another step. A Check has a green Yes dot and a red No dot.</li>
          <li>When nothing is marked to fix, press Preview to see what a customer would get, then Publish.</li>
        </ol>
      </div>

      {problems.length > 0 && (
        <div className="space-y-1">
          <div className="text-sm font-medium">To fix</div>
          {general.map((p, i) => (
            <div key={`g${i}`} className="flex gap-1.5 text-xs"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" /> {p.message}</div>
          ))}
          {problems.filter((p) => p.nodeKey).map((p, i) => {
            const node = nodeOf(def, p.nodeKey as string);
            return (
              <button key={i} type="button" className="flex w-full gap-1.5 rounded px-1 py-0.5 text-left text-xs hover:bg-muted" onClick={() => onSelect(p.nodeKey as string)}>
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" />
                <span><strong>{node ? node.label?.trim() || stepSummary(node, catalog) : p.nodeKey}:</strong> {p.message}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-1">
        <div className="text-sm font-medium" id="plan-steps-heading">Your plan, step by step</div>
        <ol className="space-y-0.5" aria-labelledby="plan-steps-heading">
          {order.map((key, i) => {
            const node = nodeOf(def, key) as WorkflowNodeDef;
            const yes = node.kind === 'CONDITION' ? nextOf(def, key, true) : undefined;
            const no = node.kind === 'CONDITION' ? nextOf(def, key, false) : undefined;
            const label = (k?: string) => {
              const n = k ? nodeOf(def, k) : undefined;
              return n ? n.label?.trim() || stepSummary(n, catalog) : 'nothing yet';
            };
            return (
              <li key={key}>
                <button type="button" className="flex w-full gap-2 rounded px-1 py-1 text-left text-xs hover:bg-muted" onClick={() => onSelect(key)}>
                  <span className="w-5 shrink-0 text-right text-muted-foreground">{i + 1}.</span>
                  <span className="min-w-0">
                    <span className="font-semibold" style={{ color: STEP_KINDS[node.kind].color }}>{stepTitle(node)}</span>{' '}
                    {node.label?.trim() || stepSummary(node, catalog)}
                    {node.kind === 'CONDITION' && <span className="block text-muted-foreground">Yes: {label(yes)} · No: {label(no)}</span>}
                    {flagged.has(key) && <span className="ml-1 text-amber-600">• needs a fix</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
