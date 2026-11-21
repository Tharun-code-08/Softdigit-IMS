/**
 * Pure helpers behind the workflow designer: plain-language names and summaries
 * for each step, graph edits that keep a plan connected, the problems that would
 * stop a plan from publishing (mirroring the server's compiler, in everyday
 * words), a tidy top-to-bottom layout, and the browser-side draft.
 *
 * Nothing here touches React or the network, so it is unit-tested on its own.
 */
import type {
  PublishedWorkflow,
  WorkflowCatalog,
  WorkflowEdgeDef,
  WorkflowGraphDef,
  WorkflowNodeDef,
  WorkflowNodeKind,
} from '@/api/workflow-engine';
import { roleDisplayLabel } from '@/lib/roles';

export type StepKind = WorkflowNodeKind;

export interface StepKindInfo {
  /** What the step is called on the canvas and in buttons. */
  title: string;
  /** One sentence for beginners: what this kind of step is for. */
  hint: string;
  color: string;
}

export const STEP_KINDS: Record<StepKind, StepKindInfo> = {
  ENTRY: { title: 'Start', hint: 'Every invoice starts here.', color: '#16a34a' },
  ACTION: { title: 'Send a message', hint: 'Remind the customer by WhatsApp or email.', color: '#6366f1' },
  WAIT: { title: 'Wait', hint: 'Pause for some hours or days before the next step.', color: '#0891b2' },
  CONDITION: { title: 'Check', hint: 'Ask a yes-or-no question, such as "Has the invoice been paid?", and go one way or the other.', color: '#d97706' },
  ESCALATE: { title: 'Alert your team', hint: 'Send your team an in-app alert so a person follows up.', color: '#dc2626' },
  TERMINAL: { title: 'Finish', hint: 'Stop here and record how it ended.', color: '#64748b' },
};

/** The kinds a person can add, in toolbar order (there is only ever one Start). */
export const ADDABLE_KINDS: StepKind[] = ['ACTION', 'WAIT', 'CONDITION', 'ESCALATE', 'TERMINAL'];

export interface Choice {
  value: string;
  label: string;
}

export const TONES: Choice[] = [
  { value: 'friendly', label: 'Friendly reminder' },
  { value: 'reminder', label: 'Payment reminder' },
  { value: 'firm', label: 'Firm reminder' },
  { value: 'final', label: 'Final notice' },
  { value: 'escalation', label: 'Escalation notice' },
];

/** Channels for customer messages; AUTO tries WhatsApp, then email (with the customer's consent). */
export const CHANNELS: Choice[] = [
  { value: 'AUTO', label: 'WhatsApp, or email if that fails' },
  { value: 'WHATSAPP', label: 'WhatsApp only' },
  { value: 'EMAIL', label: 'Email only' },
];

const CHANNEL_SHORT: Record<string, string> = { AUTO: 'by WhatsApp or email', WHATSAPP: 'by WhatsApp', EMAIL: 'by email', IN_APP: 'in the app' };

/** Roles a step can name (the company's own roles; vendors are outside the team). */
export const TEAM_ROLES = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'SALES', 'PURCHASE_MANAGER', 'INVENTORY_MANAGER', 'EMPLOYEE', 'WAREHOUSE_STAFF'];

export const FINISH_REASONS: Choice[] = [
  { value: 'paid', label: 'Paid' },
  { value: 'resolved', label: 'Sorted out another way' },
  { value: 'unresolved', label: 'Still unpaid' },
];

/** What an ACTION step can do, as a beginner would put it. Others in the catalog stay usable but are not offered. */
export const ACTION_CHOICES: Choice[] = [
  { value: 'notify.customer', label: 'Message the customer' },
  { value: 'approval', label: 'Ask someone to approve' },
  { value: 'webhook', label: 'Send the details to another system' },
];

export interface ConditionChoice {
  value: string;
  label: string;
  /** The yes-or-no question shown on the step. */
  question: (params?: Record<string, unknown>) => string;
  /** The one number the check needs, if any. */
  number?: { param: string; label: string };
}

const shown = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-IN') : '…');

