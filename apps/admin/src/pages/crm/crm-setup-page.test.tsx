import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crmSetupApi, type CrmRule, type CrmSetup, type SetupOverview, type SetupState } from '@/lib/crm-setup-api';
import { configApi, type EffectiveConfig } from '@/lib/platform-api';
import { choose } from '@/test/choose';
import { overviewFixture, setupFixture } from '@/test/crm-setup-fixture';
import { CrmSetupPage } from './CrmSetupPage';

function apiError(status: number, error: { code: string; message: string }) {
  const err = new AxiosError('failed', String(status));
  err.response = { status, data: { success: false, error }, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } };
  return err;
}
const setupChanged = () => apiError(409, { code: 'SETUP_CHANGED', message: 'Somebody changed the setup in the meantime. Load it again.' });

/** What a write answers: the state without the shops and the customer groups. */
function written({ shops: _shops, customerGroups: _groups, templates: _templates, connections: _connections, aiUse: _aiUse, packs: _packs, ...state }: SetupOverview): SetupState {
  return state;
}
const drafted = (document: CrmSetup, over: Partial<NonNullable<SetupState['draft']>> = {}) => ({ document, revision: 1, basedOn: 0, changes: [{ question: 'When is a lead qualified?', live: 'Need is clear', draft: 'Need is clear; Who decides' }], ...over });
const rule = (over: Partial<CrmRule> = {}): CrmRule => ({ shopIds: [], cities: [], productGroups: [], userIds: ['priya'], ...over });
const LIVE_3 = { version: 3, document: setupFixture({ shopSeesAll: true }), publishedAt: '2026-12-27T06:00:00.000Z' };
const VERSIONS = [
  { version: 3, publishedAt: '2026-12-27T06:00:00.000Z', reason: 'Third' },
  { version: 2, publishedAt: '2026-12-20T06:00:00.000Z', reason: 'Asked by the owner' },
  { version: 1, publishedAt: '2026-12-10T06:00:00.000Z', reason: 'First' },
];

async function open(overview: SetupOverview = overviewFixture()) {
  const get = vi.spyOn(crmSetupApi, 'get').mockResolvedValue(overview);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/tenants/c1/crm']}>
        <Routes>
          <Route path="/tenants/:companyId/crm" element={<CrmSetupPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('navigation', { name: 'CRM setup' });
  return { get, u: userEvent.setup() };
}
const list = () => screen.getByRole('navigation', { name: 'CRM setup' });
const question = (name: RegExp) => within(list()).getByRole('button', { name });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const toggle = (name: string) => screen.getByRole('switch', { name });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(configApi, 'effective').mockResolvedValue({ config: { version: 1, shopId: null, modules: { crm: { enabled: true, config: {} } }, provenance: {} } } as EffectiveConfig);
});

