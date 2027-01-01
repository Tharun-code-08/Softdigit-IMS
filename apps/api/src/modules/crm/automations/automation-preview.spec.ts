import { STARTER_SETUP } from '../setup/crm-setup.schema';
import { howLong, preview } from './automation-preview';
import type { Automation } from './automation.schema';
import type { Facts } from './automation-steps';

const facts: Facts = { source: 'walk_in', status: 'new', temperature: '', city: 'Salem', product_group: '', budget: 50000, owner: '', label: [], replied: false };
const names = { person: () => 'Priya', template: () => 'Hello' };
const automation: Automation = {
  key: 'a',
  name: 'A',
  active: true,
  activeSince: null,
  trigger: { type: 'lead_created', to: '' },
  when: [{ field: 'source', is: 'equals', value: 'walk_in' }],
  steps: [
    { kind: 'wait', minutes: 1440, workingHours: true },
    { kind: 'if', all: [{ field: 'city', is: 'equals', value: 'salem' }], then: [{ kind: 'do', action: 'notify', who: 'owner', text: 'Look' }], otherwise: [] },
    { kind: 'if', all: [{ field: 'replied', is: 'equals', value: 'no' }], then: [{ kind: 'stop' }], otherwise: [] },
    { kind: 'do', action: 'label', label: 'never' },
  ],
};

describe('a test run of an automation', () => {
  it('says each step in words, takes the way of this lead and ends at a stop', () => {
    expect(preview(automation, facts, STARTER_SETUP, names)).toEqual({
      starts: true,
      because: ['Yes: Source is Walk-in'],
      steps: ['Would wait 1 day, then for working hours', 'Choice, yes: City is salem', 'Would tell the owner of the lead: Look', 'Choice, yes: They answered is no', 'Stops here'],
    });
  });

  it('does nothing for a lead that does not fit', () => {
    expect(preview(automation, { ...facts, source: 'phone_call' }, STARTER_SETUP, names)).toEqual({ starts: false, because: ['No: Source is Walk-in'], steps: [] });
  });

  it('counts time in the largest whole unit', () => {
    expect([howLong(1), howLong(90), howLong(120), howLong(2880)]).toEqual(['1 minute', '90 minutes', '2 hours', '2 days']);
  });
});