export const CONDITION_CHOICES: ConditionChoice[] = [
  { value: 'invoice.paid', label: 'The invoice has been paid', question: () => 'Has the invoice been paid?' },
  { value: 'customer.replied', label: 'The customer has replied', question: () => 'Has the customer replied?' },
  { value: 'daysOverdue.gte', label: 'It is a number of days overdue', question: (p) => `Is it ${shown(p?.value)} or more days overdue?`, number: { param: 'value', label: 'Days overdue' } },
  { value: 'amount.gt', label: 'More than an amount is due', question: (p) => `Is more than ₹${shown(p?.value)} due?`, number: { param: 'value', label: 'Amount (₹)' } },
  { value: 'amount.gte', label: 'At least an amount is due', question: (p) => `Is ₹${shown(p?.value)} or more due?`, number: { param: 'value', label: 'Amount (₹)' } },
  { value: 'approvalReceived', label: 'The approval was given', question: () => 'Was it approved?' },
  { value: 'officeHours', label: 'It is office hours', question: () => 'Is it office hours (about 9am to 7pm)?' },
  { value: 'weekend', label: 'It is the weekend', question: () => 'Is it the weekend?' },
];

const choiceLabel = (choices: Choice[], value: string | undefined, fallback: string) => choices.find((c) => c.value === value)?.label ?? value ?? fallback;

export const roleLabel = (role: string | undefined) => (role ? roleDisplayLabel(role) : 'someone');

/** "Wait 3 days", "Wait 1 day and 6 hours", "Wait 12 hours". */
export function formatWait(hours: number | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return 'Wait (how long?)';
  if (hours <= 0) return 'Carry straight on';
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours - days * 24);
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (days === 0) return `Wait ${part(rest, 'hour')}`;
  return rest ? `Wait ${part(days, 'day')} and ${part(rest, 'hour')}` : `Wait ${part(days, 'day')}`;
}

/** The step's name on the canvas: the kind, or what an ACTION actually does. */
export function stepTitle(node: WorkflowNodeDef): string {
  if (node.kind === 'ACTION') {
    const type = node.action?.type;
    if (type === 'approval') return 'Ask for approval';
    if (type === 'webhook') return 'Send to another system';
    if (type && type !== 'notify.customer') return 'Run an action';
  }
  return STEP_KINDS[node.kind]?.title ?? node.kind;
}

/** What the step does, in one plain sentence. */
export function stepSummary(node: WorkflowNodeDef, catalog?: WorkflowCatalog): string {
  switch (node.kind) {
    case 'ENTRY':
      return 'Every new invoice starts here';
    case 'ACTION': {
      const action = node.action;
      if (!action) return 'Choose what this step does';
      if (action.type === 'notify.customer') {
        return `${choiceLabel(TONES, action.tone, 'Reminder')} to the customer ${CHANNEL_SHORT[action.channel ?? 'AUTO'] ?? `by ${action.channel}`}`;
      }
      if (action.type === 'approval') return `Ask the ${roleLabel(action.params?.approverRole as string | undefined ?? 'OWNER').toLowerCase()} to approve`;
      if (action.type === 'webhook') {
        const target = typeof action.params?.connection === 'string' ? action.params.connection : hostOf(action.params?.url);
        return `Send the details to ${target ?? 'another system'}`;
      }
      return catalog?.actions.find((a) => a.type === action.type)?.description || action.type;
    }
    case 'WAIT':
      return formatWait(node.waitHours);
    case 'CONDITION': {
      const condition = node.condition;
      if (!condition) return 'Choose what to check';
      const choice = CONDITION_CHOICES.find((c) => c.value === condition.type);
      if (choice) return choice.question(condition.params);
      const described = catalog?.conditions.find((c) => c.type === condition.type)?.description;
      return described ? `${described.replace(/\.$/, '')}?` : `${condition.type}?`;
    }
    case 'ESCALATE':
      return `Alert your team; the ${roleLabel(node.escalateTo).toLowerCase()} follows up`;
    case 'TERMINAL':
      return `Finished: ${choiceLabel(FINISH_REASONS, node.terminalReason, 'done').toLowerCase()}`;
    default:
      return node.kind;
  }
}

