import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, OTHER_SHOP, SHOP, answerGet, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { Setup } from '@/features/crm/types';
import { choose } from '@/test/choose';
import { CrmSettingsPage } from './CrmSettingsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

let live: Setup;
const EVERYDAY: Setup['mayChange'] = ['statuses', 'sources', 'fields', 'assignment'];
const open = () => show('/crm/settings', { '/crm/settings': <CrmSettingsPage /> });
const part = (name: string) => screen.findByRole('region', { name });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => {
  vi.clearAllMocks();
  live = setup({}, EVERYDAY);
  signIn({ role: 'OWNER', permissions: [], shops: [SHOP, OTHER_SHOP] });
  answerGet(api.get, { '/crm/setup': () => live, [`/crm/shops/${SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }], [`/crm/shops/${OTHER_SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }, { id: 'u-karthik', name: 'Karthik R' }] });
  // As the server does: what was sent is live at once, as the next version.
  api.patch.mockImplementation(async (_url: string, { changes }: { changes: object }) => {
    live = { ...live, version: live.version + 1, document: { ...live.document, ...changes } };
    return ok({ version: live.version });
  });
});

describe('CRM settings', () => {
  it('shows only the parts SoftDigit opened', async () => {
    live = setup({}, ['sources']);
    const { unmount } = open();
    await part('Lead sources');
    for (const name of ['Status names and order', 'Simple fields', 'Who receives which lead', 'When a lead is qualified']) expect(screen.queryByRole('region', { name })).toBeNull();
    unmount();
    live = setup({}, []);
    open();
    expect(await screen.findByText('Nothing to change here')).toBeInTheDocument();
  });

  it('renames and moves a status, and sends that part alone and whole', async () => {
    open();
    const statuses = await part('Status names and order');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    type(within(statuses).getByRole('textbox', { name: 'Name of status 4' }), 'Spoken to');
    fireEvent.click(within(statuses).getByRole('button', { name: 'Move Nurturing up' }));
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('CRM settings saved'));
    expect(await screen.findByRole('textbox', { name: 'Name of status 4' })).toHaveValue('Spoken to');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    const [url, body] = api.patch.mock.calls[0];
    expect(url).toBe('/crm/setup');
    expect(body.version).toBe(3);
    expect(Object.keys(body.changes)).toEqual(['statuses']);
    expect(body.changes.statuses.map((one: { key: string; name: string }) => `${one.key}: ${one.name}`)).toEqual(['new: New', 'assigned: Assigned', 'attempting: Attempting contact', 'contacted: Spoken to', 'nurturing: Nurturing', 'qualified: Qualified', 'converted: Converted', 'lost: Lost']);
  });

  it('adds a source with a key that is free, and keeps the ones that are off', async () => {
    open();
    const sources = await part('Lead sources');
    for (const name of ['Walk in', 'கண்காட்சி']) {
      type(within(sources).getByLabelText('New source'), name);
      fireEvent.click(within(sources).getByRole('button', { name: 'Add source' }));
    }
    fireEvent.click(within(sources).getByRole('switch', { name: 'Phone call is on' }));
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0][1].changes.sources).toEqual([
      { key: 'walk_in', name: 'Walk-in', active: true }, { key: 'phone_call', name: 'Phone call', active: false }, { key: 'excel_import', name: 'Excel import', active: true }, { key: 'fair', name: 'Old fair', active: false },
      { key: 'walk_in_2', name: 'Walk in', active: true }, { key: 'source', name: 'கண்காட்சி', active: true },
    ]);
  });

  it('adds a field with choices, and does not save it without any', async () => {
    open();
    const fields = await part('Simple fields');
    // Leads already hold answers of a published field: its kind stays, and it is switched off instead of removed.
    expect(within(fields).getByRole('combobox', { name: 'Kind of Wants a visit' })).toBeDisabled();
    expect(within(fields).queryByRole('button', { name: 'Remove Wants a visit' })).toBeNull();
    type(within(fields).getByLabelText('New field'), 'Wood');
    fireEvent.click(within(fields).getByRole('button', { name: 'Add field' }));
    choose(within(fields).getByRole('combobox', { name: 'Kind of Wood' }), 'One of a list');
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Type the choices of "Wood"');
    type(within(fields).getByLabelText('Choices, with a comma between them'), 'Teak, Sheesham, ');
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0][1].changes.fields.at(-1)).toEqual({ key: 'wood', label: 'Wood', type: 'choice', choices: ['Teak', 'Sheesham'], active: true });
  });

  it('makes a rule for who receives which lead', async () => {
    open();
    const rules = await part('Who receives which lead');
    fireEvent.click(await within(rules).findByRole('button', { name: 'Add a rule' }));
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose who gets the leads of rule 1');
    type(within(rules).getByLabelText('City is'), 'Madurai, Trichy');
    fireEvent.click(within(rules).getByRole('checkbox', { name: 'Madurai branch' }));
    fireEvent.click(within(rules).getByRole('checkbox', { name: 'Karthik R' }));
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0][1].changes).toEqual({ assignment: [{ shopIds: [OTHER_SHOP.id], cities: ['Madurai', 'Trichy'], productGroups: [], userIds: ['u-karthik'] }] });
  });

  it('names a rule whose person left, and takes them out', async () => {
    live = setup({ assignment: [{ shopIds: [], cities: [], productGroups: [], userIds: ['u-gone', ME] }] }, EVERYDAY);
    open();
    const rules = await part('Who receives which lead');
    fireEvent.click(await within(rules).findByRole('button', { name: 'Take them out' }));
    save();
    await waitFor(() => expect(api.patch.mock.calls[0]?.[1].changes.assignment[0].userIds).toEqual([ME]));
  });

  it('leaves the rules alone for somebody who does not see all shops', async () => {
    signIn({ role: 'SALES', permissions: ['crm_lead:read', 'crm_config:write'] });
    live = setup({ assignment: [{ shopIds: [], cities: [], productGroups: [], userIds: ['u-karthik'] }] }, EVERYDAY);
    open();
    const rules = await part('Who receives which lead');
    expect(rules).toHaveTextContent('1 rule in use. Only somebody who sees the leads of all shops can change the rules.');
    expect(within(rules).queryByRole('button')).toBeNull();
  });

  it('keeps what was typed when somebody else changed the setup, and loads the new one when asked', async () => {
    api.patch.mockRejectedValue(refusal(409, 'SETUP_CHANGED', 'Somebody changed the setup in the meantime. Load it again.'));
    open();
    const name = within(await part('Lead sources')).getByRole('textbox', { name: 'Name of source 1' });
    type(name, 'Shop visit');
    live = { ...setup({ sources: [{ key: 'walk_in', name: 'Came in', active: true }] }, EVERYDAY), version: 4 };
    save();
    const again = await screen.findByRole('button', { name: 'Load again' });
    expect(name).toHaveValue('Shop visit');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of source 1' })).toHaveValue('Came in'));
  });

  it('keeps the need always asked where the owner may change the questions', async () => {
    live = setup({}, ['questions']);
    open();
    const questions = await part('When a lead is qualified');
    expect(within(questions).getByRole('switch', { name: 'Need is clear is needed' })).toBeDisabled();
    fireEvent.click(within(questions).getByRole('switch', { name: 'Budget given is needed' }));
    save();
    await waitFor(() => expect(api.patch.mock.calls[0]?.[1].changes.questions[1]).toEqual({ key: 'budget', label: 'Budget given', needed: false }));
  });
});

