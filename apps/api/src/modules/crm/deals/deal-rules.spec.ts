import { STARTER_SETUP, crmSetupSchema, type CrmSetup } from '../setup/crm-setup.schema';
import { withStageMerged } from '../setup/stage-merge';
import { askedBy, discountOf, fits, madeWorse, newlyFit, rulesBefore, type DealRule } from './deal-rules';

const [A, B, C] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const rule = (by: DealRule['by'], from: number, more: Partial<DealRule> = {}): DealRule => ({ by, from, stages: [], approverIds: [A], ...more });
const stage = (key: string) => STARTER_SETUP.pipelines[0]!.stages.find((one) => one.key === key)!;

describe('the discount of a deal', () => {
  it('is the deepest cut of a product, exactly', () => {
    expect(discountOf([{ quantity: 1, price: 90, normal: 100 }], 90)).toBe(10);
    expect(discountOf([{ quantity: 10, price: 100, normal: 100 }, { quantity: 1, price: 60, normal: 100 }], 1060)).toBe(40);
  });
  it('is not hidden by a total with tax in it, nor by a low worth beside full prices', () => {
    expect(discountOf([{ quantity: 2, price: 80, normal: 100 }], 188.8)).toBe(20);
    expect(discountOf([{ quantity: 2, price: 100, normal: 100 }], 150)).toBe(25);
    expect(discountOf([{ quantity: 2, price: null, normal: 100 }], 150)).toBe(25);
  });
  it('is none when more was asked, and unknown without products or a normal price', () => {
    expect(discountOf([{ quantity: 1, price: 120, normal: 100 }], 120)).toBe(0);
    expect(discountOf([], 500)).toBeNull();
    expect(discountOf([{ quantity: 1, price: null, normal: 0 }], 500)).toBeNull();
    expect(discountOf([{ quantity: 1, price: null, normal: 100 }], null)).toBeNull();
  });
});

describe('which rules hold', () => {
  it('before a deal is won, or before the stages that are named', () => {
    const setup = { dealRules: [rule('amount', 100), rule('discount', 10, { stages: ['sales:negotiation'] })] };
    expect(rulesBefore(setup, 'sales', stage('won')).map((one) => one.by)).toEqual(['amount']);
    expect(rulesBefore(setup, 'sales', stage('negotiation')).map((one) => one.by)).toEqual(['discount']);
    expect(rulesBefore(setup, 'export', stage('negotiation'))).toEqual([]);
    expect(rulesBefore(setup, 'sales', stage('lost'))).toEqual([]);
  });
  it('asks everybody of every rule that fits, once', () => {
    const rules = [rule('amount', 100, { approverIds: [A, B] }), rule('amount', 1000, { approverIds: [B, C] }), rule('discount', 10, { approverIds: [C] })];
    const asked = (amount: number, discount: number | null) => askedBy(rules.filter((one) => fits(one, { amount, discount })));
    expect(asked(99, null)).toEqual([]);
    expect(asked(100, 9.99)).toEqual([A, B]);
    expect(asked(1000, 10)).toEqual([A, B, C]);
  });
  it('tells a change that goes further than what was agreed to', () => {
    const rules = [rule('amount', 100)];
    const at = (amount: number | null) => ({ amount, discount: null });
    expect([madeWorse(rules, at(150), at(200)), madeWorse(rules, at(200), at(150)), madeWorse(rules, at(50), at(99)), madeWorse(rules, at(null), at(100))].map((one) => one.length)).toEqual([1, 0, 0, 1]);
    expect([newlyFit(rules, at(150), at(200)), newlyFit(rules, at(50), at(200))].map((one) => one.length)).toEqual([0, 1]);
  });
});

describe('rules in the setup', () => {
  const problems = (dealRules: unknown[], more: Partial<CrmSetup> = {}) => crmSetupSchema.safeParse({ ...STARTER_SETUP, ...more, dealRules }).error?.issues.map((one) => one.message) ?? [];
  it('are refused where nothing may stand in the way of a deal, or nobody is named', () => {
    expect(problems([rule('amount', 100), rule('discount', 10, { stages: ['sales:negotiation'], approverIds: [A, B] })])).toEqual([]);
    expect(problems([rule('amount', 100, { stages: ['sales:lost'] })])[0]).toMatch(/how a sale is lost/);
    expect(problems([rule('amount', 100, { stages: ['sales:new'] })])[0]).toMatch(/where a deal starts/);
    expect(problems([rule('amount', 100, { stages: ['sales:gone'] })])[0]).toMatch(/not there/);
    expect(problems([rule('discount', 120)])[0]).toMatch(/100/);
    for (const approverIds of [[], [A, B, C], [A, A]]) expect(problems([rule('amount', 100, { approverIds })])).toHaveLength(1);
  });
  it('follow a stage that is merged', () => {
    const setup = { ...STARTER_SETUP, dealRules: [rule('amount', 1, { stages: ['sales:quoted', 'sales:negotiation'] }), rule('amount', 1)] };
    expect(withStageMerged(setup, { pipelineKey: 'sales', from: 'quoted', into: 'negotiation' }).dealRules.map((one) => one.stages)).toEqual([['sales:negotiation'], []]);
  });
  it('came later: a document from before has none', () => {
    const { dealRules: _none, ...old } = STARTER_SETUP;
    expect(crmSetupSchema.parse(old).dealRules).toEqual([]);
  });
});