function hostOf(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/** The draft to edit, from the workflow the server has live. */
export function fromPublished(published: PublishedWorkflow): WorkflowGraphDef {
  const nodes = Object.values(published.workflow.nodes);
  const edges = nodes.flatMap((node) =>
    (published.workflow.adjacency?.[node.key] ?? []).map((e) => ({
      from: e.from,
      to: e.to,
      ...(e.when !== undefined ? { when: e.when } : {}),
      ...(e.label ? { label: e.label } : {}),
    })),
  );
  return { key: published.workflow.key, name: published.workflow.name, nodes, edges };
}

const KEY_BASE: Record<StepKind, string> = { ENTRY: 'start', ACTION: 'message', WAIT: 'wait', CONDITION: 'check', ESCALATE: 'alert', TERMINAL: 'finish' };

function freshKey(def: WorkflowGraphDef, kind: StepKind): string {
  const taken = new Set(def.nodes.map((n) => n.key));
  for (let i = 1; ; i++) {
    const key = `${KEY_BASE[kind]}-${i}`;
    if (!taken.has(key)) return key;
  }
}

/** A new step with settings that already publish: no step is ever added half-filled. */
export function newStep(kind: StepKind, def: WorkflowGraphDef): WorkflowNodeDef {
  const key = freshKey(def, kind);
  switch (kind) {
    case 'ACTION':
      return { key, kind, action: { type: 'notify.customer', channel: 'AUTO', tone: 'reminder' } };
    case 'WAIT':
      return { key, kind, waitHours: 72 };
    case 'CONDITION':
      return { key, kind, condition: { type: 'invoice.paid' } };
    case 'ESCALATE':
      return { key, kind, escalateTo: 'OWNER' };
    case 'TERMINAL':
      return { key, kind, terminalReason: 'resolved' };
    default:
      return { key, kind };
  }
}

export const nodeOf = (def: WorkflowGraphDef, key: string) => def.nodes.find((n) => n.key === key);
export const outEdges = (def: WorkflowGraphDef, key: string) => def.edges.filter((e) => e.from === key);

/** The step an edge out of `key` leads to (for a Check, on the given branch). */
export function nextOf(def: WorkflowGraphDef, key: string, when?: boolean): string | undefined {
  const node = nodeOf(def, key);
  return outEdges(def, key).find((e) => (node?.kind === 'CONDITION' ? e.when === when : true))?.to;
}

/** Whether `to` can be reached from `from` by following arrows. */
export function reaches(def: WorkflowGraphDef, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (cur === to) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of outEdges(def, cur)) stack.push(e.to);
  }
  return false;
}

export type EditResult = { def: WorkflowGraphDef; key?: string; error?: undefined } | { error: string; def?: undefined; key?: undefined };

/** Why `from` can't lead to `to`, or null when it can. */
export function connectionProblem(def: WorkflowGraphDef, from: string, to: string): string | null {
  const src = nodeOf(def, from);
  const dst = nodeOf(def, to);
  if (!src || !dst) return 'That step no longer exists.';
  if (from === to) return "A step can't lead to itself.";
  if (dst.kind === 'ENTRY') return 'Nothing can lead back to Start.';
  if (src.kind === 'TERMINAL') return "Finish ends the plan, so it can't lead anywhere.";
  if (reaches(def, to, from)) return 'That would send invoices round in a circle forever. Pick a later step, or add a Finish.';
  return null;
}

/**
 * Make `from` lead to `to`, replacing where it led before. For a Check, `when`
 * picks the branch (yes = true); without it, the branch that is still missing.
 */
export function connect(def: WorkflowGraphDef, from: string, to: string, when?: boolean): EditResult {
  const problem = connectionProblem(def, from, to);
  if (problem) return { error: problem };
  const src = nodeOf(def, from) as WorkflowNodeDef;
  const isCheck = src.kind === 'CONDITION';
  const branch = isCheck ? (when ?? (nextOf(def, from, true) === undefined ? true : false)) : undefined;
  const kept = def.edges.filter((e) => e.from !== from || (isCheck && e.when !== branch));
  const edge: WorkflowEdgeDef = branch === undefined ? { from, to } : { from, to, when: branch };
  return { def: { ...def, edges: [...kept, edge] } };
}