describe('what a sign in an enquiry is worth', () => {
  const name = 'How leads are scored';

  it('lets the owner change the points, and sends the scoring alone', async () => {
    live = setup({ features: { ...setup().document.features, aiScore: true } }, ['scoring']);
    open();
    const scoring = await part(name);
    type(within(scoring).getByRole('spinbutton', { name: 'Asked the price' }), '30');
    type(within(scoring).getByRole('spinbutton', { name: 'Hot from' }), '70');
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('CRM settings saved'));
    const [, body] = api.patch.mock.calls[0];
    expect(Object.keys(body.changes)).toEqual(['scoring']);
    expect(body.changes.scoring).toMatchObject({ hotFrom: 70, warmFrom: 30, points: { askedPrice: 30, saidNeed: 20 } });
  });

  it('refuses a Warm line above the Hot line, and is not shown while scoring is off', async () => {
    live = setup({ features: { ...setup().document.features, aiScore: true } }, ['scoring']);
    const { unmount } = open();
    type(within(await part(name)).getByRole('spinbutton', { name: 'Warm from' }), '90');
    save();
    expect(await screen.findByText('Warm has to start below Hot')).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
    unmount();
    live = setup({}, ['scoring', 'sources']);
    open();
    await part('Lead sources');
    expect(screen.queryByRole('region', { name })).toBeNull();
  });
});

