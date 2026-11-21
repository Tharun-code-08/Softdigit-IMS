import { afterEach, describe, expect, it } from 'vitest';
import type { PublishedWorkflow, WorkflowCatalog, WorkflowGraphDef } from '@/api/workflow-engine';
import {
  ADDABLE_KINDS,
  addLoose,
  clearDraft,
  connect,
  connectionProblem,
  disconnect,
  draftStorageKey,
  findProblems,
  formatWait,
  fromPublished,
  insertAfter,
  insertProblem,
  layoutGraph,
  loadDraft,
  newStep,
  nextOf,
  removeStep,
  runOrder,
  samePlan,
  saveDraft,
  stepSummary,
  stepTitle,
} from './workflow-graph';

/** Start → message → wait → paid? (yes: done, no: alert → unresolved). */
const plan = (): WorkflowGraphDef => ({
  key: 'invoice-dunning',
  name: 'Reminders',
  nodes: [
    { key: 'entry', kind: 'ENTRY' },
    { key: 'remind', kind: 'ACTION', action: { type: 'notify.customer', channel: 'AUTO', tone: 'friendly' } },
    { key: 'wait', kind: 'WAIT', waitHours: 72 },
    { key: 'paid', kind: 'CONDITION', condition: { type: 'invoice.paid' } },
    { key: 'done', kind: 'TERMINAL', terminalReason: 'paid' },
    { key: 'alert', kind: 'ESCALATE', escalateTo: 'ACCOUNTANT' },
    { key: 'stuck', kind: 'TERMINAL', terminalReason: 'unresolved' },
  ],
  edges: [
    { from: 'entry', to: 'remind' },
    { from: 'remind', to: 'wait' },
    { from: 'wait', to: 'paid' },
    { from: 'paid', to: 'done', when: true },
    { from: 'paid', to: 'alert', when: false },
    { from: 'alert', to: 'stuck' },
  ],
});

const catalog: WorkflowCatalog = {
  actions: [{ type: 'notify.customer', executable: true, version: 1, description: 'Send', params: {}, strict: false }],
  conditions: [
    { type: 'invoice.paid', version: 1, description: 'The invoice is paid.', params: {}, strict: true },
    { type: 'amount.gt', version: 1, description: 'The amount due is greater than value.', params: { value: { type: 'number', required: true, description: 'The threshold' } }, strict: true },
  ],
  triggers: [],
};

describe('plain-language summaries', () => {
  it('describes every kind of step in everyday words', () => {
    const def = plan();
    const say = (key: string) => stepSummary(def.nodes.find((n) => n.key === key)!, catalog);
    expect(say('entry')).toBe('Every new invoice starts here');
    expect(say('remind')).toBe('Friendly reminder to the customer by WhatsApp or email');
    expect(say('wait')).toBe('Wait 3 days');
    expect(say('paid')).toBe('Has the invoice been paid?');
    expect(say('alert')).toBe('Alert your team; the accountant follows up');
    expect(say('done')).toBe('Finished: paid');
    expect(say('stuck')).toBe('Finished: still unpaid');
  });

  it('formats waits in days and hours', () => {
    expect(formatWait(24)).toBe('Wait 1 day');
    expect(formatWait(30)).toBe('Wait 1 day and 6 hours');
    expect(formatWait(5)).toBe('Wait 5 hours');
    expect(formatWait(0)).toBe('Carry straight on');
    expect(formatWait(undefined)).toBe('Wait (how long?)');
  });

  it('names checks with a number in them, and falls back to the catalog for unknown ones', () => {
    expect(stepSummary({ key: 'c', kind: 'CONDITION', condition: { type: 'amount.gt', params: { value: 50000 } } })).toBe('Is more than ₹50,000 due?');
    expect(stepSummary({ key: 'c', kind: 'CONDITION', condition: { type: 'amount.gt' } })).toBe('Is more than ₹… due?');
    const custom: WorkflowCatalog = { ...catalog, conditions: [{ type: 'vip', version: 1, description: 'The customer is a VIP.', params: {}, strict: true }] };
    expect(stepSummary({ key: 'c', kind: 'CONDITION', condition: { type: 'vip' } }, custom)).toBe('The customer is a VIP?');
  });

  it('titles an action by what it does', () => {
    expect(stepTitle({ key: 'a', kind: 'ACTION', action: { type: 'notify.customer' } })).toBe('Send a message');
    expect(stepTitle({ key: 'a', kind: 'ACTION', action: { type: 'approval' } })).toBe('Ask for approval');
    expect(stepTitle({ key: 'a', kind: 'ACTION', action: { type: 'webhook' } })).toBe('Send to another system');
    expect(stepTitle({ key: 'w', kind: 'WAIT' })).toBe('Wait');
  });
});