/** Stop `from` leading anywhere (for a Check, only on the given branch). */
export function disconnect(def: WorkflowGraphDef, from: string, when?: boolean): WorkflowGraphDef {
  const isCheck = nodeOf(def, from)?.kind === 'CONDITION';
  return { ...def, edges: def.edges.filter((e) => e.from !== from || (isCheck && e.when !== when)) };
}

/** Why a new step of `kind` can't go right after `after`, or null when it can. */
export function insertProblem(def: WorkflowGraphDef, after: string, kind: StepKind, when?: boolean): string | null {
  const node = nodeOf(def, after);
  if (!node) return 'That step no longer exists.';
  if (node.kind === 'TERMINAL') return 'Nothing comes after Finish.';
  if (kind === 'TERMINAL' && nextOf(def, after, node.kind === 'CONDITION' ? (when ?? true) : undefined)) {
    return 'Finish has to be the last step, and this step already leads somewhere. Pick the last step instead.';
  }
  return null;
}

/**
 * Put a new step of `kind` right after `after`, keeping the chain joined: what
 * `after` led to now follows the new step (on the "yes" branch of a new Check).
 */
export function insertAfter(def: WorkflowGraphDef, after: string, kind: StepKind, when?: boolean): EditResult {
  const problem = insertProblem(def, after, kind, when);
  if (problem) return { error: problem };
  const node = nodeOf(def, after) as WorkflowNodeDef;
  const branch = node.kind === 'CONDITION' ? (when ?? true) : undefined;
  const step = newStep(kind, def);
  const old = def.edges.find((e) => e.from === after && (branch === undefined || e.when === branch));
  const edges = def.edges.filter((e) => e !== old);
  edges.push(branch === undefined ? { from: after, to: step.key } : { from: after, to: step.key, when: branch });
  if (old) edges.push(kind === 'CONDITION' ? { from: step.key, to: old.to, when: true } : { from: step.key, to: old.to });
  return { def: { ...def, nodes: [...def.nodes, step], edges }, key: step.key };
}

/** Add a step that isn't joined to anything yet. */
export function addLoose(def: WorkflowGraphDef, kind: StepKind): EditResult {
  const step = newStep(kind, def);
  return { def: { ...def, nodes: [...def.nodes, step] }, key: step.key };
}

/**
 * Remove a step and its arrows. A step with one way in and one way out is
 * bridged, so removing a Wait from the middle of a chain keeps the chain whole.
 */
export function removeStep(def: WorkflowGraphDef, key: string): EditResult {
  const node = nodeOf(def, key);
  if (!node) return { error: 'That step no longer exists.' };
  if (node.kind === 'ENTRY') return { error: "Start can't be removed; every plan needs one." };
  const outs = outEdges(def, key);
  const bridgeTo = node.kind !== 'CONDITION' && outs.length === 1 ? outs[0].to : undefined;
  const edges = def.edges.flatMap((e) => {
    if (e.from === key) return [];
    if (e.to === key) return bridgeTo ? [{ ...e, to: bridgeTo }] : [];
    return [e];
  });
  return { def: { ...def, nodes: def.nodes.filter((n) => n.key !== key), edges } };
}

/** Replace one step with what `change` makes of it. */
export function updateStep(def: WorkflowGraphDef, key: string, change: (node: WorkflowNodeDef) => WorkflowNodeDef): WorkflowGraphDef {
  return { ...def, nodes: def.nodes.map((n) => (n.key === key ? change(n) : n)) };
}

/** Steps in the order an invoice meets them (yes before no), then any step nothing leads to. */
export function runOrder(def: WorkflowGraphDef): string[] {
  const entry = def.nodes.find((n) => n.kind === 'ENTRY');
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    order.push(key);
    const outs = [...outEdges(def, key)].sort((a, b) => Number(b.when === true) - Number(a.when === true));
    for (const e of outs) visit(e.to);
  };
  if (entry) visit(entry.key);
  for (const n of def.nodes) if (!seen.has(n.key)) order.push(n.key);
  return order;
}

