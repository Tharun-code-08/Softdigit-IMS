import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SALES_RIGHTS, answerGet, deal, ok, setup, show, signIn } from '@/features/crm/test-kit';
import type { DealBoard } from '@/features/crm/types';
import { choose } from '@/test/choose';
import { DealsPage } from './DealsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const on = (more = {}) => setup({ features: { ...setup().document.features, deals: true }, ...more });
const column = (key: string, name: string, kind: 'OPEN' | 'WON' | 'LOST', deals = [] as ReturnType<typeof deal>[]) =>
  ({ key, name, kind, chance: 0, active: true, count: deals.length, value: deals.length ? '30000' : null, deals });
const board: DealBoard = { pipeline: { key: 'sales', name: 'Sales' }, stages: [column('new', 'New', 'OPEN', [deal()]), column('quoted', 'Quoted', 'OPEN'), column('won', 'Won', 'WON'), column('lost', 'Lost', 'LOST')] };
const answers = (more: object = {}) => ({ '/crm/setup': on(), '/crm/deals/board': board, '/crm/deals': { items: [deal()], total: 1, page: 1, limit: 25 }, ...more });
const open = (path = '/crm/deals') => show(path, { '/crm/deals': <DealsPage /> });
const stage = (name: RegExp) => screen.findByRole('region', { name });
/** What a browser hands from the card to the column it is dropped on. */
const carried = () => {
  const data: Record<string, string> = {};
  return { setData: (type: string, value: string) => { data[type] = value; }, getData: (type: string) => data[type] ?? '' };
};

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  answerGet(api.get, answers());
  api.post.mockResolvedValue(ok(deal({ stageKey: 'quoted' })));
});

describe('many deals at once', () => {
  it('deletes the ticked ones and keeps views of its own', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'], config: { preferences: { crm: { savedViews: [{ name: 'A lead view', filters: { quick: 'mine' } }] } } } });
    answerGet(api.get, { ...answers(), '/crm/shops/s-chennai/people': [] });
    api.post.mockResolvedValue(ok({ done: 1, skipped: [] }));
    api.put.mockResolvedValue(ok({}));
    open('/crm/deals?view=list&closed=1');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose Twenty chairs' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Ticked deals' })).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete 1 deal?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/batch', { ids: ['d-chairs'], action: 'delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
    expect(screen.queryByRole('button', { name: 'A lead view' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Keep the filters of now as'), { target: { value: 'All ever' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/me/preferences/crm', { savedViews: [{ name: 'A lead view', filters: { quick: 'mine' } }], moreViews: { deals: [{ name: 'All ever', filters: { view: 'list', closed: '1' } }] } }));
  });
});

describe('the deals page', () => {
  it('shows each stage with its deals, their count and their worth', async () => {
    open();
    const first = await stage(/^New, 1/);
    expect(first).toHaveTextContent('₹30,000');
    expect(within(first).getByRole('link', { name: /Twenty chairs/ })).toHaveAttribute('href', '/crm/deals/d-chairs');
    expect(await stage(/^Quoted, 0/)).toBeInTheDocument();
    // The figures of a column open the list of exactly that stage.
    expect(within(first).getByRole('link', { name: 'All 1 in New' })).toHaveAttribute('href', '/crm/deals?view=list&stage=new&pipeline=sales');
  });

  it('moves a deal by choosing a stage, and by dragging it there', async () => {
    open();
    await stage(/^New, 1/);
    choose(await screen.findByRole('combobox', { name: 'Move Twenty chairs to' }), 'Quoted');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'quoted' }));
    api.post.mockClear();
    const dataTransfer = carried();
    fireEvent.dragStart((await stage(/^New, 1/)).querySelector('li')!, { dataTransfer });
    fireEvent.drop(await stage(/^Won, 0/), { dataTransfer });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'won' }));
  });

  it('asks why before a deal is put under Lost', async () => {
    open();
    await stage(/^New, 1/);
    choose(await screen.findByRole('combobox', { name: 'Move Twenty chairs to' }), 'Lost');
    const dialog = await screen.findByRole('dialog');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as lost' }));
    expect(await within(dialog).findByText('Choose why the sale was lost')).toBeInTheDocument();
    choose(await screen.findByRole('combobox', { name: 'Why was it lost?' }), 'Price too high');
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), { target: { value: 'Bought cheaper' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as lost' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/deals/d-chairs/stage', { stageKey: 'lost', lostReason: 'price', lostNote: 'Bought cheaper' }));
  });

  it('lists the deals, with the won and lost ones on request', async () => {
    open('/crm/deals?view=list');
    const row = (await screen.findByRole('link', { name: 'Twenty chairs' })).closest('tr')!;
    expect(row).toHaveTextContent('Sri Lakshmi Interiors');
    expect(row).toHaveTextContent('New');
    fireEvent.click(screen.getByLabelText('Also won and lost'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/crm/deals', { params: expect.objectContaining({ closed: 'true' }) }));
  });

  it('shows no way to move a deal to somebody who may only look', async () => {
    signIn({ permissions: ['crm_lead:read'] });
    open();
    await stage(/^New, 1/);
    expect(screen.queryByRole('combobox', { name: 'Move Twenty chairs to' })).toBeNull();
  });

  it('says so when deals are not part of this company’s CRM', async () => {
    answerGet(api.get, answers({ '/crm/setup': setup() }));
    open();
    expect(await screen.findByText('Deals is switched off')).toBeInTheDocument();
  });
});