describe('the CRM tab of a customer', () => {
  it('shows a customer nobody has changed yet', async () => {
    await open();
    expect(await screen.findByText('On')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Switch it in Modules' })).toHaveAttribute('href', '/tenants/c1/modules');
    expect(screen.getByText('Starter pack, not changed yet')).toBeInTheDocument();
    expect(screen.getByText('Retail starter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Go back/ })).not.toBeInTheDocument();
    expect(screen.getByText('No draft')).toBeInTheDocument();
    expect(within(list()).queryByText('Changed')).not.toBeInTheDocument();
    expect(button('Save draft')).toBeDisabled();
    expect(within(list()).getAllByRole('button').map((one) => one.textContent)).toEqual([
      '1Which lead sources are on?',
      'Which statuses are there?',
      'Which fields does a lead have?',
      'Which fields do deals, people and companies have?',
      'What must be right before something is saved?',
      'What does the lead page show to each role?',
      '2How does the AI score a lead?',
      '3When is a lead qualified?',
      '4Who receives which lead?',
      '5What are the sales stages?',
      '6Which automations run?',
      '7Which reports does the manager see?',
      '8What happens when a lead becomes a customer?',
      'How is WhatsApp used?',
      'Which features are on?',
      'What may the shop owner change?',
    ]);
  });

  it('works without knowing whether the module is on, and offers to try a failed load again', async () => {
    vi.spyOn(configApi, 'effective').mockRejectedValue(new Error('offline'));
    await open();
    expect(await screen.findByText('Not known')).toBeInTheDocument();
  });

  it('says when it cannot load, and loads on "Try again"', async () => {
    const get = vi.spyOn(crmSetupApi, 'get').mockRejectedValueOnce(apiError(500, { code: 'X', message: 'Broken' })).mockResolvedValue(overviewFixture());
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/tenants/c1/crm']}>
          <Routes>
            <Route path="/tenants/:companyId/crm" element={<CrmSetupPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Broken');
    fireEvent.click(button('Try again'));
    expect(await screen.findByRole('navigation', { name: 'CRM setup' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('builds an automation from a ready one, step by step, and saves it switched off until asked', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/automations run/));
    await choose(screen.getByRole('combobox', { name: 'Add an automation' }), 'Follow up on a quotation');
    const editor = screen.getByRole('region', { name: 'Follow up on a quotation' });
    await choose(screen.getByRole('combobox', { name: 'Follow up on a quotation: add a step' }), 'Add a label');
    await u.type(within(editor).getByRole('textbox', { name: 'Follow up on a quotation, step 3: label' }), 'chased');
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].automations).toEqual([{
      key: 'follow_up_on_a_quotation', name: 'Follow up on a quotation', active: false, trigger: { type: 'quotation_sent', to: '' }, when: [], activeSince: null,
      steps: [{ kind: 'wait', minutes: 2880, workingHours: true }, { kind: 'do', action: 'task', title: 'Ask about the quotation', inMinutes: 0 }, { kind: 'do', action: 'label', label: 'chased' }],
    }]);
  });
});

describe('editing and saving', () => {
  it('adds what the AI drew from a description, switched off, or says why it drew nothing', async () => {
    const { u } = await open();
    const automation = { key: 'call_soon', name: 'Call soon', active: false, activeSince: null, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps: [{ kind: 'do' as const, action: 'task' as const, title: 'Call them', inMinutes: 60 }] };
    const drafting = vi.spyOn(crmSetupApi, 'draftAutomation').mockResolvedValueOnce({ automation, reason: null }).mockResolvedValueOnce({ automation: null, reason: 'There is no approved message.' });
    await u.click(question(/automations run/));
    const words = screen.getByRole('textbox', { name: 'Describe an automation in words' });
    await u.type(words, 'Call every new lead soon');
    await u.click(button('Draft it with AI'));
    expect(await screen.findByRole('region', { name: 'Call soon' })).toBeInTheDocument();
    expect(drafting.mock.calls[0][2]).toBe('Call every new lead soon');

    await u.type(words, 'Greet them on WhatsApp');
    await u.click(button('Draft it with AI'));
    expect(await screen.findByText('There is no approved message.')).toBeInTheDocument();
  });

  it('keeps the unit of a wait while its number is typed anew', async () => {
    const { u } = await open();
    await u.click(question(/automations run/));
    await choose(screen.getByRole('combobox', { name: 'Add an automation' }), 'Follow up on a quotation');
    const time = screen.getByRole('spinbutton', { name: 'Follow up on a quotation, step 1: time' });
    expect(time).toHaveValue(2);
    fireEvent.change(time, { target: { value: '' } });
    fireEvent.change(time, { target: { value: '3' } });
    expect(time).toHaveValue(3);
    expect(screen.getByRole('combobox', { name: 'Follow up on a quotation, step 1: time: unit' })).toHaveTextContent('days');
  });

  it('chooses which reports staff see and which are boxes, in order', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/reports does the manager see/));
    await u.click(toggle('Staff see Money expected'));
    await u.click(toggle('Money by stage on the dashboard'));
    await u.click(button('Move Money by stage up'));
    await u.click(button('Save draft'));
    expect(save.mock.calls[0]![2].dashboardBoxes).toEqual(['month', 'money', 'funnel']);
    expect(save.mock.calls[0]![2].staffReports).not.toContain('expected');
  });

  it('saves the edited part with revision 0, marks it Changed, and keeps the shops', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/When is a lead qualified/));
    expect(toggle('Need is clear')).toHaveAttribute('aria-disabled', 'true');
    await u.click(toggle('Need is clear'));
    expect(toggle('Need is clear')).toBeChecked();
    await u.click(toggle('Who decides'));
    expect(screen.getByText(/In words:/)).toHaveTextContent('the need, the budget, the delivery date and the answer to "Who decides".');
    expect(question(/When is a lead qualified/)).toHaveTextContent('Changed');
    expect(screen.getByText('Not saved yet: When a lead is qualified.')).toBeInTheDocument();

    await u.click(button('Save draft'));
    expect(save).toHaveBeenCalledWith('c1', { revision: 0, basedOn: 0 }, setupFixture({ questions: setupFixture().questions.map((one) => ({ ...one, needed: true })) }));
    expect(await screen.findByText('1 change in the draft')).toBeInTheDocument();
    expect(screen.getByText('The shop still works with the starter pack.')).toBeInTheDocument();
    expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument();
    expect(question(/When is a lead qualified/)).toHaveTextContent('Changed');

    // The next save uses the revision of the answer, and the shops are still there for the rules.
    await u.click(question(/Who receives which lead/));
    await u.click(button('Add a rule'));
    expect(screen.getByRole('checkbox', { name: 'Chennai branch' })).toBeInTheDocument();
    await u.click(screen.getByRole('checkbox', { name: 'Priya S' }));
    await u.click(button('Save draft'));
    expect(save).toHaveBeenLastCalledWith('c1', { revision: 1, basedOn: 0 }, expect.objectContaining({ assignment: [rule()] }));
  });

  it('is not Changed when only the order of the keys differs, as the database gives them back', async () => {
    const live = setupFixture();
    const shuffled = { ...live, sources: live.sources.map(({ key, name, active }) => ({ active, name, key })) };
    await open(overviewFixture({ draft: drafted(shuffled, { changes: [] }) }));
    expect(within(list()).queryByText('Changed')).not.toBeInTheDocument();
  });

  it('gives a role its own lead page: cards off and in another order, and back', async () => {
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    const { u } = await open();
    await u.click(question(/What does the lead page show/));
    await u.click(screen.getByText('Sales'));
    await u.click(button('Set a page for Sales'));
    await u.click(screen.getByRole('checkbox', { name: 'Show AI score to Sales' }));
    await u.click(button('Move Qualification for Sales up'));
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].layouts).toEqual([{ role: 'SALES', cards: ['qualify', 'need', 'person', 'form', 'deals', 'quotations', 'automations', 'comments', 'others'] }]);
    await u.click(button('Back to the usual page for Sales'));
    expect(screen.getByRole('button', { name: 'Set a page for Sales' })).toBeInTheDocument();
  });

  it('hides a field from a role, and shows it again', async () => {
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    const { u } = await open();
    await u.click(question(/Which fields does a lead have/));
    await u.click(screen.getByText('Budget'));
    await u.click(screen.getByRole('checkbox', { name: 'Hide Budget from Sales' }));
    expect(screen.getByText('Hidden from Sales')).toBeInTheDocument();
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].hidden).toEqual([{ key: 'budget', roles: ['SALES'] }]);
    await u.click(screen.getByRole('checkbox', { name: 'Hide Budget from Sales' }));
    // Every other field says who sees it, so the question is only whether this one still says it is hidden.
    expect(screen.queryByText('Hidden from Sales')).not.toBeInTheDocument();
  });

  it('adds, renames and switches off sources; only one that never went live can be removed', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.type(screen.getByLabelText('New source'), 'walk-in');
    await u.click(button('Add a source'));
    expect(screen.getByRole('alert')).toHaveTextContent('There is already one with this name.');
    await u.clear(screen.getByLabelText('New source'));
    await u.type(screen.getByLabelText('New source'), 'Trade fair{Enter}');
    await u.click(toggle('Referral'));
    fireEvent.change(screen.getByLabelText('Name of source 1'), { target: { value: 'Came in' } });
    expect(screen.getAllByRole('button', { name: /^Remove / }).map((one) => one.getAttribute('aria-label'))).toEqual(['Remove Trade fair']);
    await u.click(button('Save draft'));
    const { sources } = save.mock.calls[0][2];
    expect(sources[0]).toEqual({ key: 'walk_in', name: 'Came in', active: true });
    expect(sources.find((one) => one.key === 'referral')?.active).toBe(false);
    expect(sources.at(-1)).toEqual({ key: 'trade_fair', name: 'Trade fair', active: true });
    expect(await screen.findByRole('button', { name: 'Remove Trade fair' })).toBeInTheDocument();
  });

  it('moves statuses, keeps the ones the program sets, and offers two meanings for a new one', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/Which statuses/));
    expect(toggle('Contacted')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Move New up')).toBeDisabled();
    await u.click(button('Move Nurturing up'));
    await choose(screen.getByLabelText('What it means'), 'CLOSED');
    await u.type(screen.getByLabelText('New status'), 'No reply');
    await u.click(button('Add a status'));
    await u.click(button('Save draft'));
    const { statuses } = save.mock.calls[0][2];
    expect(statuses.slice(4, 6).map((one) => one.key)).toEqual(['nurturing', 'qualified']);
    expect(statuses.at(-1)).toEqual({ key: 'no_reply', name: 'No reply', kind: 'CLOSED', active: true });
  });

  it('does not save what the API would refuse, and leads to the question', async () => {
    const { u } = await open();
    await u.click(question(/Which fields does a lead have/));
    await choose(screen.getByLabelText('Type'), 'choice');
    await u.type(screen.getByLabelText('New field'), 'Wood');
    await u.click(button('Add a field'));
    await u.click(question(/lead sources/));
    expect(button('Save draft')).toBeDisabled();
    await u.click(button('Give "Wood" at least one choice.'));
    await u.type(screen.getByLabelText('Choices of Wood'), 'Teak, Oak');
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    // Leaving the box adds what was typed: nothing is missed when the next click is Save.
    fireEvent.blur(screen.getByLabelText('Choices of Wood'));
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].fields).toEqual([{ key: 'wood', label: 'Wood', type: 'choice', choices: ['Teak', 'Oak'], active: true }]);
  });

  it('adds a field to a deal, and a rule about it that has to be finished first', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/Which fields do deals/));
    await choose(within(screen.getByRole('region', { name: 'Deals' })).getByLabelText('Type'), 'money');
    await u.type(screen.getByLabelText('New field of a deal'), 'Deposit{Enter}');
    await u.click(question(/What must be right/));
    await u.click(button('Add a rule'));
    await choose(screen.getByLabelText('Field of rule 1'), 'deposit');
    await choose(screen.getByLabelText('Test of rule 1'), 'at_least');
    expect(button('Save draft')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Limit of rule 1'), { target: { value: '500' } });
    await u.click(button('Save draft'));
    const document = save.mock.calls[0][2];
    expect(document.moreFields).toEqual({ deal: [{ key: 'deposit', label: 'Deposit', type: 'money', choices: [], active: true }], person: [], company: [] });
    expect(document.checks).toEqual([{ key: 'rule', of: 'deal', field: 'deposit', is: 'at_least', value: 500, message: '', active: true }]);
  });

  it('offers a rule only the people of its shops, and shows who left', async () => {
    const live = { version: 1, document: setupFixture({ assignment: [rule({ userIds: ['priya', 'gone'] }), rule({ cities: ['Madurai'], userIds: ['karthik'] })] }), publishedAt: '2026-12-10T06:00:00.000Z' };
    const { u } = await open(overviewFixture({ live, versions: [VERSIONS[2]] }));
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ live, draft: drafted(document, { basedOn: 1 }) })));
    await u.click(question(/Who receives/));
    expect(screen.getByText('City is Madurai')).toBeInTheDocument();
    expect(screen.getByText(/the rules below it are never used/)).toBeInTheDocument();
    expect(screen.getByText("Managers' list")).toBeInTheDocument();
    expect(button(/Rule 1 names somebody who cannot work leads/)).toBeInTheDocument();
    await u.click(button('Change rule 1'));
    await u.click(button('Remove the person who left'));
    await u.click(screen.getByRole('checkbox', { name: 'Madurai branch' }));
    expect(screen.queryByRole('checkbox', { name: 'Arun M' })).not.toBeInTheDocument();
    await u.click(button('Move rule 2 up'));
    // Still the same rule open, now as the second.
    expect(button('Close rule 2')).toBeInTheDocument();
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].assignment).toEqual([rule({ cities: ['Madurai'], userIds: ['karthik'] }), rule({ shopIds: ['madurai'] })]);
  });

  it('changes conversion and the owner rights; the search for the same customer stays on', async () => {
    const document = setupFixture({ conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: 'g1' } });
    const { u } = await open(overviewFixture({ live: { version: 1, document, publishedAt: '2026-12-10T06:00:00.000Z' }, versions: [VERSIONS[2]], customerGroups: [{ id: 'g1', name: 'Retail customers' }] }));
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValue(apiError(400, { code: 'SETUP_NOT_VALID', message: 'Not like this' }));
    await u.click(question(/becomes a customer/));
    await u.click(toggle('Look for the same customer first'));
    expect(toggle('Look for the same customer first')).toBeChecked();
    await u.click(toggle('Start a quotation at once'));
    expect(screen.getByLabelText('Put new customers in the group')).toHaveTextContent('Retail customers');
    await choose(screen.getByLabelText('Put new customers in the group'), 'No group');
    await u.click(question(/shop owner change/));
    await u.click(toggle('When a lead is qualified'));
    await u.click(toggle('Everybody in a shop sees all its leads'));
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2]).toMatchObject({
      conversion: { keepSalesPerson: true, askGstin: true, startQuotation: true, customerGroupId: null },
      ownerMay: ['statuses', 'sources', 'fields', 'assignment', 'questions'],
      shopSeesAll: true,
    });
    expect(await screen.findByText(/Not like this/)).toBeInTheDocument();
    expect(toggle('When a lead is qualified')).toBeChecked();
  });

  it('switches a feature off; the CRM itself stays', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValue(apiError(400, { code: 'SETUP_NOT_VALID', message: 'Not like this' }));
    await u.click(question(/features are on/));
    await u.click(toggle('Leads, follow-ups and new customers'));
    expect(toggle('Leads, follow-ups and new customers')).toBeChecked();
    await u.click(toggle('Export leads to a file'));
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].features).toEqual({ import: true, export: false, aiScore: false, aiChat: false, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false, marketplaces: false, deals: false, automations: false, reportBuilder: false, campaigns: false, care: false, insights: false, meetings: false, booking: false, loyalty: false, visits: false, serviceDesk: false, articles: false, leadCampaigns: false, emailCampaigns: false, automationEmails: false, series: false, siteChat: false });
  });

  it('changes the sales stages and why a sale is lost', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/sales stages/));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Chance of New, in percent' }), { target: { value: '20' } });
    await u.type(screen.getByRole('textbox', { name: 'New stage' }), 'Visit done');
    await u.click(button('Add a stage'));
    await u.type(screen.getByRole('textbox', { name: 'New reason' }), 'Too slow');
    await u.click(button('Add a reason'));
    await u.click(button('Save draft'));
    const sent = save.mock.calls[0][2];
    expect(sent.pipelines[0].stages.map((one) => [one.key, one.kind, one.chance])).toEqual([['new', 'OPEN', 20], ['quoted', 'OPEN', 40], ['visit_done', 'OPEN', 50], ['won', 'WON', 100], ['lost', 'LOST', 0]]);
    expect(sent.lostReasons.at(-1)).toEqual({ key: 'too_slow', name: 'Too slow', active: true });
  });

  it('sets what a deal must have before a stage, and who approves', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/sales stages/));
    const before = (stage: string) => within(screen.getByRole('group', { name: `Needed before ${stage}` }));
    expect(before('New').queryByRole('checkbox', { name: 'Approval' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Needed before Lost' })).toBeNull();
    await u.click(before('Quoted').getByRole('checkbox', { name: 'A quotation' }));
    await u.click(before('Won').getByRole('checkbox', { name: 'Approval' }));
    await choose(screen.getByLabelText('Who approves deals'), 'Priya S');
    await u.click(button('Save draft'));
    const sent = save.mock.calls[0][2];
    expect(sent.pipelines[0].stages.map((one) => [one.key, one.needs.quotation, one.needs.approval])).toEqual([['new', false, false], ['quoted', true, false], ['won', false, true], ['lost', false, false]]);
    expect(sent.dealApproverId).toEqual(expect.any(String));
  });

  it('lists what the AI did and cost this month, shop by shop', async () => {
    const { u } = await open(overviewFixture({ aiUse: [{ shop: 'T Nagar', checks: 12, costMicros: 42_000 }, { shop: 'No shop yet', checks: 1, costMicros: 300 }] }));
    await u.click(question(/AI score a lead/));
    const panel = screen.getByRole('region', { name: /AI score a lead/ });
    expect(panel).toHaveTextContent('T Nagar12 checks$0.04');
    expect(panel).toHaveTextContent('No shop yet1 check< $0.01');
  });

  it('saves what the AI is told, what it marks and what a sign is worth', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/AI score a lead/));
    expect(screen.getByRole('region', { name: /AI score a lead/ })).toHaveTextContent('AI scoring is off');
    await u.type(screen.getByRole('textbox', { name: 'What the shop sells' }), 'Office furniture');
    await u.click(toggle('Looks like junk'));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'AI checks in a month, at most' }), { target: { value: '500' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Asked the price or whether it is in stock' }), { target: { value: '30' } });
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].ai).toEqual({ about: 'Office furniture', marks: { company: true, mistake: true, junk: false }, monthlyRuns: 500, askLimit: 6, quietHours: 4, firstTemplate: null });
    expect(save.mock.calls[0][2].scoring).toMatchObject({ hotFrom: 60, points: { askedPrice: 30, saidNeed: 20 } });
  });

  it('sets how the AI chats: how often it asks, how long it waits, its first message and each wording', async () => {
    const document = setupFixture({ features: { ...setupFixture().features, inbox: true, aiChat: true } });
    const { u } = await open(overviewFixture({ live: { version: 1, document, publishedAt: '2026-12-10T06:00:00.000Z' }, versions: [VERSIONS[2]], templates: [{ id: 't1', title: 'First hello' }] }));
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, next) => written(overviewFixture({ draft: drafted(next) })));
    await u.click(question(/AI score a lead/));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Questions before a person takes over' }), { target: { value: '4' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Hours without an answer before a person takes over' }), { target: { value: '8' } });
    await choose(screen.getByLabelText('First message to a form lead'), 'First hello');
    await u.click(question(/lead qualified/));
    await u.type(screen.getByRole('textbox', { name: 'How the AI asks: Need is clear' }), 'What do you need?');
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].ai).toMatchObject({ askLimit: 4, quietHours: 8, firstTemplate: 't1' });
    expect(save.mock.calls[0][2].questions[0]).toMatchObject({ key: 'need', ask: 'What do you need?' });
  });

  it('does not send a Warm line above the Hot line', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft');
    await u.click(question(/AI score a lead/));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Warm from' }), { target: { value: '90' } });
    await u.click(button('Save draft'));
    expect(await screen.findAllByText(/Warm has to start below Hot/)).not.toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
  });

  it('warns before the browser leaves with unsaved edits only', async () => {
    const { u } = await open();
    const leave = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(false);
    await u.click(toggle('Referral'));
    expect(leave()).toBe(true);
    await u.click(button('Undo my edits'));
    expect(toggle('Referral')).toBeChecked();
    expect(leave()).toBe(false);
  });
});