export interface Problem {
  nodeKey?: string;
  message: string;
}

/**
 * What would stop this plan publishing, in plain words, in the order an invoice
 * meets the steps. Mirrors the server's compiler and node checks; the server
 * still has the last word when the plan is checked or published.
 */
export function findProblems(def: WorkflowGraphDef, catalog?: WorkflowCatalog): Problem[] {
  const problems: Problem[] = [];
  const entries = def.nodes.filter((n) => n.kind === 'ENTRY');
  if (entries.length !== 1) problems.push({ message: entries.length ? 'The plan has more than one Start.' : 'The plan needs a Start.' });
  if (!def.name?.trim()) problems.push({ message: 'Give the plan a name.' });
  const reachable = new Set(entries[0] ? def.nodes.filter((n) => reaches(def, entries[0].key, n.key)).map((n) => n.key) : []);

  for (const key of runOrder(def)) {
    const node = nodeOf(def, key) as WorkflowNodeDef;
    const outs = outEdges(def, key);
    const add = (message: string) => problems.push({ nodeKey: key, message });
    if (node.kind !== 'ENTRY' && !reachable.has(key)) add('Nothing leads to this step. Connect a step to it, or remove it.');
    if (node.kind === 'TERMINAL') {
      if (outs.length) add('Finish has to be the last step; remove the arrow out of it.');
      continue;
    }
    if (node.kind === 'CONDITION') {
      const yes = outs.filter((e) => e.when === true).length;
      const no = outs.filter((e) => e.when === false).length;
      if (!node.condition?.type) add('Choose what to check.');
      if (yes === 0) add('Choose where to go if the answer is yes.');
      if (no === 0) add('Choose where to go if the answer is no.');
      if (yes > 1 || no > 1 || outs.length > yes + no) add('This check has extra arrows; keep one for yes and one for no.');
      const contract = catalog?.conditions.find((c) => c.type === node.condition?.type);
      for (const [param, spec] of Object.entries(contract?.params ?? {})) {
        const value = node.condition?.params?.[param];
        if (spec.required && (value === undefined || value === '')) add(`Fill in "${CONDITION_CHOICES.find((c) => c.value === node.condition?.type)?.number?.label ?? param}".`);
      }
      continue;
    }
    if (outs.length === 0) add('Choose what happens after this step.');
    if (outs.length > 1) add('This step leads to more than one step; keep one.');
    if (node.kind === 'ACTION') {
      if (!node.action?.type) add('Choose what this step does.');
      const params = node.action?.params ?? {};
      if (node.action?.type === 'webhook' && !params.connection && !params.url) add('Enter a saved connection or a web address to send to.');
      if (node.action?.type === 'approval') {
        const next = outs[0] ? nodeOf(def, outs[0].to) : undefined;
        if (next?.kind !== 'CONDITION' || next.condition?.type !== 'approvalReceived') {
          add('After asking for approval, the next step must be a Check "Was it approved?", so a refusal stops the plan.');
        }
      }
    }
    if (node.kind === 'WAIT' && (node.waitHours == null || !Number.isFinite(node.waitHours) || node.waitHours < 0)) add('Set how long to wait.');
    if (node.kind === 'ESCALATE' && !node.escalateTo) add('Choose who follows up.');
  }
  return problems;
}

export interface Point {
  x: number;
  y: number;
}

const ROW = 130;
const COL = 260;

/**
 * A tidy top-to-bottom layout: each step one row below the furthest step that
 * leads to it, sitting under the steps that lead to it, yes-branches on the left.
 */
