import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, SALES_RIGHTS, SHOP, answerGet, deal, detail, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { LeadDetail } from '@/features/crm/types';
import { choose } from '@/test/choose';
import { pickProduct } from '@/test/product-picker';
import { LeadPage } from './LeadPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const LEAD = '/crm/leads/l-ravi';
let now: LeadDetail | Error;
let matches: unknown[];
let quotations: unknown[];
const answers = (more: object = {}) => ({
  '/crm/setup': setup(),
  [LEAD]: () => now,
  [`${LEAD}/customers`]: () => matches,
  [`${LEAD}/quotations`]: () => quotations,
  [`${LEAD}/comments`]: [],
  [`/crm/shops/${SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }, { id: 'u-arun', name: 'Arun M' }],
  ...more,
});
const open = (path = LEAD) => show(path, { '/crm/leads/:id': <LeadPage /> });
const address = () => screen.getByTestId('address').textContent;
const loaded = () => screen.findByRole('heading', { level: 1, name: 'Ravi Kumar' });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (label: string | RegExp, value: string, inside: HTMLElement = document.body) => fireEvent.change(within(inside).getByLabelText(label), { target: { value } });
const customer = { id: 'cu-1', customerCode: 'CUST-7', customerName: 'Lakshmi Interiors', phone: '9000012345', email: null, taxId: null, isActive: true };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 29, 11, 0) });
  vi.clearAllMocks();
  now = detail();
  matches = [];
  quotations = [];
  signIn();
  answerGet(api.get, answers());
});
afterEach(() => vi.useRealTimers());

describe('deleting and labels', () => {
  it('a manager deletes a lead, and is asked once more when open deals go with it', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    now = detail({ manages: true });
    api.delete.mockRejectedValueOnce(refusal(409, 'HAS_DEALS', 'This lead has 2 open deals', { deals: 2 })).mockResolvedValueOnce(ok({ id: 'l-ravi' }));
    open();
    await loaded();
    fireEvent.click(button('Delete'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/This lead has 2 open deals/)).toBeInTheDocument();
    fireEvent.click(button('Delete all'));
    await waitFor(() => expect(address()).toBe('/crm/leads'));
    expect(api.delete.mock.calls).toEqual([[LEAD, undefined], [LEAD, { params: { withDeals: 'true' } }]]);
    expect(toast.success).toHaveBeenCalledWith('Ravi Kumar is in the Bin');
  });

  it('offers no delete to a salesperson, nor for somebody who is a customer', async () => {
    const { unmount } = open();
    await loaded();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    unmount();
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    now = detail({ manages: true, statusKey: 'converted', statusKind: 'CONVERTED' });
    open();
    await loaded();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('puts a label on and takes one off', async () => {
    now = detail({ labels: ['VIP'] });
    api.post.mockResolvedValue(ok(detail({ labels: ['VIP', 'Fair'] })));
    open();
    await loaded();
    fireEvent.click(button('Add label'));
    type('New label', ' Fair ');
    fireEvent.click(button('Add'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/labels`, { label: 'Fair' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Take off the label VIP' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(`${LEAD}/labels`, { label: 'VIP', off: true }));
  });
});