describe('fromPublished', () => {
  it('rebuilds the arrows from the compiled adjacency', () => {
    const def = plan();
    const published: PublishedWorkflow = {
      graphId: 'g1',
      version: 3,
      workflow: {
        key: def.key,
        name: def.name,
        entryKey: 'entry',
        nodes: Object.fromEntries(def.nodes.map((n) => [n.key, n])),
        adjacency: Object.fromEntries(def.nodes.map((n) => [n.key, def.edges.filter((e) => e.from === n.key)])),
      },
    };
    expect(samePlan(fromPublished(published), def)).toBe(true);
  });
});

describe('new steps', () => {
  it('arrive with settings that already publish', () => {
    for (const kind of ADDABLE_KINDS) {
      const result = addLoose(plan(), kind);
      const added = result.def!.nodes.find((n) => n.key === result.key)!;
      const problems = findProblems(result.def!, catalog).filter((p) => p.nodeKey === added.key);
      // Only the wiring is missing, never a setting.
      expect(problems.every((p) => /leads to|Choose where|what happens after/i.test(p.message))).toBe(true);
    }
  });

  it('get keys that do not clash', () => {
    const def = plan();
    const first = newStep('WAIT', def);
    const second = newStep('WAIT', { ...def, nodes: [...def.nodes, first] });
    expect(first.key).toBe('wait-1');
    expect(second.key).toBe('wait-2');
  });
});

describe('connecting steps', () => {
  it('replaces where a step led before', () => {
    const next = connect(plan(), 'remind', 'paid').def!;
    expect(nextOf(next, 'remind')).toBe('paid');
    expect(next.edges.filter((e) => e.from === 'remind')).toHaveLength(1);
  });

  it('sets one branch of a check without touching the other', () => {
    const next = connect(plan(), 'paid', 'stuck', false).def!;
    expect(nextOf(next, 'paid', false)).toBe('stuck');
    expect(nextOf(next, 'paid', true)).toBe('done');
  });

  it('fills the missing branch when none is named', () => {
    const half = disconnect(plan(), 'paid', true);
    expect(nextOf(connect(half, 'paid', 'stuck').def!, 'paid', true)).toBe('stuck');
  });

  it('refuses loops, arrows into Start and arrows out of Finish, saying why', () => {
    expect(connect(plan(), 'wait', 'remind').error).toMatch(/circle/);
    expect(connect(plan(), 'remind', 'entry').error).toMatch(/Start/);
    expect(connect(plan(), 'done', 'stuck').error).toMatch(/Finish/);
    expect(connectionProblem(plan(), 'wait', 'wait')).toMatch(/itself/);
    expect(connectionProblem(plan(), 'remind', 'alert')).toBeNull();
  });
});

describe('insertAfter', () => {
  it('keeps the chain joined', () => {
    const result = insertAfter(plan(), 'remind', 'WAIT');
    const def = result.def!;
    expect(nextOf(def, 'remind')).toBe(result.key);
    expect(nextOf(def, result.key!)).toBe('wait');
    expect(findProblems(def, catalog)).toEqual([]);
  });

  it('puts a new check on the yes path, leaving its no path for the person to choose', () => {
    const result = insertAfter(plan(), 'remind', 'CONDITION');
    expect(nextOf(result.def!, result.key!, true)).toBe('wait');
    expect(findProblems(result.def!, catalog)).toEqual([{ nodeKey: result.key, message: 'Choose where to go if the answer is no.' }]);
  });

  it('adds on the branch of a check it is asked to', () => {
    const result = insertAfter(plan(), 'paid', 'ACTION', false);
    expect(nextOf(result.def!, 'paid', false)).toBe(result.key);
    expect(nextOf(result.def!, result.key!)).toBe('alert');
    expect(nextOf(result.def!, 'paid', true)).toBe('done');
  });

  it('only lets Finish go where nothing follows', () => {
    expect(insertProblem(plan(), 'remind', 'TERMINAL')).toMatch(/last step/);
    expect(insertProblem(plan(), 'done', 'WAIT')).toMatch(/after Finish/);
    const open = disconnect(plan(), 'alert');
    expect(insertAfter(open, 'alert', 'TERMINAL').error).toBeUndefined();
  });
});

describe('removeStep', () => {
  it('bridges a step with one way in and one way out', () => {
    const def = removeStep(plan(), 'wait').def!;
    expect(nextOf(def, 'remind')).toBe('paid');
    expect(findProblems(def, catalog)).toEqual([]);
  });

  it('keeps a branch when it bridges', () => {
    const def = removeStep(plan(), 'alert').def!;
    expect(nextOf(def, 'paid', false)).toBe('stuck');
  });

  it('does not bridge a check, and never removes Start', () => {
    const def = removeStep(plan(), 'paid').def!;
    expect(nextOf(def, 'wait')).toBeUndefined();
    expect(removeStep(plan(), 'entry').error).toMatch(/Start/);
  });
});