describe('automations', () => {
  it('adds a ready one with a step of its own, and sends the automations alone', async () => {
    live = setup({ features: { ...setup().document.features, automations: true } }, ['automations']);
    answerGet(api.get, { '/crm/setup': () => live, '/crm/automations/choices': { people: [], templates: [], connections: [] } });
    open();
    const panel = await part('Automations');
    choose(within(panel).getByRole('combobox', { name: 'Add an automation' }), 'Follow up on a quotation');
    choose(within(panel).getByRole('combobox', { name: 'Add a step to Follow up on a quotation' }), 'Add a label');
    save();
    expect(await screen.findByText('Fill in every step of "Follow up on a quotation"')).toBeInTheDocument();
    type(within(panel).getByRole('textbox', { name: 'step 3 of Follow up on a quotation, label' }), 'chased');
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('CRM settings saved'));
    const [, body] = api.patch.mock.calls[0];
    expect(Object.keys(body.changes)).toEqual(['automations']);
    expect(body.changes.automations[0]).toMatchObject({ key: 'follow_up_on_a_quotation', active: true, trigger: { type: 'quotation_sent', to: '' }, steps: [{ kind: 'wait' }, { action: 'task' }, { action: 'label', label: 'chased' }] });
  });

  it('keeps the unit of a wait while its number is typed anew, and leaves "is not" to SoftDigit', async () => {
    const steps = [{ kind: 'wait' as const, minutes: 2880, workingHours: false }];
    const plain = { key: 'plain', name: 'Plain', active: true, activeSince: null, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps };
    const not = { ...plain, key: 'not', name: 'Not walk-in', when: [{ field: 'source' as const, is: 'not' as const, value: 'walk_in' }] };
    const open_ended = { ...plain, key: 'open_ended', name: 'Either way', steps: [{ kind: 'wait_reply' as const, minutes: 60, workingHours: false }] };
    live = setup({ features: { ...setup().document.features, automations: true }, automations: [plain, not, open_ended] }, ['automations']);
    answerGet(api.get, { '/crm/setup': () => live, '/crm/automations/choices': { people: [], templates: [], connections: [] } });
    open();
    const panel = await part('Automations');
    const time = within(panel).getByRole('spinbutton', { name: 'step 1 of Plain, time' });
    type(time, '');
    type(time, '3');
    expect(time).toHaveValue(3);
    expect(within(panel).getByRole('combobox', { name: 'step 1 of Plain, time, unit' })).toHaveTextContent('days');
    expect(within(panel).queryByRole('combobox', { name: 'Which leads Not walk-in is for' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('combobox', { name: 'Add a step to Either way' })).not.toBeInTheDocument();
  });

  it('only switches what has choices inside it, and hides all of it while the feature is off', async () => {
    const rich = { key: 'rich', name: 'With choices', active: true, activeSince: null, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps: [{ kind: 'if' as const, all: [{ field: 'city' as const, is: 'equals' as const, value: 'Salem' }], then: [], otherwise: [] }] };
    live = setup({ features: { ...setup().document.features, automations: true }, automations: [rich] }, ['automations']);
    answerGet(api.get, { '/crm/setup': () => live, '/crm/automations/choices': { people: [], templates: [], connections: [] } });
    const { unmount } = open();
    const panel = await part('Automations');
    expect(within(panel).getByRole('switch', { name: 'With choices is on' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Remove With choices' })).not.toBeInTheDocument();
    unmount();
    live = setup({ automations: [rich] }, ['automations', 'sources']);
    open();
    await part('Lead sources');
    expect(screen.queryByRole('region', { name: 'Automations' })).not.toBeInTheDocument();
  });

  it('adds a field to a company and a limit for the discount, once the limit is typed', async () => {
    live = setup({}, ['moreFields', 'checks']);
    open();
    const companies = await part('Companies');
    type(within(companies).getByLabelText('New field'), 'Customer since');
    fireEvent.click(within(companies).getByRole('button', { name: 'Add field' }));
    const rules = await part('Rules for what may be saved');
    fireEvent.click(within(rules).getByRole('button', { name: 'Add a rule' }));
    save();
    expect(await screen.findByText(/Finish every rule/)).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
    type(within(rules).getByLabelText('Limit of rule 1'), '10');
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0][1].changes).toEqual({
      moreFields: { deal: [], person: [], company: [{ key: 'customer_since', label: 'Customer since', type: 'text', choices: [], active: true }] },
      checks: [{ key: 'rule', of: 'deal', field: 'discount', is: 'at_most', value: 10, message: '', active: true }],
    });
  });
});
