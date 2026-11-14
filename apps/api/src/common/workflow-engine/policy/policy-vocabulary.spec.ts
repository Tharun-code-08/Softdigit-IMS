import { actionIssues, conditionIssues, policyVocabulary } from './policy-vocabulary';

const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('policy vocabulary', () => {
  it('accepts conditions built from known facts and comparators', () => {
    expect(conditionIssues('dunning', { fact: 'amount', op: 'gte', value: 50_000 })).toEqual([]);
    expect(
      conditionIssues('dunning', {
        all: [
          { fact: 'daysOverdue', op: 'gt', value: 30 },
          { any: [{ fact: 'tone', op: 'in', value: ['firm', 'final'] }, { not: { fact: 'audience', op: 'eq', value: 'staff' } }] },
        ],
      }),
    ).toEqual([]);
  });

  it('refuses unknown facts, comparators and free-form expressions', () => {
    expect(codes(conditionIssues('dunning', { fact: 'po.totalValue', op: 'gte', value: 1 }))).toEqual(['UNKNOWN_FACT']);
    expect(codes(conditionIssues('dunning', { fact: 'customerTier', op: 'eq', value: 'VIP' }))).toEqual(['UNKNOWN_FACT']);
    expect(codes(conditionIssues('dunning', { fact: 'amount', op: 'like', value: 1 }))).toEqual(['UNKNOWN_COMPARATOR']);
    expect(codes(conditionIssues('dunning', 'amount > 50000'))).toEqual(['NOT_A_CONDITION']);
    expect(codes(conditionIssues('dunning', { fact: 'amount', op: 'gt', value: 1, script: 'x' }))).toEqual(['UNKNOWN_KEY']);
    expect(codes(conditionIssues('dunning', { all: [{ fact: 'amount', op: 'gt', value: 1 }], any: [] }))).toEqual(['MIXED_NODE']);
  });

  it('checks values against the fact type', () => {
    expect(codes(conditionIssues('dunning', { fact: 'amount', op: 'gt', value: '50000' }))).toEqual(['BAD_VALUE']);
    expect(codes(conditionIssues('dunning', { fact: 'tone', op: 'eq', value: 'angry' }))).toEqual(['BAD_VALUE']);
    expect(codes(conditionIssues('dunning', { fact: 'tone', op: 'gt', value: 'firm' }))).toEqual(['BAD_COMPARATOR']);
    expect(codes(conditionIssues('dunning', { fact: 'amount', op: 'in', value: [] }))).toEqual(['BAD_VALUE']);
    expect(codes(conditionIssues('dunning', { fact: 'amount', op: 'in', value: [1, 'two'] }))).toEqual(['BAD_VALUE']);
  });

  it('caps size and depth, and reports every problem with its path', () => {
    const pred = { fact: 'amount', op: 'gt', value: 1 };
    expect(codes(conditionIssues('dunning', { any: Array(51).fill(pred) }))).toEqual(['TOO_MANY']);
    let deep: unknown = pred;
    for (let i = 0; i < 12; i++) deep = { not: deep };
    expect(codes(conditionIssues('dunning', deep))).toEqual(['TOO_DEEP']);
    const issues = conditionIssues('dunning', { all: [{ fact: 'nope', op: 'eq', value: 1 }, { fact: 'amount', op: 'gt', value: 'x' }] });
    expect(issues.map((i) => i.path)).toEqual(['condition.all[0].fact', 'condition.all[1].value']);
  });

  it('accepts only the action fields the pipeline applies', () => {
    expect(actionIssues({ suppress: true })).toEqual([]);
    expect(actionIssues({ channel: 'EMAIL', priority: 'HIGH', maxPerDay: 2 })).toEqual([]);
    expect(codes(actionIssues({}))).toEqual(['EMPTY_ACTION']);
    expect(codes(actionIssues({ escalateAfterHours: 24 }))).toEqual(['UNKNOWN_ACTION']);
    expect(codes(actionIssues({ channel: 'SMS', maxPerDay: -1, suppress: 'yes' }))).toEqual(['BAD_VALUE', 'BAD_VALUE', 'BAD_VALUE']);
  });

  it('describes itself for an editor', () => {
    const vocab = policyVocabulary();
    expect(vocab.scopes.map((s) => s.scope)).toEqual(['dunning', 'purchaseOrder']);
    expect(vocab.scopes[0].facts.map((f) => f.name)).toContain('amount');
    expect(vocab.actions.map((a) => a.name)).toEqual(['suppress', 'channel', 'maxPerDay', 'priority', 'requiresApproval', 'approvalCount', 'approvalRole']);
  });
});
