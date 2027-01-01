import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, SALES_RIGHTS, SHOP, answerGet, dealDetail, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { DealDetail } from '@/features/crm/types';
import { choose } from '@/test/choose';
import { DealPage } from './DealPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

let now: DealDetail | Error;
const answers = () => ({
  '/crm/setup': setup({ features: { ...setup().document.features, deals: true } }),
  '/crm/deals/d-chairs': () => now,
  [`/crm/shops/${SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }, { id: 'u-arun', name: 'Arun M' }],
});
const open = () => show('/crm/deals/d-chairs', { '/crm/deals/:id': <DealPage /> });
const loaded = () => screen.findByRole('heading', { level: 1, name: 'Twenty chairs' });
const region = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.clearAllMocks();
  now = dealDetail();
  signIn();
  answerGet(api.get, answers());
  api.post.mockResolvedValue(ok(dealDetail()));
  api.patch.mockResolvedValue(ok(dealDetail()));
});

describe('the deal page', () => {
  it('shows what is being sold, to whom, and what happened', async () => {
    open();
    await loaded();
    expect(region('The deal')).toHaveTextContent('₹30,000');
    expect(region('The deal')).toHaveTextContent('Sri Lakshmi Interiors');
    expect(region('The deal')).toHaveTextContent('15 Jan');
    expect(within(region('The deal')).getByRole('link', { name: 'Open the lead' })).toHaveAttribute('href', '/crm/leads/l-ravi');
    expect(region('Products')).toHaveTextContent('Office chair');
    expect(region('What happened')).toHaveTextContent('Priya S made this deal in New');
  });

  it('tells a colleague who is named in a comment', async () => {
    answerGet(api.get, { ...answers(), '/crm/deals/d-chairs/comments/people': [{ id: ME, name: 'Priya S' }, { id: 'u-arun', name: 'Arun M' }] });
    open();
    await loaded();
    const field = await screen.findByPlaceholderText(/Type @ to tell a colleague/);
    fireEvent.change(field, { target: { value: 'Please price this @ar' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Tell a colleague' })).getByRole('button', { name: 'Arun M' }));
    expect(field).toHaveValue('Please price this @Arun M ');
    api.post.mockResolvedValue(ok({ id: 'c-1', files: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/comments', expect.objectContaining({ body: 'Please price this @Arun M', mentions: ['u-arun'] })));
  });

  it('keeps who has a say in the deal', async () => {
    now = dealDetail({ people: [{ id: 'c-anu', name: 'Anu', phone: null, role: 'PAYS', main: false }] });
    answerGet(api.get, { ...answers(), '/crm/people': { items: [{ id: 'c-kavi', name: 'Kavi', organisation: null, shop: SHOP }, { id: 'c-far', name: 'Kavitha', organisation: null, shop: { id: 's-other', name: 'Other' } }], total: 2, page: 1, limit: 25 } });
    api.put.mockResolvedValue(ok(dealDetail()));
    open();
    await loaded();
    const people = region('People in this deal');
    // The main contact is always there, also without a role.
    expect(within(people).getAllByRole('link').map((one) => one.textContent)).toEqual(['Ravi Kumar', 'Anu']);
    choose(within(people).getByRole('combobox', { name: 'What Ravi Kumar does' }), 'Decides');
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/deals/d-chairs/contacts/c-ravi', { role: 'DECIDES' }));
    fireEvent.click(within(people).getByRole('button', { name: 'Add person' }));
    fireEvent.change(within(people).getByLabelText('Find a person'), { target: { value: 'kav' } });
    fireEvent.click(await within(people).findByRole('button', { name: 'Kavi' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/deals/d-chairs/contacts/c-kavi', { role: 'OTHER' }));
    expect(within(people).queryByRole('button', { name: 'Kavitha' })).toBeNull();
  });

  it('saves only what was changed, so the worth still follows the products', async () => {
    open();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Change the deal' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name of the deal'), { target: { value: 'Twenty office chairs' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/crm/deals/d-chairs', { title: 'Twenty office chairs' }));
  });

  it('moves the deal and says why it was lost', async () => {
    now = dealDetail({ stageKey: 'lost', stageKind: 'LOST', lostReason: 'price', lostNote: 'Bought cheaper', closedAt: '2026-12-30T04:00:00.000Z' });
    open();
    await loaded();
    expect(region('The deal')).toHaveTextContent('Price too high: Bought cheaper');
    choose(await screen.findByRole('combobox', { name: 'Stage' }), 'Quoted');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'quoted' }));
  });

  it('lets a manager give the deal to somebody else', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    open();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Change owner' }));
    // The list is read when it is asked for.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'New owner' })).toBeEnabled());
    choose(screen.getByRole('combobox', { name: 'New owner' }), 'Arun M');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/owner', { ownerId: 'u-arun' }));
  });

  it('makes a quotation from the deal, and sends the draft', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:quote'] });
    now = dealDetail({ quotations: [{ id: 'q-1', number: 'QT-7', status: 'DRAFT', total: '30000', validUntil: null, refused: false, expired: false, order: null }] });
    api.post.mockResolvedValue(ok({ id: 'q-2', number: 'QT-8', total: '30000' }));
    open();
    await loaded();
    expect(region('Quotations')).toHaveTextContent('QT-7');
    // What may be quoted comes with the setup.
    fireEvent.click(await within(region('Quotations')).findByRole('button', { name: 'Make a quotation' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/quotations', {}));
    fireEvent.click(within(region('Quotations')).getByRole('button', { name: 'Send QT-7' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/quotations/q-1/send', undefined));
  });

  it('says why no quotation can be made yet', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:quote'] });
    api.post.mockRejectedValue(refusal(400, 'NOT_A_CUSTOMER', 'Make the lead a customer first. A quotation needs one.'));
    open();
    await loaded();
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Quotations' })).findByRole('button', { name: 'Make a quotation' }));
    expect(await within(region('Quotations')).findByRole('alert')).toHaveTextContent('Make the lead a customer first');
  });

  it('says who a move waits for', async () => {
    now = dealDetail({ approval: { stageKey: 'won', approver: 'Meera', mine: false } });
    open();
    await loaded();
    expect(await screen.findByText('Waiting for Meera to approve the move to Won.')).toHaveAttribute('role', 'status');
  });

  it('takes back a move that an order made', async () => {
    const moved = { id: 'e-2', type: 'STAGE' as const, stageName: 'Won', stageKind: 'WON' as const, fromStageKey: 'quoted', chance: 100, data: { automatic: true, order: 'SO-12' }, actor: null, createdAt: '2026-12-30T04:00:00.000Z' };
    now = dealDetail({ stageKey: 'won', stageKind: 'WON', closedAt: '2026-12-30T04:00:00.000Z', events: [moved] });
    open();
    await loaded();
    expect(await screen.findByText('Order SO-12 moved this deal to Won.')).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'quoted' }));
  });

  it('says when a deal cannot be seen', async () => {
    now = refusal(404, 'NOT_FOUND', 'Deal not found');
    open();
    expect(await screen.findByText('Deal not found')).toBeInTheDocument();
  });

  it('sets the price by a discount from the price list, and keeps an answer of its own field', async () => {
    const moreFields = { deal: [{ key: 'site', label: 'Site', type: 'text' as const, choices: [], active: true }], person: [], company: [] };
    answerGet(api.get, { ...answers(), '/crm/setup': setup({ features: { ...setup().document.features, deals: true }, moreFields }) });
    api.post.mockImplementation(async (url: string) => ok(url === '/crm/deals/prices' ? [{ productId: 'p-chair', quantity: 20, listPrice: 2000 }] : dealDetail()));
    open();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Change the deal' }));
    const dialog = await screen.findByRole('dialog');
    const discount = await within(dialog).findByLabelText('Discount in percent, line 1');
    // 1,500 instead of 2,000.
    expect(discount).toHaveValue(25);
    fireEvent.change(discount, { target: { value: '10' } });
    expect(within(dialog).getByLabelText('Price each (₹)')).toHaveValue(1800);
    fireEvent.change(within(dialog).getByLabelText('Site'), { target: { value: 'Anna Nagar' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/crm/deals/d-chairs', { items: [{ productId: 'p-chair', quantity: 20, price: 1800 }], answers: { site: 'Anna Nagar' } }));
  });

  it('says why the deal looks as it does', async () => {
    now = dealDetail({ score: { score: 25, reasons: [{ good: true, text: 'A quotation was sent' }, { good: false, text: 'Nothing is planned next' }] } });
    open();
    await loaded();
    expect(region('Deal score')).toHaveTextContent('25 of 100');
    expect(region('Deal score')).toHaveTextContent('Nothing is planned next');
  });

  it('merges another open deal of the same person, for a manager', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    const other = { id: 'd-tables', title: 'Five tables', pipelineKey: 'sales', stageKey: 'new', stageKind: 'OPEN', value: '9000', createdAt: '2026-12-29T04:00:00.000Z', owner: null };
    answerGet(api.get, { ...answers(), '/crm/people/c-ravi': { id: 'c-ravi', parts: { deals: { open: 2, worth: '39000', total: 3, items: [other, { ...other, id: 'd-chairs', title: 'Twenty chairs' }, { ...other, id: 'd-won', title: 'Old sale', stageKind: 'WON' }] } } } });
    open();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Merge Five tables into this deal' }));
    expect(within(dialog).queryByText('Old sale')).toBeNull();
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/merge', { keepId: 'd-chairs', otherId: 'd-tables' }));
  });
});
