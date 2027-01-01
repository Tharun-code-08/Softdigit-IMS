import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { OTHER_SHOP, SALES_RIGHTS, SHOP, answerGet, company, ok, page, parts, person, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import { choose } from '@/test/choose';
import { LeadsPage } from './LeadsPage';
import { OrganisationsPage } from './OrganisationsPage';
import { PeoplePage } from './PeoplePage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const PERSON = '/crm/people/c-ravi';
const COMPANY = '/crm/organisations/o-sri';
const open = (path: string, answers: object) => {
  answerGet(api.get, { '/crm/setup': setup(), ...answers });
  return show(path, { '/crm/people/:id?': <PeoplePage />, '/crm/organisations/:id?': <OrganisationsPage />, '/crm/leads/new': <LeadsPage adding /> });
};
const region = (name: string) => screen.findByRole('region', { name });
const address = () => screen.getByTestId('address').textContent;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
});

describe('the page of a person', () => {
  const full = parts({
    leads: { total: 12, open: 11, items: [{ id: 'l-1', need: '20 chairs', statusKey: 'contacted', statusKind: 'WORKING', createdAt: '2026-12-28T04:42:00.000Z', nextFollowUpAt: null, person: 'Ravi Kumar', owner: 'Priya S' }] },
    deals: { total: 1, open: 1, worth: '30000', items: [{ id: 'd-1', title: 'Chairs', pipelineKey: 'sales', stageKey: 'quoted', stageKind: 'OPEN', value: '30000', createdAt: '2026-12-28T04:42:00.000Z', owner: null }] },
    complaints: { total: 1, open: 1, items: [{ id: 'x', text: 'It wobbles', state: 'OPEN', createdAt: '2026-12-28T04:42:00.000Z' }] },
    quotations: null,
    money: { balance: '4500', customerId: 'cu-1', entries: [{ id: 'i', date: '2026-12-28T00:00:00.000Z', type: 'INVOICE', reference: 'INV-7', amount: '4500' }, { id: 'p', date: '2026-12-29T00:00:00.000Z', type: 'PAYMENT', reference: 'RC-1', amount: '-500' }] },
  });

  it('shows each part with its links, and leaves out what the person may not open', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'report:view'] });
    open(PERSON, { [PERSON]: person({ parts: full }) });
    expect(within(await region('Leads (12)')).getByRole('link', { name: '20 chairs' })).toHaveAttribute('href', '/crm/leads/l-1');
    expect(await region('Leads (12)')).toHaveTextContent('The newest 1 are shown');
    expect(await region('Deals (1)')).toHaveTextContent('Quoted');
    expect(screen.queryByRole('region', { name: /^Quotations/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /^Chats/ })).toBeNull();
    expect(screen.getByText('There is no order yet.')).toBeInTheDocument();
    const money = await region('Money');
    expect(money).toHaveTextContent('They owe ₹4,500');
    expect(money).toHaveTextContent('− ₹500');
    expect(within(money).getByRole('link', { name: 'Open the statement' })).toHaveAttribute('href', '/statements?customer=cu-1');
    const facts = await region('Person');
    expect(facts).toHaveTextContent('11 open leads, 1 open deal worth ₹30,000, 1 open complaint');
    expect(within(facts).getByRole('link', { name: 'Sri Lakshmi Interiors' })).toHaveAttribute('href', COMPANY);
  });

  const adding = { '/crm/leads': page([]), '/crm/leads/summary': {}, '/crm/leads/check': { valid: false, leads: [], colleague: false, knownElsewhere: false }, [`/crm/shops/${SHOP.id}/people`]: [] };
  const sent = () => api.post.mock.calls.find(([path]) => path === '/crm/leads')?.[1];

  it('adds a lead to exactly this person, without a word of them in the address', async () => {
    open(PERSON, { [PERSON]: person(), ...adding });
    fireEvent.click(await screen.findByRole('button', { name: 'Add lead' }));
    expect(address()).toBe('/crm/leads/new');
    expect(await screen.findByText(/\+91 90000 12345/)).toBeInTheDocument();
    // What is typed about somebody who is known would be lost, so there is nowhere to type it.
    for (const label of ['Phone number', 'Name', 'Company', 'Email', 'City', 'Shop']) expect(within(screen.getByRole('dialog')).queryByLabelText(label)).toBeNull();
    api.post.mockResolvedValue(ok({ id: 'l-new', givenAway: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(sent()).toMatchObject({ contactId: 'c-ravi', name: 'Ravi Kumar', shopId: SHOP.id }));
    expect(sent().phone).toBeUndefined();
    // The next one is somebody else.
    expect(await screen.findByLabelText('Phone number')).toHaveValue('');
    expect(screen.getByLabelText('Name')).toHaveValue('');
  });

  it('deletes the data of a person only for the owner, who sees first what goes and what stays', async () => {
    const removed = { leads: 2, openDeals: 1, closedDeals: 1, chats: 1, messages: 9, emails: 0, comments: 0, files: 0, tasks: 0, forms: 1, campaigns: 0, afterSale: 0 };
    open(PERSON, { [PERSON]: person(), [`${PERSON}/erase`]: { removed, staysCustomer: true }, '/crm/people': page([]) });
    await screen.findByRole('button', { name: 'Edit' });
    expect(screen.queryByRole('button', { name: "Delete this person's data" })).toBeNull();
    cleanup();
    signIn({ role: 'OWNER', permissions: SALES_RIGHTS });
    open(PERSON, { [PERSON]: person(), [`${PERSON}/erase`]: { removed, staysCustomer: true }, '/crm/people': page([]) });
    fireEvent.click(await screen.findByRole('button', { name: "Delete this person's data" }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Name, numbers and emails, 2 leads, 1 open deal, 1 chat, 9 messages, 1 form entry.')).toBeInTheDocument();
    expect(within(dialog).getByText(/1 won or lost deal as a number/)).toBeInTheDocument();
    api.post.mockResolvedValue(ok({ id: 'e-1' }));
    const go = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
    go();
    expect(within(dialog).getByText('Say who asked for it')).toBeInTheDocument();
    choose(within(dialog).getByRole('combobox', { name: 'Who asked for it?' }), 'The person');
    go();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    go();
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${PERSON}/erase`, { askedBy: 'PERSON', confirmed: true }));
    await waitFor(() => expect(address()).toBe('/crm/people'));
  });

  it('adds a lead to a person without a number or an email', async () => {
    open(PERSON, { [PERSON]: person({ phone: null, email: null, organisation: null, city: null }), ...adding });
    fireEvent.click(await screen.findByRole('button', { name: 'Add lead' }));
    expect(await screen.findByText('No number or email yet.')).toBeInTheDocument();
    api.post.mockResolvedValue(ok({ id: 'l-new', givenAway: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Save lead' }));
    await waitFor(() => expect(sent()).toMatchObject({ contactId: 'c-ravi', shopId: SHOP.id }));
  });

  it('saves only what was changed, and says when a number is somebody else\'s', async () => {
    api.patch.mockRejectedValueOnce(refusal(409, 'OTHER_PERSON', 'This number or email belongs to another person.')).mockResolvedValueOnce(ok({ id: 'c-ravi' }));
    open(PERSON, { [PERSON]: person() });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    type('Phone', '90000 99999');
    type('City', '');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This number or email belongs to another person.')).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith(PERSON, { phone: '90000 99999', city: null });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when the person is not theirs to see', async () => {
    open(PERSON, { [PERSON]: refusal(404, 'NOT_FOUND', 'Person not found') });
    expect(await screen.findByText('Person not found')).toBeInTheDocument();
  });
});

describe('the page of a company', () => {
  it('shows its people and its parts, and moves it under another company', async () => {
    api.patch.mockResolvedValue(ok({ id: 'o-sri' }));
    const row = (id: string, name: string, shop = SHOP) => ({ id, name, gstin: null, city: 'Salem', shop, people: [], leads: 0 });
    open(COMPANY, { [COMPANY]: company({ branches: [{ id: 'o-2', name: 'Sri Branch', city: 'Erode' }] }), '/crm/organisations': page([row('o-sri', 'Sri Lakshmi Interiors'), row('o-9', 'Sri Group'), row('o-8', 'Sri Elsewhere', OTHER_SHOP)]) });
    expect(within(await region('People (1)')).getByRole('link', { name: 'Ravi Kumar' })).toHaveAttribute('href', PERSON);
    expect(within(await region('Its parts (1)')).getByRole('link', { name: 'Sri Branch' })).toHaveAttribute('href', '/crm/organisations/o-2');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    type('Part of (optional)', 'Sri');
    // Neither itself nor one of another shop is offered.
    fireEvent.click(await screen.findByRole('button', { name: 'Sri Group, Salem' }));
    expect(screen.queryByRole('button', { name: /Elsewhere/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(COMPANY, { parentId: 'o-9' }));
  });
});

describe('adding without a lead', () => {
  it('adds nobody to a company that has no shop yet', async () => {
    open(COMPANY, { [COMPANY]: company({ shop: null }) });
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add person' })).toBeNull();
  });

  it('adds somebody to exactly the company whose page it is', async () => {
    api.post.mockResolvedValue(ok({ id: 'c-new' }));
    open(COMPANY, { [COMPANY]: company(), '/crm/people/c-new': person({ id: 'c-new' }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Add person' }));
    expect(screen.queryByRole('textbox', { name: 'Company' })).toBeNull();
    type('Name', 'Anu');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/people', { name: 'Anu', city: 'Chennai', shopId: SHOP.id, organisationId: 'o-sri' }));
  });

  it('offers the one who is known already', async () => {
    api.post.mockRejectedValue(refusal(409, 'KNOWN_PERSON', 'You know this person already: Ravi Kumar', { id: 'c-ravi' }));
    open('/crm/people', { '/crm/people': page([]) });
    fireEvent.click(await screen.findByRole('button', { name: 'Add person' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Ravi' } });
    type('Phone', '9000012345');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('link', { name: 'Open the one you have' })).toHaveAttribute('href', PERSON);
    expect(api.post).toHaveBeenCalledWith('/crm/people', { name: 'Ravi', phone: '9000012345', shopId: SHOP.id });
  });

  it('opens the company that was added', async () => {
    api.post.mockResolvedValue(ok({ id: 'o-sri' }));
    open('/crm/organisations', { '/crm/organisations': page([]), [COMPANY]: company() });
    fireEvent.click(await screen.findByRole('button', { name: 'Add company' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Sri Lakshmi Interiors' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(address()).toBe(COMPANY));
  });
});

describe('who is here twice', () => {
  const pair = { why: 'NUMBER', a: { id: 'a', name: 'Ravi', city: 'Salem', shop: SHOP, phone: '90000', leads: 2, isCustomer: true }, b: { id: 'b', name: 'Ravi K', city: null, shop: SHOP, phone: '90000', leads: 1, isCustomer: false } };
  it('lets a manager keep one, or say that they are not the same', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    api.post.mockResolvedValue(ok({ id: 'b' }));
    open('/crm/people?view=duplicates', { '/crm/duplicates': [pair] });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep Ravi K, merge Ravi into it' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/people/merge', { keepId: 'b', otherId: 'a' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ravi and Ravi K are not the same' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Ravi and Ravi K are not the same' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/crm/duplicates/not-same', { of: 'people', aId: 'a', bId: 'b' }));
  });

  it('is not offered to a salesperson', async () => {
    open('/crm/organisations?view=duplicates', { '/crm/organisations': page([]) });
    expect(await screen.findByText('No organisations yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Here twice' })).toBeNull();
  });
});
