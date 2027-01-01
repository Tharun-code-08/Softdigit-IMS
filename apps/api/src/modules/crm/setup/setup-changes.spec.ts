import { STARTER_SETUP, storedSetup } from './crm-setup.schema';
import { changesBetween } from './setup-changes';

describe('what a draft changes', () => {
  it('says nothing about the same setup, in whatever order the database keeps it', () => {
    const turned = { ...STARTER_SETUP, conversion: Object.fromEntries(Object.entries(STARTER_SETUP.conversion).reverse()) as typeof STARTER_SETUP.conversion, ownerMay: [...STARTER_SETUP.ownerMay].reverse(), ai: { ...STARTER_SETUP.ai, marks: Object.fromEntries(Object.entries(STARTER_SETUP.ai.marks).reverse()) as typeof STARTER_SETUP.ai.marks } };
    expect(changesBetween(STARTER_SETUP, turned)).toEqual([]);
  });
  it('reads a setup from before its newest parts came', () => {
    const { service: _service, emailOffers: _emails, cleanup: _cleanup, customerMoney: _money, ...old } = STARTER_SETUP;
    expect(changesBetween(storedSetup(old), STARTER_SETUP)).toEqual([]);
  });
  it('shows by when a ticket is solved, only with the service desk on', () => {
    const on = { ...STARTER_SETUP, features: { ...STARTER_SETUP.features, serviceDesk: true } };
    const change = { service: { hours: { ...on.service.hours, URGENT: 2 } } };
    expect(changesBetween(on, { ...on, ...change })).toEqual([{ question: 'By when is a ticket solved?', live: expect.stringContaining('Urgent: 4 working hours'), draft: expect.stringContaining('Urgent: 2 working hours') }]);
    expect(changesBetween(STARTER_SETUP, { ...STARTER_SETUP, ...change })).toEqual([]);
  });
  it('shows how the AI chats, only where the AI chat is on', () => {
    const on = { ...STARTER_SETUP, features: { ...STARTER_SETUP.features, aiChat: true } };
    const draft = { ...on, questions: on.questions.map((one) => (one.key === 'need' ? { ...one, ask: 'What do you need?' } : one)), ai: { ...on.ai, askLimit: 4, firstTemplate: 't1' } };
    expect(changesBetween(on, draft)).toEqual([{ question: 'How does the AI chat?', live: 'A person after 6 questions; or after 4 hours without an answer; Does not write first', draft: 'A person after 4 questions; or after 4 hours without an answer; Writes first to form leads; Asks "What do you need?"' }]);
    expect(changesBetween(STARTER_SETUP, { ...STARTER_SETUP, ai: { ...STARTER_SETUP.ai, askLimit: 4 } })).toEqual([]);
  });
  it('shows an edit of one wait or one message of an automation', () => {
    const automation = (minutes: number, templateId: string) => ({ ...STARTER_SETUP, automations: [{ key: 'a', name: 'Hello', active: true, activeSince: null, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps: [{ kind: 'wait' as const, minutes, workingHours: false }, { kind: 'do' as const, action: 'message' as const, templateId }] }] });
    const names = new Map([['t1', 'First hello'], ['t2', 'Second hello']]);
    const said = (live: string) => [{ question: 'Which automations run?', live: 'Hello: when a new lead arrives: wait 1 hour, then send the WhatsApp message "First hello", if the lead agreed to it', draft: live }];
    expect(changesBetween(automation(60, 't1'), automation(120, 't1'), names)).toEqual(said('Hello: when a new lead arrives: wait 2 hours, then send the WhatsApp message "First hello", if the lead agreed to it'));
    expect(changesBetween(automation(60, 't1'), automation(60, 't2'), names)).toEqual(said('Hello: when a new lead arrives: wait 1 hour, then send the WhatsApp message "Second hello", if the lead agreed to it'));
  });
  it('shows a changed address of a call to another system', () => {
    const call = (path: string) => ({ ...STARTER_SETUP, automations: [{ key: 'a', name: 'Tell', active: true, activeSince: null, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps: [{ kind: 'do' as const, action: 'webhook' as const, connection: 'sheet', path }] }] });
    expect(changesBetween(call('/old'), call('/new'))).toHaveLength(1);
  });
  it('names the source a rule asks for', () => {
    const draft = { ...STARTER_SETUP, assignment: [{ shopIds: [], sources: ['indiamart', 'justdial'], cities: ['Salem'], productGroups: [], userIds: ['u1'] }] };
    expect(changesBetween(STARTER_SETUP, draft, new Map([['u1', 'Priya']]))).toEqual([{ question: 'Who receives which lead?', live: 'Nothing', draft: '1. IndiaMART or JustDial, Salem to Priya' }]);
  });
  it('speaks in names', () => {
    const draft = { ...STARTER_SETUP, assignment: [{ shopIds: ['s1'], cities: [], productGroups: [], userIds: ['u1', 'u2'] }] };
    expect(changesBetween(STARTER_SETUP, draft, new Map([['s1', 'Chennai'], ['u1', 'Priya'], ['u2', 'Arun']]))).toEqual([{ question: 'Who receives which lead?', live: 'Nothing', draft: '1. Chennai to Priya and Arun, in turn' }]);
  });
});
