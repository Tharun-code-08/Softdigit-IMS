import { nextInTurn, ruleFor } from './lead-assignment';

const rule = (more: object, ...userIds: string[]) => ({ shopIds: [], cities: [], productGroups: [], userIds, ...more });

describe('who receives a lead', () => {
  const setup = { assignment: [rule({ shopIds: ['chennai'], productGroups: ['Furniture'] }, 'priya'), rule({ cities: ['Madurai', 'Trichy'] }, 'karthik')] };
  it('uses the first rule that fits in every part', () => {
    expect(ruleFor(setup, { shopId: 'chennai', productGroup: 'furniture' })?.userIds).toEqual(['priya']);
    expect(ruleFor(setup, { shopId: 'chennai', city: ' madurai ' })).toEqual({ index: 1, userIds: ['karthik'] });
    expect(ruleFor(setup, { shopId: 'chennai', city: 'Salem' })).toBeNull();
  });
  it('can ask for the source, and a rule from before it could fits every source', () => {
    const marketplace = { assignment: [rule({ sources: ['indiamart', 'justdial'], cities: ['Madurai'] }, 'priya'), rule({ sources: [] }, 'karthik')] };
    expect(ruleFor(marketplace, { shopId: 'chennai', city: 'Madurai', sourceKey: 'indiamart' })?.userIds).toEqual(['priya']);
    for (const place of [{ city: 'Madurai', sourceKey: 'walk_in' }, { city: 'Madurai' }, { city: 'Salem', sourceKey: 'justdial' }]) expect(ruleFor(marketplace, { shopId: 'chennai', ...place })?.userIds).toEqual(['karthik']);
  });
  it('goes round, a new person first', () => {
    const last = new Map([['a', 30], ['b', 10]]);
    expect(nextInTurn(['a', 'b'], last)).toBe('b');
    expect(nextInTurn(['a', 'b', 'c'], last)).toBe('c');
    expect(nextInTurn([], last)).toBeNull();
  });
});
