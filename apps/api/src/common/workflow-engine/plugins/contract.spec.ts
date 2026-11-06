import { ActionRegistry } from './action-registry';
import { ConditionRegistry } from './condition-registry';
import { OPEN_CONTRACT, validateParams, type Contract } from './contract';

const contract: Contract = {
  version: 1,
  strict: true,
  description: 'test',
  params: { value: { type: 'number', required: true, description: 'v' }, note: { type: 'string', description: 'n' } },
};

describe('connector contract', () => {
  it('accepts parameters that match', () => {
    expect(validateParams(contract, { value: 3, note: 'x' }, 'T')).toEqual([]);
    expect(validateParams(contract, { value: 3 }, 'T')).toEqual([]);
  });

  it('reports every missing, mistyped and unknown parameter', () => {
    const issues = validateParams(contract, { note: 7, vlaue: 3 }, 'Condition "x"');
    expect(issues.map((i) => [i.code, i.param])).toEqual([
      ['MISSING_PARAM', 'value'],
      ['BAD_PARAM', 'note'],
      ['UNKNOWN_PARAM', 'vlaue'],
    ]);
    expect(issues[2].message).toMatch(/has no parameter "vlaue" \(it takes value, note\)/);
  });

  it('tells arrays and null apart from objects', () => {
    const c: Contract = { ...contract, params: { headers: { type: 'object', description: 'h' } } };
    expect(validateParams(c, { headers: [] }, 'T')[0].code).toBe('BAD_PARAM');
    expect(validateParams(c, { headers: null }, 'T')[0].code).toBe('BAD_PARAM');
  });

  it('lets an open contract take anything', () => {
    expect(validateParams(OPEN_CONTRACT, { anything: [1] }, 'T')).toEqual([]);
  });

  it('every built-in action and condition declares a versioned contract', () => {
    const actions = new ActionRegistry().describe();
    expect(actions.every((a) => a.version >= 1)).toBe(true);
    expect(actions.find((a) => a.type === 'webhook')).toMatchObject({ strict: true, params: { url: { type: 'string' } } });
    const conditions = new ConditionRegistry().describe();
    expect(conditions.every((c) => c.version >= 1 && c.strict)).toBe(true);
    expect(conditions.find((c) => c.type === 'daysOverdue.gte')?.params.value).toMatchObject({ type: 'number', required: true });
  });
});
