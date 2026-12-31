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

  it('says when a deal cannot be seen', async () => {
    now = refusal(404, 'NOT_FOUND', 'Deal not found');
    open();
    expect(await screen.findByText('Deal not found')).toBeInTheDocument();
  });
});