describe('findProblems', () => {
  it('finds nothing wrong with a complete plan', () => {
    expect(findProblems(plan(), catalog)).toEqual([]);
  });

  it('explains each problem the server would refuse, on the step it belongs to', () => {
    const def = plan();
    def.nodes.push({ key: 'lost', kind: 'WAIT', waitHours: 24 });
    def.nodes.push({ key: 'big', kind: 'CONDITION', condition: { type: 'amount.gt' } });
    def.edges = def.edges.filter((e) => !(e.from === 'paid' && e.when === false));
    def.edges.push({ from: 'big', to: 'done', when: true });
    const problems = findProblems(def, catalog);
    expect(problems).toEqual(
      expect.arrayContaining([
        { nodeKey: 'paid', message: 'Choose where to go if the answer is no.' },
        { nodeKey: 'alert', message: 'Nothing leads to this step. Connect a step to it, or remove it.' },
        { nodeKey: 'lost', message: 'Choose what happens after this step.' },
        { nodeKey: 'big', message: 'Fill in "Amount (₹)".' },
      ]),
    );
  });

  it('asks for the approval check after an approval', () => {
    const result = insertAfter(plan(), 'remind', 'ACTION');
    const def = { ...result.def!, nodes: result.def!.nodes.map((n) => (n.key === result.key ? { ...n, action: { type: 'approval', params: { approverRole: 'OWNER' } } } : n)) };
    expect(findProblems(def, catalog).map((p) => p.message)).toContain('After asking for approval, the next step must be a Check "Was it approved?", so a refusal stops the plan.');
  });

  it('needs a name', () => {
    expect(findProblems({ ...plan(), name: ' ' }, catalog)).toEqual([{ message: 'Give the plan a name.' }]);
  });
});

describe('runOrder and layoutGraph', () => {
  it('lists steps in the order an invoice meets them, yes before no', () => {
    expect(runOrder(plan())).toEqual(['entry', 'remind', 'wait', 'paid', 'done', 'alert', 'stuck']);
  });

  it('lays steps out top to bottom, without two steps in one spot', () => {
    const pos = layoutGraph(plan());
    expect(pos.entry.y).toBeLessThan(pos.remind.y);
    expect(pos.remind.y).toBeLessThan(pos.wait.y);
    expect(pos.paid.y).toBeLessThan(pos.done.y);
    expect(pos.done.x).toBeLessThan(pos.alert.x);
    const spots = Object.values(pos).map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('places steps nothing leads to below the plan', () => {
    const def = addLoose(plan(), 'WAIT');
    const pos = layoutGraph(def.def!);
    expect(pos[def.key!].y).toBeGreaterThan(Math.max(...Object.entries(pos).filter(([k]) => k !== def.key).map(([, p]) => p.y)));
  });
});

describe('samePlan', () => {
  it('sees a change deep inside a step', () => {
    const changed = plan();
    changed.nodes = changed.nodes.map((n) => (n.key === 'remind' ? { ...n, action: { ...n.action!, type: 'approval' } } : n));
    expect(samePlan(plan(), changed)).toBe(false);
    const param = plan();
    param.nodes = param.nodes.map((n) => (n.key === 'paid' ? { ...n, condition: { type: 'invoice.paid', params: { value: 1 } } } : n));
    expect(samePlan(plan(), param)).toBe(false);
  });

  it('ignores the order of keys, steps and arrows, and unset fields', () => {
    const shuffled = plan();
    shuffled.nodes = [...shuffled.nodes].reverse().map((n) => (n.key === 'remind' ? { action: { tone: 'friendly', channel: 'AUTO', type: 'notify.customer' }, kind: n.kind, key: n.key, label: undefined } : n));
    shuffled.edges = [...shuffled.edges].reverse();
    expect(samePlan(plan(), shuffled)).toBe(true);
  });
});

describe('drafts in the browser', () => {
  const key = draftStorageKey('company-1', 'invoice-dunning');
  afterEach(() => clearDraft(key));

  it('keeps a draft for the version it was started from only', () => {
    saveDraft(key, { baseVersion: 2, def: plan(), positions: {}, savedAt: '2026-01-01T00:00:00Z' });
    expect(loadDraft(key, 2)?.def.name).toBe('Reminders');
    expect(loadDraft(key, 3)).toBeNull();
  });

  it('ignores a broken stored draft', () => {
    window.localStorage.setItem(key, '{not json');
    expect(loadDraft(key, 1)).toBeNull();
  });

  it('keeps drafts of different companies apart', () => {
    expect(draftStorageKey('a', 'invoice-dunning')).not.toBe(draftStorageKey('b', 'invoice-dunning'));
  });
});