describe('the lead page', () => {
  it('asks which way of selling when the company has more than one', async () => {
    const on = setup({ features: { ...setup().document.features, deals: true } });
    const service = { key: 'service', name: 'Service', active: true, stages: on.document.pipelines[0]!.stages };
    answerGet(api.get, answers({ '/crm/setup': setup({ features: on.document.features, pipelines: [...on.document.pipelines, service] }), [`${LEAD}/deals`]: [] }));
    api.post.mockResolvedValue(ok(deal({ id: 'd-new' })));
    open();
    await loaded();
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Deals' })).findByRole('button', { name: 'Add a deal' }));
    const dialog = await screen.findByRole('dialog');
    choose(within(dialog).getByRole('combobox', { name: 'Pipeline' }), 'Service');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/deals`, { title: '20 office chairs', pipelineKey: 'service' }));
  });

  it('lists the deals of the lead and makes a new one without typing the person again', async () => {
    answerGet(api.get, answers({ '/crm/setup': setup({ features: { ...setup().document.features, deals: true } }), [`${LEAD}/deals`]: [deal()] }));
    api.post.mockResolvedValue(ok(deal({ id: 'd-new' })));
    open();
    await loaded();
    const panel = await screen.findByRole('region', { name: 'Deals' });
    expect(await within(panel).findByRole('link', { name: 'Twenty chairs' })).toHaveAttribute('href', '/crm/deals/d-chairs');
    fireEvent.click(within(panel).getByRole('button', { name: 'Add a deal' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Name of the deal')).toHaveValue('20 office chairs');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/deals`, { title: '20 office chairs' }));
  });

  it('shows where the lead is, what is missing and who may be contacted', async () => {
    open();
    await loaded();
    const way = await screen.findByRole('list', { name: 'Status' });
    await waitFor(() => expect(within(way).getAllByRole('listitem').length).toBeGreaterThan(0));
    // Nurturing is not a step every lead goes through, and Lost only shows on a lost lead.
    expect(within(way).getAllByRole('listitem').map((one) => one.firstChild?.textContent)).toEqual(['New', 'Assigned', 'Attempting contact', 'Contacted', 'Qualified', 'Converted']);
    expect(within(way).getByText('Contacted').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(within(way).getByText('1 answer missing')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ready to be qualified?' })).toHaveTextContent('Who decidesask');
    expect(screen.getByRole('region', { name: 'What they need' })).toHaveTextContent('₹75,000');
    expect(screen.getByRole('region', { name: 'May we contact?' })).toHaveTextContent('Offers on WhatsAppnot asked');
    expect(screen.queryByText('Already known in the company')).toBeNull();
  });

  it('has the comments and files of the lead, and nothing of a feature that is off', async () => {
    open();
    await loaded();
    expect(await screen.findByRole('region', { name: 'Comments and files' })).toHaveTextContent('No comments yet.');
    expect(await screen.findByRole('button', { name: 'Create quotation' })).toBeInTheDocument();
    cleanup();
    answerGet(api.get, answers({ '/crm/setup': setup({ features: { ...setup().document.features, comments: false, quotations: false } }) }));
    open();
    await loaded();
    await screen.findByText('1 answer missing');
    expect(screen.queryByRole('region', { name: 'Comments and files' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create quotation' })).toBeNull();
    expect(api.get.mock.calls.filter(([url]) => url === `${LEAD}/quotations`)).toHaveLength(1);
  });

  it('says that a lead is gone, with the way back', async () => {
    now = refusal(404, 'NOT_FOUND', 'Lead not found');
    open();
    expect(await screen.findByText('Lead not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the leads' })).toHaveAttribute('href', '/crm/leads');
  });

  it('records a call: the result must be chosen, and the next follow-up goes along in local time', async () => {
    api.post.mockResolvedValue(ok(detail({ statusKey: 'qualified', statusKind: 'QUALIFIED' })));
    open();
    await loaded();
    fireEvent.click(button('Save call'));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose how the call went');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(button('Wants a price'));
    type('What was said', 'Price with delivery');
    // Tomorrow at ten is suggested.
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-30');
    type('Time', '16:30');
    fireEvent.click(button('Save call'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Call saved'));
    expect(api.post).toHaveBeenCalledWith(`${LEAD}/calls`, { outcome: 'WANTS_PRICE', note: 'Price with delivery', followUpAt: new Date(2026, 11, 30, 16, 30).toISOString() });
    // The page shows the answer without asking for the lead again, and the form is empty for the next call.
    expect(screen.getByText('Qualified').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(api.get.mock.calls.filter(([url]) => url === LEAD)).toHaveLength(1);
    expect(screen.getByLabelText('What was said')).toHaveValue('');
  });

  it('suggests no follow-up when nothing comes next or one is planned already', async () => {
    api.post.mockResolvedValue(ok(detail()));
    const { unmount } = open();
    await loaded();
    fireEvent.click(button('Wrong number'));
    expect(button('Not now')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Save call'));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.calls[0][1].followUpAt).toBeUndefined();
    unmount();
    now = detail({ nextFollowUpAt: new Date(2026, 11, 31, 10).toISOString() });
    open();
    await loaded();
    fireEvent.click(button('Interested'));
    expect(button('Not now')).toHaveAttribute('aria-pressed', 'true');
    cleanup();
    now = detail({ statusKey: 'converted', statusKind: 'CONVERTED' });
    open();
    await loaded();
    expect(button('Not now')).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the call form when the call was started from My day', async () => {
    open(`${LEAD}?call=1`);
    await loaded();
    await waitFor(() => expect(address()).toBe(LEAD));
    await waitFor(() => expect(button('Interested')).toHaveFocus());
  });

  it('warns before the call when the person did not agree', async () => {
    now = detail({ permissions: [{ channel: 'PHONE', purpose: 'ENQUIRY', state: 'NO', reason: 'Asked for no more contact', at: null }] });
    open();
    await loaded();
    expect(screen.getByText('This person asked for no more contact. Do not call.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+919000012345');
  });

  it('takes back what the program did by itself', async () => {
    now = detail({ undo: { statusKey: 'attempting', rule: 'The person answered' } });
    api.post.mockResolvedValue(ok(detail({ statusKey: 'attempting' })));
    open();
    await loaded();
    expect(await screen.findByText('The person answered, so the status became Contacted.')).toBeInTheDocument();
    fireEvent.click(button('Undo'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
    expect(api.post.mock.calls[0][0]).toBe(`${LEAD}/undo`);
  });

  it('marks the next follow-up as done, and moves it', async () => {
    const due = new Date(2026, 11, 29, 16).toISOString();
    const plan = (id: string, dueAt: string, doneAt: string | null) => ({ kind: 'ACTIVITY' as const, id, type: 'FOLLOW_UP', at: due, by: null, outcome: null, body: 'Send the price first', dueAt, doneAt });
    now = detail({ timeline: [plan('f-later', new Date(2026, 11, 31).toISOString(), null), plan('f-next', due, null), plan('f-old', new Date(2026, 11, 1).toISOString(), due)] });
    api.patch.mockResolvedValue(ok(now));
    open();
    await loaded();
    const next = screen.getByRole('region', { name: 'Next follow-up' });
    expect(next).toHaveTextContent(/Follow up today, 4:00 pm/i);
    fireEvent.click(within(next).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/crm/follow-ups/f-next', { done: true }));
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Move' })).toBeEnabled());
    fireEvent.click(within(next).getByRole('button', { name: 'Move' }));
    fireEvent.click(within(next).getByRole('button', { name: 'In 3 days' }));
    fireEvent.click(within(next).getByRole('button', { name: 'Save the new time' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/crm/follow-ups/f-next', { dueAt: new Date(2027, 0, 1, 10).toISOString() }));
  });

  it('saves only what was changed, with the answers to the questions of the company', async () => {
    api.patch.mockResolvedValue(ok(detail()));
    open();
    await loaded();
    await screen.findByText('Walk-in');
    fireEvent.click(button('Edit what they need'));
    const card = screen.getByRole('region', { name: 'What they need' });
    type('Budget', '80,000', card);
    type('Who decides', 'The owner', card);
    choose(within(card).getByLabelText('Wants a visit'), 'No');
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(LEAD, { budget: 80000, answers: { decision_maker: 'The owner', visit: false } }));
  });

  it('shows the refusal when a number belongs to somebody else', async () => {
    api.patch.mockRejectedValue(refusal(409, 'OTHER_PERSON', 'This number or email belongs to another person. A manager can merge the two.'));
    open();
    await loaded();
    fireEvent.click(button('Edit the person'));
    type('Phone', '9000099999');
    fireEvent.click(button('Save'));
    expect(await screen.findByText(/belongs to another person/)).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith(LEAD, { phone: '9000099999' });
    expect(screen.getByLabelText('Phone')).toHaveValue('9000099999');
  });

  it('records that a person wants no more messages', async () => {
    api.post.mockResolvedValue(ok([{ channel: 'WHATSAPP', purpose: 'PROMOTION', state: 'NO', reason: 'Asked for no more contact', at: null }]));
    open();
    await loaded();
    fireEvent.click(button('Record an answer'));
    fireEvent.click(button('No more, please'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Offers on WhatsApp' }));
    fireEvent.click(button('Save answer'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Answer saved'));
    expect(api.post).toHaveBeenCalledWith(`${LEAD}/permissions`, { agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }], given: false, proof: undefined });
  });

  it('does not ask for or show a budget that is hidden from the person', async () => {
    answerGet(api.get, answers({ '/crm/setup': { ...setup(), hiddenFields: ['budget'] } }));
    open();
    await loaded();
    await screen.findByText('Walk-in');
    expect(screen.queryByText('Budget')).not.toBeInTheDocument();
    fireEvent.click(button('Edit what they need'));
    expect(screen.queryByLabelText('Budget')).not.toBeInTheDocument();
  });

  it('shows a worked-out field and a web address, and asks only for what a person types', async () => {
    const doc = setup();
    answerGet(api.get, answers({ '/crm/setup': { ...doc, document: { ...doc.document, fields: [
      { key: 'site', label: 'Website', type: 'link', choices: [], active: true },
      { key: 'margin', label: 'Margin', type: 'calculated', choices: [], formula: 'budget / 10', active: true },
    ] } } }));
    now = detail({ answers: { site: 'https://ravi.example', margin: 4500 } });
    open();
    await loaded();
    expect(await screen.findByRole('link', { name: 'https://ravi.example' })).toHaveAttribute('href', 'https://ravi.example');
    expect(screen.getByText('4500')).toBeInTheDocument();
    fireEvent.click(button('Edit what they need'));
    expect(screen.getByLabelText('Website')).toHaveAttribute('type', 'url');
    expect(screen.queryByLabelText('Margin')).not.toBeInTheDocument();
  });

  it('shows the names behind a person and a product, and offers the files of the lead to choose', async () => {
    const doc = setup();
    const field = (key: string, label: string, type: 'person' | 'product' | 'file') => ({ key, label, type, choices: [], active: true });
    answerGet(api.get, answers({
      '/crm/setup': { ...doc, document: { ...doc.document, fields: [field('helper', 'Helper', 'person'), field('wants', 'Wants', 'product'), field('drawing', 'Drawing', 'file')] } },
      [`${LEAD}/comments`]: [{ id: 'c-1', source: 'RECORD', author: { id: ME, name: 'Priya S' }, body: null, createdAt: '2026-12-29T05:00:00Z', deleted: null, canDelete: true, files: [{ id: 'f-1', key: 'f-1', name: 'plan.pdf', size: 10, state: 'READY', preview: 'pdf' }] }],
    }));
    now = detail({ answers: { helper: 'u-arun', wants: 'p-chair' }, refs: { helper: { name: 'Arun M' }, wants: { name: 'CH-1 · Office chair' } } });
    open();
    await loaded();
    expect(await screen.findByText('CH-1 · Office chair')).toBeInTheDocument();
    fireEvent.click(button('Edit what they need'));
    choose(screen.getByLabelText('Drawing'), 'plan.pdf');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(LEAD, { answers: { drawing: 'f-1' } }));
  });

  it('shows the cards of the page the role has', async () => {
    answerGet(api.get, answers({ '/crm/setup': { ...setup(), pageCards: ['person'] } }));
    open();
    await loaded();
    expect(await screen.findByRole('button', { name: 'Edit the person' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit what they need' })).not.toBeInTheDocument();
  });

  it('takes back a change the program made by itself', async () => {
    now = detail({ timeline: [{ kind: 'EVENT', id: 'e-label', type: 'CHANGED', at: new Date(2026, 11, 29, 10).toISOString(), by: null, fromStatusKey: null, toStatusKey: null, rule: 'Automation: VIP', undone: false, canUndo: true, data: { fields: 'labels' } }] });
    api.post.mockResolvedValue(ok(detail()));
    open();
    await loaded();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo: Details changed' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/history/e-label/undo`, undefined));
  });

  it('closes a lead only with a reason', async () => {
    api.post.mockResolvedValue(ok(detail({ statusKey: 'lost', statusKind: 'CLOSED', closedReason: 'Too far away' })));
    open();
    await loaded();
    await screen.findByText('Walk-in');
    fireEvent.click(button('Change status'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Converted' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lost' }));
    expect(within(dialog).getByRole('button', { name: 'Close lead' })).toBeDisabled();
    type('Why?', 'Too far away', dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close lead' }));
    expect(await screen.findByText('Closed: Too far away')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith(`${LEAD}/status`, { statusKey: 'lost', reason: 'Too far away' });
  });

  it('gives the lead to somebody else, and goes back to the list when it is no longer to be seen', async () => {
    now = detail({ manages: true });
    api.post.mockResolvedValue(ok({ id: 'l-ravi', givenAway: true }));
    open();
    await loaded();
    fireEvent.click(button('Change owner'));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'New owner' })).toBeEnabled());
    choose(screen.getByRole('combobox', { name: 'New owner' }), 'Arun M');
    await waitFor(() => expect(address()).toBe('/crm/leads'));
    expect(api.post).toHaveBeenCalledWith(`${LEAD}/owner`, { ownerId: 'u-arun' });
    // Asking for it again would only be refused.
    await act(async () => {});
    expect(api.get.mock.calls.filter(([url]) => url === LEAD)).toHaveLength(1);
  });

  it('shows nothing to change to somebody who may only look', async () => {
    signIn({ permissions: ['crm_lead:read'] });
    now = detail({ undo: { statusKey: 'new', rule: 'The person answered' }, owner: null });
    open();
    await loaded();
    for (const name of [/Undo/, /Take it/, /Edit/, /Change status/, /Save call/, /Convert/, /Create quotation/, /Record an answer/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('lets the company give a lead without a shop to one', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:company'] });
    now = detail({ shop: null, owner: null });
    api.post.mockResolvedValue(ok(detail()));
    open();
    await loaded();
    // A customer and a quotation need a shop.
    expect(screen.queryByRole('button', { name: 'Convert to customer' })).toBeNull();
    choose(screen.getByRole('combobox', { name: 'Shop for this lead' }), SHOP.name);
    fireEvent.click(button('Give to this shop'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/shop`, { shopId: SHOP.id }));
  });
});

describe('customer and quotation', () => {
  const converted = () => detail({ statusKey: 'converted', statusKind: 'CONVERTED', customerId: 'cu-1' });

  it('makes a new customer, with the GSTIN of the company', async () => {
    api.post.mockResolvedValue(ok(converted()));
    open();
    await loaded();
    fireEvent.click(button('Convert to customer'));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByLabelText('Customer name')).toHaveValue('Sri Lakshmi Interiors');
    type(/GSTIN of/, '33aaaaa0000a1z5', dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make a customer' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/convert`, { customerName: 'Sri Lakshmi Interiors', gstin: '33AAAAA0000A1Z5' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Convert to customer' })).toBeNull());
  });

  it('offers a known customer instead of a second one', async () => {
    matches = [customer];
    api.post.mockResolvedValue(ok(converted()));
    open();
    await loaded();
    fireEvent.click(button('Convert to customer'));
    const known = await screen.findByRole('radio', { name: /Lakshmi Interiors CUST-7/ });
    expect(button('Use this customer')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Make a customer' })).toBeNull();
    fireEvent.click(known);
    fireEvent.click(button('Use this customer'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/convert`, { customerId: 'cu-1' }));
  });

  it('shows the customers the server found with the GSTIN', async () => {
    api.post.mockRejectedValueOnce(refusal(409, 'CUSTOMER_EXISTS', 'This person may be a customer already.', { customers: [customer] }));
    open();
    await loaded();
    fireEvent.click(button('Convert to customer'));
    fireEvent.click(await screen.findByRole('button', { name: 'Make a customer' }));
    expect(await screen.findByRole('radio', { name: /CUST-7/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for the customer first, then makes the quotation as one draft', async () => {
    answerGet(api.get, { ...answers(), '/products?page=1&limit=500&is_active=true&shop_id=s-chennai': [{ id: 'p-chair', productCode: 'CH-1', description: 'Office chair', uom: 'NOS', sellingPrice: 3500 }, { id: 'p-set', productCode: 'CH-SET', description: 'Chair, all sizes', isTemplate: true }] });
    api.post.mockResolvedValueOnce(ok(converted())).mockRejectedValueOnce(refusal(503, 'X', 'Try again')).mockResolvedValueOnce(ok({ id: 'q-1', quoteNumber: 'QT-9' }));
    open();
    await loaded();
    fireEvent.click(button('Create quotation'));
    fireEvent.click(await screen.findByRole('button', { name: 'Make a customer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create quotation' });
    const product = within(dialog).getByRole('combobox', { name: 'Product, line 1' });
    await waitFor(() => expect(product).toBeEnabled());
    pickProduct(product, 'chair');
    expect(within(dialog).getByLabelText('Price each (₹)')).toHaveValue(3500);
    type('Quantity', '20', dialog);
    expect(dialog).toHaveTextContent('Sum of the lines: ₹70,000');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save quotation' }));
    await within(dialog).findByRole('alert');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save quotation' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Quotation QT-9 saved as a draft'));
    const [, first, again] = api.post.mock.calls;
    expect(first[0]).toBe(`${LEAD}/quotations`);
    expect(first[1].items).toEqual([{ productId: 'p-chair', quantity: 20, uom: expect.any(String), unitPrice: 3500 }]);
    // Sent again with the same key, so a lost answer does not make two.
    expect(again[1].idempotencyKey).toBe(first[1].idempotencyKey);
  });

  it('sends a draft quotation', async () => {
    quotations = [{ id: 'q-1', quoteNumber: 'QT-9', status: 'DRAFT', totalValue: '70000', quoteDate: '2026-12-29T00:00:00.000Z', validUntil: null }, { id: 'q-0', quoteNumber: 'QT-8', status: 'SENT', totalValue: '1', quoteDate: '2026-12-28T00:00:00.000Z', validUntil: null }];
    api.post.mockResolvedValue(ok({ id: 'q-1', status: 'SENT', emailDelivery: { to: 'ravi@example.com' } }));
    open();
    await loaded();
    fireEvent.click(await screen.findByRole('button', { name: 'Send QT-9' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/quotations/q-1/send`, undefined));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('ravi@example.com'), expect.anything()));
    expect(screen.queryByRole('button', { name: 'Send QT-8' })).toBeNull();
  });
});

describe('what the AI made of a lead', () => {
  const scoring = () => setup({ features: { ...setup().document.features, aiScore: true } });
  const judged = { reason: 'Wants chairs this week', facts: { need: 'chairs', budget: '50000', when: 'this week' }, signals: {}, model: 'm', createdAt: '2026-12-29T04:00:00.000Z' };
  const card = () => screen.findByRole('region', { name: 'AI score' });
  beforeEach(() => {
    now = detail({ temperature: 'WARM', points: 40, marks: ['MISTAKE'], verify: 'PENDING', judgement: judged });
    answerGet(api.get, answers({ '/crm/setup': scoring() }));
    api.post.mockImplementation(async () => ok(now));
  });

  it('shows the score with its reason, and asks what a call to a doubtful lead found', async () => {
    open();
    await loaded();
    const score = await card();
    expect(score).toHaveTextContent('Warm');
    expect(score).toHaveTextContent('40 points');
    expect(score).toHaveTextContent('Wants chairs this week');
    expect(score).toHaveTextContent('Looks like a mistake');
    expect(score).toHaveTextContent('can be wrong');
    fireEvent.click(within(score).getByRole('button', { name: 'No answer' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/verify`, { result: 'NO_ANSWER' }));
  });

  it('asks when to try again, and offers to close a lead that was a mistake', async () => {
    open();
    await loaded();
    const score = await card();
    fireEvent.click(within(score).getByRole('button', { name: 'Try again later' }));
    fireEvent.click(within(score).getByRole('button', { name: 'Tomorrow' }));
    fireEvent.click(within(score).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${LEAD}/verify`, { result: 'TRY_AGAIN', followUpAt: expect.stringContaining('2026-12-30') }));
    fireEvent.click(within(score).getByRole('button', { name: 'It was a mistake' }));
    expect(await screen.findByRole('dialog', { name: /status/i })).toBeInTheDocument();
  });

  it('says so when a lead was not judged, and shows nothing while scoring is off', async () => {
    now = detail({ temperature: null, points: null, marks: [], verify: null, judgement: null });
    open();
    await loaded();
    expect(await card()).toHaveTextContent('Not judged');
    cleanup();
    answerGet(api.get, answers());
    open();
    await loaded();
    expect(screen.queryByRole('region', { name: 'AI score' })).toBeNull();
  });
});