export function layoutGraph(def: WorkflowGraphDef): Record<string, Point> {
  const order = runOrder(def);
  const rank = new Map(order.map((k, i) => [k, i]));
  const entry = def.nodes.find((n) => n.kind === 'ENTRY')?.key;
  const depth = new Map<string, number>();
  if (entry) {
    // Longest path from Start over the reachable steps (Kahn order; plans are acyclic).
    const live = new Set(order.filter((k) => reaches(def, entry, k)));
    const indegree = new Map([...live].map((k) => [k, def.edges.filter((e) => e.to === k && live.has(e.from)).length]));
    const queue = [entry];
    depth.set(entry, 0);
    while (queue.length) {
      const cur = queue.shift() as string;
      for (const e of outEdges(def, cur)) {
        if (!live.has(e.to)) continue;
        depth.set(e.to, Math.max(depth.get(e.to) ?? 0, (depth.get(cur) ?? 0) + 1));
        indegree.set(e.to, (indegree.get(e.to) ?? 1) - 1);
        if (indegree.get(e.to) === 0) queue.push(e.to);
      }
    }
    // A loop (which publishing refuses) leaves steps unvisited; place them by run order.
    for (const k of live) if (!depth.has(k)) depth.set(k, (rank.get(k) ?? 0) + 1);
  }
  const deepest = Math.max(-1, ...depth.values());
  const loose = order.filter((k) => !depth.has(k));
  loose.forEach((k) => depth.set(k, deepest + 1));

  const layers: string[][] = [];
  for (const k of order) {
    const d = depth.get(k) as number;
    (layers[d] ??= []).push(k);
  }

  const pos: Record<string, Point> = {};
  layers.forEach((layer, d) => {
    if (!layer) return;
    const want = layer.map((k) => {
      const parents = def.edges.filter((e) => e.to === k && pos[e.from]);
      const x = parents.length ? parents.reduce((sum, e) => sum + pos[e.from].x, 0) / parents.length : 0;
      // Yes-branches lean left, no-branches right, so the two ways out of a Check fan apart.
      const lean = parents.some((e) => e.when === true) ? -1 : parents.some((e) => e.when === false) ? 1 : 0;
      return { k, x, lean };
    });
    want.sort((a, b) => a.x - b.x || a.lean - b.lean || (rank.get(a.k) ?? 0) - (rank.get(b.k) ?? 0));
    const xs: number[] = [];
    want.forEach((w, i) => xs.push(i === 0 ? w.x : Math.max(w.x, xs[i - 1] + COL)));
    const shift = want.reduce((sum, w, i) => sum + (w.x - xs[i]), 0) / want.length;
    want.forEach((w, i) => (pos[w.k] = { x: Math.round(xs[i] + shift), y: d * ROW }));
  });
  return pos;
}

/** JSON with object keys sorted at every level, so key order never makes two equal values differ. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return `{${entries.sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Two drafts mean the same plan (ignoring the order steps and arrows were added in). */
export function samePlan(a: WorkflowGraphDef, b: WorkflowGraphDef): boolean {
  const norm = (def: WorkflowGraphDef) =>
    stableJson({
      name: def.name,
      nodes: def.nodes.map(stableJson).sort(),
      edges: def.edges.map((e) => `${e.from}>${e.to}>${String(e.when)}`).sort(),
    });
  return norm(a) === norm(b);
}

export interface StoredDraft {
  /** The live version this draft was started from; a draft of an older version is dropped. */
  baseVersion: number;
  def: WorkflowGraphDef;
  positions: Record<string, Point>;
  savedAt: string;
}

export const draftStorageKey = (companyId: string | null | undefined, workflowKey: string) => `retail-ims-workflow-draft:${companyId ?? 'company'}:${workflowKey}`;

/** The unpublished draft this browser kept for `baseVersion`, if any. Storage may be missing or blocked. */
export function loadDraft(storageKey: string, baseVersion: number): StoredDraft | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const draft = JSON.parse(raw) as StoredDraft;
    const ok = draft && draft.baseVersion === baseVersion && Array.isArray(draft.def?.nodes) && Array.isArray(draft.def?.edges);
    return ok ? draft : null;
  } catch {
    return null;
  }
}

export function saveDraft(storageKey: string, draft: StoredDraft): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(draft));
  } catch {
    /* private browsing or full storage: the draft just isn't kept */
  }
}

export function clearDraft(storageKey: string): void {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    /* nothing to clear */
  }
}