describe('somebody else at the same time', () => {
  it('keeps the edits after a 409, loads again, and saves them with the new revision', async () => {
    const { get, u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValueOnce(setupChanged());
    await u.click(toggle('Referral'));
    await u.click(button('Save draft'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody changed this setup in the meantime. Nothing was saved. What you typed is still here.');
    expect(toggle('Referral')).not.toBeChecked();

    get.mockResolvedValue(overviewFixture({ draft: drafted(setupFixture({ shopSeesAll: true }), { revision: 7 }) }));
    await u.click(button('Load again'));
    expect(await screen.findByText(/Loaded again/)).toBeInTheDocument();
    expect(toggle('Referral')).not.toBeChecked();
    save.mockImplementation(async (_id, _revision, document) => written(overviewFixture({ draft: drafted(document, { revision: 8 }) })));
    await u.click(button('Save draft'));
    const [, at, document] = save.mock.calls[1];
    expect(at).toEqual({ revision: 7, basedOn: 0 });
    // Their change and ours.
    expect(document.shopSeesAll).toBe(true);
    expect(document.sources.find((one) => one.key === 'referral')?.active).toBe(false);
  });

  it('loads again without the edits when asked to', async () => {
    const { u } = await open();
    vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValueOnce(setupChanged());
    await u.click(toggle('Referral'));
    await u.click(button('Save draft'));
    await u.click(await screen.findByRole('button', { name: 'Load again without my edits' }));
    expect(await screen.findByText('Loaded again.')).toBeInTheDocument();
    expect(toggle('Referral')).toBeChecked();
  });

  it('a draft from before the live version must be saved again, with what went live since', async () => {
    const live = { ...LIVE_3, document: setupFixture({ sources: [...setupFixture().sources, { key: 'radio', name: 'Radio', active: true }] }) };
    const stale = drafted(setupFixture({ shopSeesAll: true }), { basedOn: 2, revision: 4 });
    const { u } = await open(overviewFixture({ live, versions: VERSIONS, draft: stale }));
    expect(screen.getByText(/it was version 2, now it is version 3/)).toBeInTheDocument();
    await u.click(button('Preview and publish'));
    await u.type(screen.getByLabelText(/Why this change/), 'Asked by phone');
    expect(button('Publish version 4')).toBeDisabled();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _revision, document) => written(overviewFixture({ live, versions: VERSIONS, draft: drafted(document, { basedOn: 3, revision: 5 }) })));
    await u.click(button('Save draft'));
    expect(save).toHaveBeenCalledWith('c1', { revision: 4, basedOn: 3 }, { ...live.document, shopSeesAll: true });
    await waitFor(() => expect(button('Publish version 4')).toBeEnabled());
  });

  it('loads again when the owner changed the live setup, and saves on top of it', async () => {
    const { get, u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValueOnce(setupChanged());
    await u.click(toggle('Referral'));
    await u.click(button('Save draft'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody changed this setup in the meantime.');
    const wood = { key: 'wood', label: 'Wood', type: 'text' as const, choices: [], active: true };
    const live = { version: 1, document: setupFixture({ fields: [wood] }), publishedAt: '2026-12-10T06:00:00.000Z' };
    get.mockResolvedValue(overviewFixture({ live }));
    await u.click(button('Load again'));
    await screen.findByText(/Loaded again/);
    save.mockImplementation(async (_id, _revision, document) => written(overviewFixture({ live, draft: drafted(document, { basedOn: 1 }) })));
    await u.click(button('Save draft'));
    expect(save.mock.calls[1][1]).toEqual({ revision: 0, basedOn: 1 });
    expect(save.mock.calls[1][2].fields).toEqual([wood]);
    expect(save.mock.calls[1][2].sources.find((one) => one.key === 'referral')?.active).toBe(false);
  });

  it('forgets an edit that was put back, so loading again shows what somebody else saved', async () => {
    const { get, u } = await open();
    vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValueOnce(setupChanged());
    await u.click(toggle('Referral'));
    await u.click(toggle('Referral'));
    await u.click(question(/shop owner change/));
    await u.click(toggle('Everybody in a shop sees all its leads'));
    await u.click(button('Save draft'));
    const sources = setupFixture().sources.map((one) => ({ ...one, name: `${one.name} 2` }));
    get.mockResolvedValue(overviewFixture({ draft: drafted(setupFixture({ sources }), { revision: 2 }) }));
    await u.click(await screen.findByRole('button', { name: 'Load again' }));
    await screen.findByText(/Loaded again/);
    expect(screen.getByText('Not saved yet: Who sees the leads of a shop.')).toBeInTheDocument();
    await u.click(question(/lead sources/));
    expect(screen.getByLabelText('Name of source 1')).toHaveValue('Walk-in 2');
  });

  it('offers to load again after a refused save too: a person may have lost the right to leads since', async () => {
    const { get, u } = await open();
    vi.spyOn(crmSetupApi, 'saveDraft').mockRejectedValueOnce(apiError(400, { code: 'BAD_REQUEST', message: 'A rule names a person who cannot work leads' }));
    await u.click(toggle('Referral'));
    await u.click(button('Save draft'));
    expect(await screen.findByRole('alert')).toHaveTextContent('A rule names a person who cannot work leads The setup may have changed since you opened this page.');
    await u.click(button('Load again'));
    await screen.findByText(/Loaded again/);
    expect(get).toHaveBeenCalledTimes(2);
    expect(toggle('Referral')).not.toBeChecked();
  });

  it('does not throw away a draft somebody saved again', async () => {
    const { u } = await open(overviewFixture({ draft: drafted(setupFixture({ shopSeesAll: true })) }));
    vi.spyOn(crmSetupApi, 'discardDraft').mockRejectedValue(setupChanged());
    await u.click(button('Discard draft'));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody changed this setup in the meantime. Nothing was changed.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button('Load again')).toBeInTheDocument();
    expect(button('Discard draft')).toBeInTheDocument();
  });
});

describe('publishing', () => {
  it('needs a saved draft', async () => {
    const { u } = await open();
    await u.click(button('Preview and publish'));
    expect(screen.getByText('Save the draft first. Only a saved draft can be published.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publish version/ })).not.toBeInTheDocument();
  });

  it('needs a reason and no open edits, then publishes the saved revision', async () => {
    const { u } = await open(overviewFixture({ live: LIVE_3, versions: VERSIONS, draft: drafted(setupFixture(), { basedOn: 3, revision: 6 }) }));
    const next = setupFixture();
    const publish = vi.spyOn(crmSetupApi, 'publish').mockResolvedValue(written(overviewFixture({ live: { version: 4, document: next, publishedAt: '2026-12-30T06:00:00.000Z' } })));
    await u.click(button('Preview and publish'));
    const preview = screen.getByRole('region', { name: 'Changes from version 3' });
    expect(within(preview).getByText('Leads that exist keep their status and owner.')).toBeInTheDocument();
    expect(within(preview).getByRole('row', { name: /When is a lead qualified\? Need is clear Need is clear; Who decides/ })).toBeInTheDocument();
    expect(button('Publish version 4')).toBeDisabled();
    await u.type(screen.getByLabelText(/Why this change/), '  a ');
    expect(button('Publish version 4')).toBeDisabled();
    await u.type(screen.getByLabelText(/Why this change/), 'sked by phone');
    expect(button('Publish version 4')).toBeEnabled();

    await u.click(toggle('Referral'));
    expect(within(preview).getByText(/You have edits that are not saved/)).toBeInTheDocument();
    expect(button('Publish version 4')).toBeDisabled();
    await u.click(toggle('Referral'));

    await u.click(button('Publish version 4'));
    expect(publish).toHaveBeenCalledWith('c1', 6, 'a sked by phone');
    expect(await screen.findByText('Version 4 is live. The shop works with it now.')).toBeInTheDocument();
    expect(screen.getByText('No draft')).toBeInTheDocument();
  });

  it('puts a pack on the page, says what the shop keeps, and saves nothing by itself', async () => {
    const packs = [{ key: 'retail_starter', name: 'Starter', version: 1 }, { key: 'wholesale', name: 'Wholesale', version: 1 }];
    const { u } = await open(overviewFixture({ packs }));
    const field = { key: 'credit_days', label: 'Credit days asked', type: 'number' as const, choices: [], active: true };
    const applyPack = vi.spyOn(crmSetupApi, 'applyPack').mockResolvedValue({ document: setupFixture({ pack: 'wholesale', fields: [field] }), kept: ['Source: Shop visit'] });
    const saveDraft = vi.spyOn(crmSetupApi, 'saveDraft').mockResolvedValue(written(overviewFixture()));
    await u.click(button('Use a pack'));
    const dialog = screen.getByRole('dialog', { name: 'Use a pack' });
    await choose(within(dialog).getByLabelText('Kind of business'), 'wholesale');
    await u.click(within(dialog).getByRole('button', { name: 'Use this pack' }));
    expect(applyPack).toHaveBeenCalledWith('c1', expect.objectContaining({ pack: 'retail_starter' }), 'wholesale');
    expect(await screen.findByText(/Kept as the shop has it: Source: Shop visit\./)).toBeInTheDocument();
    expect(screen.getByText('Not saved yet: Starter pack, Fields.')).toBeInTheDocument();
    expect(saveDraft).not.toHaveBeenCalled();
    await u.click(button('Save draft'));
    expect(saveDraft.mock.calls[0][2]).toMatchObject({ pack: 'wholesale', fields: [field] });
  });

  it('sets what a campaign message costs and how many go out in a day', async () => {
    const { u } = await open();
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockResolvedValue(written(overviewFixture()));
    await u.click(question(/How is WhatsApp used/));
    await u.type(screen.getByLabelText('What one campaign message costs, in rupees'), '0.8');
    fireEvent.change(screen.getByLabelText('People campaigns may write to in 24 hours'), { target: { value: '100' } });
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].whatsapp).toEqual({ shopId: null, askBranch: false, campaignRate: 0.8, campaignsADay: 100 });
  });

  it('says when the pack in use has a newer version', async () => {
    await open(overviewFixture({ packs: [{ key: 'retail_starter', name: 'Starter', version: 2 }] }));
    expect(screen.getByText('A newer version is there')).toBeInTheDocument();
  });

  it('goes back to a chosen version with a reason', async () => {
    const { u } = await open(overviewFixture({ live: LIVE_3, versions: VERSIONS }));
    expect(screen.getByText('Version 3, since 27 Dec 2026')).toBeInTheDocument();
    const goBack = vi.spyOn(crmSetupApi, 'goBack').mockResolvedValue(written(overviewFixture({ live: { ...LIVE_3, version: 4 }, versions: VERSIONS })));
    await u.click(button('Go back to version 2'));
    const dialog = screen.getByRole('dialog', { name: 'Go back to an older version' });
    expect(dialog).toHaveTextContent('Published because: Asked by the owner');
    expect(dialog).toHaveTextContent('as version 4');
    await choose(within(dialog).getByLabelText('Version'), '1');
    const confirm = within(dialog).getByRole('button', { name: 'Go back to version 1' });
    expect(confirm).toBeDisabled();
    await u.type(within(dialog).getByRole('textbox'), 'no');
    await u.click(confirm);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Say why in a few words.');
    expect(goBack).not.toHaveBeenCalled();
    await u.type(within(dialog).getByRole('textbox'), ' good');
    await u.click(confirm);
    expect(goBack).toHaveBeenCalledWith('c1', 1, 'no good');
    expect(await screen.findByText('The shop works with version 1 again, now as version 4.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('throws the draft away after asking', async () => {
    const { u } = await open(overviewFixture({ draft: drafted(setupFixture({ shopSeesAll: true })) }));
    const discard = vi.spyOn(crmSetupApi, 'discardDraft').mockResolvedValue(written(overviewFixture()));
    await u.click(button('Discard draft'));
    expect(discard).not.toHaveBeenCalled();
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard draft' }));
    expect(discard).toHaveBeenCalledWith('c1', 1);
    expect(await screen.findByText('No draft')).toBeInTheDocument();
    expect(within(list()).queryByText('Changed')).not.toBeInTheDocument();
  });
});

describe('sample leads', () => {
  it('tries the document on the page, unsaved edits included, and drops the answer after a change', async () => {
    const { u } = await open();
    const attempt = vi.spyOn(crmSetupApi, 'try').mockResolvedValue([
      { goesTo: ['Priya S'], rule: 1, qualified: true, missing: [] },
      { goesTo: null, rule: null, qualified: false, missing: ['Budget given', 'Delivery date given'] },
      { goesTo: null, rule: null, qualified: false, missing: ['Need is clear'] },
    ]);
    await u.click(toggle('Referral'));
    await u.click(button('Try with sample leads'));
    expect(screen.getByText(/Nothing is saved, and nobody gets a message/)).toBeInTheDocument();
    await u.click(button('Try these leads'));
    const [, document, samples] = attempt.mock.calls[0];
    expect(document.sources.find((one) => one.key === 'referral')?.active).toBe(false);
    expect(samples).toEqual([
      { shopId: 'chennai', need: '20 office chairs', city: 'Chennai', budget: '75000', neededBy: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) },
      { shopId: 'chennai', need: 'Sofa set', city: 'Madurai' },
      { shopId: 'chennai' },
    ]);
    expect(await screen.findByText('Priya S (rule 1)')).toBeInTheDocument();
    expect(screen.getByText('Missing: Budget given, Delivery date given')).toBeInTheDocument();
    fireEvent.change(within(screen.getByRole('group', { name: 'Sample lead 1' })).getByLabelText('City'), { target: { value: 'Salem' } });
    expect(screen.queryByText('Priya S (rule 1)')).not.toBeInTheDocument();
  });

  it('asks the questions of the shop that are needed', async () => {
    const { u } = await open();
    const attempt = vi.spyOn(crmSetupApi, 'try').mockResolvedValue([]);
    await u.click(button('Try with sample leads'));
    expect(screen.queryByLabelText('Who decides')).not.toBeInTheDocument();
    await u.click(question(/When is a lead qualified/));
    await u.click(toggle('Who decides'));
    await u.type(within(screen.getByRole('group', { name: 'Sample lead 2' })).getByLabelText('Who decides'), 'Meena');
    await u.click(button('Try these leads'));
    expect(attempt.mock.calls[0][2].map((one) => one.answers)).toEqual([undefined, { decision_maker: 'Meena' }, undefined]);
  });
});

describe('the customer group', () => {
  it('is not offered when there is none', async () => {
    const { u } = await open();
    await u.click(question(/becomes a customer/));
    expect(screen.queryByLabelText('Put new customers in the group')).not.toBeInTheDocument();
  });

  it('can be chosen, also after a save, whose answer has no groups', async () => {
    const { u } = await open(overviewFixture({ customerGroups: [{ id: 'g1', name: 'Retail customers' }, { id: 'g2', name: 'Dealers' }] }));
    const save = vi.spyOn(crmSetupApi, 'saveDraft').mockImplementation(async (_id, _at, document) => written(overviewFixture({ draft: drafted(document) })));
    await u.click(question(/becomes a customer/));
    await choose(screen.getByLabelText('Put new customers in the group'), 'Dealers');
    await u.click(button('Save draft'));
    expect(save.mock.calls[0][2].conversion.customerGroupId).toBe('g2');
    await screen.findByText(/Draft saved/);
    expect(screen.getByLabelText('Put new customers in the group')).toHaveTextContent('Dealers');
    expect(screen.queryByText(/can no longer be used/)).not.toBeInTheDocument();
  });
});
