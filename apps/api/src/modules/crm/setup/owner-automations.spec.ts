import type { Automation, Step } from '../automations/automation.schema';
import { callsOut, ownersProblem, withoutCallsOut } from './owner-automations';

const auto = (key: string, steps: Step[], more: Partial<Automation> = {}): Automation => ({ key, name: key, active: true, activeSince: null, trigger: { type: 'lead_created', to: '' }, when: [], steps, ...more });
const label: Step = { kind: 'do', action: 'label', label: 'x' };
const call = (path = '/a'): Step => ({ kind: 'do', action: 'webhook', connection: 'sheet', path });
const inside = (step: Step): Step => ({ kind: 'if', all: [{ field: 'city', is: 'filled', value: '' }], then: [], otherwise: [step] });

describe('what the owner may do with automations that call another system', () => {
  const live = [auto('mine', [label]), auto('theirs', [label, inside(call())])];
  it('finds such a step also inside a choice', () => {
    expect(live.map(callsOut)).toEqual([false, true]);
  });
  it('lets the owner name and switch them, and change all others', () => {
    expect(ownersProblem(live, [auto('mine', [inside(label)]), { ...live[1]!, name: 'Other name', active: false, activeSince: '2027-01-01T00:00:00.000Z' }, auto('new', [label])])).toBeNull();
    expect(ownersProblem(live, [live[1]!])).toBeNull();
  });
  it('refuses a new one, a changed one and a removed one', () => {
    expect(ownersProblem(live, [...live, auto('sneaky', [inside(call())])])).toMatch(/"sneaky" calls another system/);
    expect(ownersProblem(live, [live[0]!, auto('theirs', [label, inside(call('/b'))])])).toMatch(/"theirs"/);
    expect(ownersProblem(live, [live[0]!, auto('theirs', [label])])).toMatch(/"theirs"/);
    expect(ownersProblem(live, [live[0]!])).toMatch(/Switch it off/);
  });
  it('keeps them as they are when the owner goes back', () => {
    const old = [auto('mine', [inside(label)]), auto('theirs', [call('/old')]), auto('past', [call()])];
    expect(withoutCallsOut(old, live)).toEqual([old[0], live[1]]);
  });
});
