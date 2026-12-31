import type { Step } from './automation.schema';
import { type Facts, holds, settle, stepAt } from './automation-steps';

const stop: Step = { kind: 'stop' };
const wait: Step = { kind: 'wait', minutes: 5, workingHours: false };
const steps: Step[] = [wait, { kind: 'if', all: [{ field: 'source', is: 'equals', value: 'instagram' }], then: [wait, stop], otherwise: [] }, stop];

const facts: Facts = { source: 'instagram', status: 'new', temperature: '', city: 'Chennai', product_group: '', budget: 5000, owner: '', label: ['vip'], replied: false };

describe('the place of a run in its steps', () => {
  it('finds a step inside a choice', () => {
    expect(stepAt(steps, '1.then.1')).toEqual(stop);
    expect(stepAt(steps, '1.then.2')).toBeNull();
  });
  it('goes on after a choice that is used up or empty', () => {
    expect(settle(steps, '1.then.2')).toBe('2');
    expect(settle(steps, '1.otherwise.0')).toBe('2');
    expect(settle(steps, '3')).toBeNull();
  });
});

describe('a condition', () => {
  it.each([
    [{ field: 'source', is: 'equals', value: 'Instagram' }, true],
    [{ field: 'source', is: 'not', value: 'instagram' }, false],
    [{ field: 'owner', is: 'empty', value: '' }, true],
    [{ field: 'city', is: 'filled', value: '' }, true],
    [{ field: 'budget', is: 'at_least', value: '4000' }, true],
    [{ field: 'budget', is: 'at_least', value: '6000' }, false],
    [{ field: 'label', is: 'equals', value: 'vip' }, true],
    [{ field: 'replied', is: 'equals', value: 'no' }, true],
    [{ field: 'replied', is: 'filled', value: '' }, false],
  ] as const)('%o is %s', (condition, expected) => {
    expect(holds(condition, facts)).toBe(expected);
  });
});
