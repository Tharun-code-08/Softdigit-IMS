import { effectiveTrigger } from '../graph/workflow-validation';
import { BUILTIN_TRIGGERS, TriggerRegistry } from './trigger-registry';

describe('TriggerRegistry', () => {
  const triggers = new TriggerRegistry();

  it('describes every trigger with its version, parameters, key, and whether it starts anything yet', () => {
    const catalog = triggers.describe();
    expect(catalog.map((t) => t.type)).toEqual([...BUILTIN_TRIGGERS.map((t) => t.type)].sort());
    expect(catalog.find((t) => t.type === 'invoice.due')).toMatchObject({ executable: true, version: 1, strict: true, params: {}, workflowKey: 'invoice-dunning' });
    for (const t of catalog.filter((x) => x.type !== 'invoice.due')) {
      expect(t).toMatchObject({ executable: false, workflowKey: null });
      expect(t.description).toMatch(/Not wired yet/);
    }
  });

  it('finds the trigger a workflow runs on: the one it names, else the one its key implies', () => {
    expect(triggers.forKey('invoice-dunning')?.type).toBe('invoice.due');
    expect(triggers.forKey('anything-else')).toBeUndefined();
    expect(effectiveTrigger({ key: 'invoice-dunning' }, triggers)?.type).toBe('invoice.due');
    expect(effectiveTrigger({ key: 'restock', trigger: { type: 'stock.fell-below-minimum' } }, triggers)?.executable).toBe(false);
    expect(effectiveTrigger({ key: 'restock' }, triggers)).toBeUndefined();
    expect(effectiveTrigger({ key: 'restock', trigger: { type: 'nope' } }, triggers)).toBeUndefined();
  });

  it('takes a new trigger without touching the engine', () => {
    const local = new TriggerRegistry();
    local.register({ type: 'e2e.tick', executable: true, contract: { version: 3, strict: false, params: {}, description: 'test' } });
    expect(local.has('e2e.tick')).toBe(true);
    expect(local.contractOf('e2e.tick')?.version).toBe(3);
    expect(triggers.has('e2e.tick')).toBe(false);
  });
});
