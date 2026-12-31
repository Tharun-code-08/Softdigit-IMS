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
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/quotations/q-1/send'));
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Waiting for Meera to approve the move to Won.'));
  });

  it('takes back a move that an order made', async () => {
    const moved = { id: 'e-2', type: 'STAGE' as const, stageName: 'Won', stageKind: 'WON' as const, fromStageKey: 'quoted', chance: 100, data: { automatic: true, order: 'SO-12' }, actor: null, createdAt: '2026-12-30T04:00:00.000Z' };
    now = dealDetail({ stageKey: 'won', stageKind: 'WON', closedAt: '2026-12-30T04:00:00.000Z', events: [moved] });
    open();
    await loaded();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Order SO-12 moved this deal to Won.'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'quoted' }));
  });

  it('says when a deal cannot be seen', async () => {
    now = refusal(404, 'NOT_FOUND', 'Deal not found');
    open();
    expect(await screen.findByText('Deal not found')).toBeInTheDocument();
  });
});
