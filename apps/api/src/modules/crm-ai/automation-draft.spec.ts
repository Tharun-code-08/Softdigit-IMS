import { STARTER_SETUP } from '../crm/setup/crm-setup.schema';
import { draftPrompt, parseDraft, type DraftChoices } from './automation-draft';

const PRIYA = '00000000-0000-4000-8000-000000000001';
const HELLO = '00000000-0000-4000-8000-000000000002';
const choices: DraftChoices = { people: [{ id: PRIYA, name: 'Priya' }], templates: [{ id: HELLO, title: 'Hello' }], connections: [] };
const answer = (steps: unknown[], more: object = {}) => JSON.stringify({ automation: { name: 'Greet & remind!', trigger: { type: 'lead_created', to: '' }, when: [], steps, ...more } });

describe('an automation drawn from words', () => {
  it('asks with codes in place of ids, and without the numbers in the words', () => {
    const { user } = draftPrompt('Give it to Priya and copy boss@example.com or 98111 22233', STARTER_SETUP, choices);
    expect(user).toContain('P1: Priya');
    expect(user).toContain('M1: Hello');
    expect(user).not.toContain(PRIYA);
    expect(user).not.toMatch(/boss@example|22233/);
  });
  it('puts the ids back and leaves it switched off, whatever the model said', () => {
    const drawn = parseDraft('x', `Here: ${answer([{ kind: 'do', action: 'assign', to: 'P1' }, { kind: 'do', action: 'message', templateId: 'M1' }], { active: true, key: 'mine' })}`, choices, { ...STARTER_SETUP, automations: [{ key: 'greet_remind' } as never] });
    expect(drawn).toMatchObject({ automation: { key: 'greet_remind_2', active: false, activeSince: null, steps: [{ to: PRIYA }, { templateId: HELLO }] } });
  });
  it('takes nothing that names somebody or something that is not there', () => {
    expect(parseDraft('x', answer([{ kind: 'do', action: 'notify', who: 'P9', text: 'Look' }]), choices, STARTER_SETUP)).toBeNull();
    expect(parseDraft('x', answer([{ kind: 'do', action: 'run_code', code: '1' }]), choices, STARTER_SETUP)).toBeNull();
    expect(parseDraft('x', 'no', choices, STARTER_SETUP)).toBeNull();
  });
  it('takes no condition or stage that is not there', () => {
    const when = (field: string, value: string) => answer([{ kind: 'stop' }], { when: [{ field, is: 'equals', value }] });
    expect(parseDraft('x', when('source', 'moon'), choices, STARTER_SETUP)).toBeNull();
    expect(parseDraft('x', when('owner', 'P9'), choices, STARTER_SETUP)).toBeNull();
    expect(parseDraft('x', when('owner', 'P1'), choices, STARTER_SETUP)).toMatchObject({ automation: { when: [{ value: PRIYA }] } });
    expect(parseDraft('x', answer([{ kind: 'stop' }], { trigger: { type: 'deal_stage', to: 'moon' } }), choices, STARTER_SETUP)).toBeNull();
    const stage = STARTER_SETUP.pipelines[0].stages[0].key;
    expect(parseDraft('x', answer([{ kind: 'stop' }], { trigger: { type: 'deal_stage', to: stage } }), choices, STARTER_SETUP)).toMatchObject({ automation: { trigger: { to: stage } } });
    expect(draftPrompt('x', STARTER_SETUP, choices).user).toContain(`${stage}: `);
  });
  it('passes on why it could not be drawn', () => {
    expect(parseDraft('x', '{"cannot":"There is no such message."}', choices, STARTER_SETUP)).toEqual({ cannot: 'There is no such message.' });
  });
});
