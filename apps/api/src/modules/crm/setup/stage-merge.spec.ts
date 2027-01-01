import { STARTER_SETUP, crmSetupSchema, type CrmSetup } from './crm-setup.schema';
import { mergeProblem, withStageMerged } from './stage-merge';

const sales = STARTER_SETUP.pipelines[0]!;
const merge = (from: string, into: string) => ({ pipelineKey: 'sales', from, into });
const moves = (to: string) => ({ key: 'a', name: 'A', active: true, activeSince: null, trigger: { type: 'deal_stage' as const, to }, when: [], steps: [{ kind: 'do' as const, action: 'label' as const, label: 'x' }] });

describe('merging one sales stage into another', () => {
  it('never wins, loses or hides a deal', () => {
    expect(mergeProblem(STARTER_SETUP, merge('quoted', 'negotiation'))).toBeNull();
    for (const [from, into, why] of [['quoted', 'won', /do not mean the same/], ['won', 'lost', /do not mean the same/], ['quoted', 'quoted', /another/], ['quoted', 'gone', /does not exist/], ['gone', 'quoted', /does not exist/]] as const) expect(mergeProblem(STARTER_SETUP, merge(from, into))).toMatch(why);
    const off: CrmSetup = { ...STARTER_SETUP, pipelines: [{ ...sales, stages: sales.stages.map((one) => (one.key === 'negotiation' ? { ...one, active: false } : one)) }] };
    expect(mergeProblem(off, merge('quoted', 'negotiation'))).toMatch(/switched off/);
    // Out of a stage that is off already is how deals left in it come back into sight.
    expect(mergeProblem(off, merge('negotiation', 'quoted'))).toBeNull();
  });

  it('keeps the key of the stage, and takes along what named it', () => {
    const merged = withStageMerged({ ...STARTER_SETUP, automations: [moves('quoted'), { ...moves('won'), key: 'b' }] }, merge('quoted', 'negotiation'));
    expect(merged.pipelines[0]!.stages.map((one) => [one.key, one.active])).toEqual([['new', true], ['quoted', false], ['negotiation', true], ['won', true], ['lost', true]]);
    expect(merged.automations.map((one) => one.trigger.to)).toEqual(['negotiation', 'won']);
    expect(crmSetupSchema.safeParse(merged).success).toBe(true);
  });

  it('leaves an automation alone that may mean the stage of another pipeline', () => {
    const two: CrmSetup = { ...STARTER_SETUP, pipelines: [sales, { ...sales, key: 'export', name: 'Export' }], automations: [moves('quoted')] };
    expect(withStageMerged(two, merge('quoted', 'negotiation')).automations[0]!.trigger.to).toBe('quoted');
  });
});
