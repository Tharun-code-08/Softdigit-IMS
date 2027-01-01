import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, SALES_RIGHTS, answerGet, figuresOf, ok, performance, setup, show, signIn } from '@/features/crm/test-kit';
import { monthFromNow } from '@/features/crm/targets/hooks';
import { CrmDashboardPage } from './CrmDashboardPage';
import { CrmReportsPage } from './CrmReportsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const none = { wonValue: null, dealsWon: null, newLeads: null, calls: null, callsADay: null };
const MANAGER = { role: 'MANAGER', permissions: [...SALES_RIGHTS, 'crm_lead:manage'] };
beforeEach(() => vi.clearAllMocks());

describe('setting targets', () => {
  const month = monthFromNow(0);
  const open = () => {
    const features = { ...setup().document.features, deals: true };
    answerGet(api.get, {
      '/crm/setup': setup({ features }),
      '/crm/reports': [],
      '/crm/targets': { month, shopId: 's-chennai', people: [{ id: ME, name: 'Priya S', target: { ...none, wonValue: 50000 }, before: { ...none, wonValue: 40000, calls: 300 } }, { id: 'u-arun', name: 'Arun M', target: null, before: { ...none, wonValue: 30000 } }] },
    });
    show('/crm/reports?view=targets', { '/crm/reports': <CrmReportsPage /> });
  };

  it('fills what is empty from last month, and sends only who changed', async () => {
    signIn(MANAGER);
    api.put.mockResolvedValue(ok({ month, shopId: 's-chennai', people: [] }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy last month' }));
    // What was set for this month stays.
    expect(screen.getByRole('spinbutton', { name: 'Money won of Priya S' })).toHaveValue(50000);
    expect(screen.getByRole('spinbutton', { name: 'Calls of Priya S' })).toHaveValue(300);
    expect(screen.getByRole('spinbutton', { name: 'Money won of Arun M' })).toHaveValue(30000);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Calls a day of Arun M' }), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Targets saved'));
    expect(api.put).toHaveBeenCalledWith('/crm/targets', { shopId: 's-chennai', month, people: [{ userId: ME, ...none, wonValue: 50000, calls: 300 }, { userId: 'u-arun', ...none, wonValue: 30000, callsADay: 30 }] });
  });

  it('is not offered to a salesperson', async () => {
    signIn();
    open();
    expect(await screen.findByText('No report is shared with you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Targets' })).toBeNull();
  });
});

describe('who stands where', () => {
  const open = (answer: ReturnType<typeof performance>) => {
    answerGet(api.get, { '/crm/setup': setup(), '/crm/dashboard': { statuses: [], open: 0, qualified: 0, today: 0, overdue: 0, newThisWeek: 0 }, '/crm/performance': answer });
    show('/crm/dashboard', { '/crm/dashboard': <CrmDashboardPage /> });
    return screen.findByRole('region', { name: 'Targets in December 2026' });
  };
  const line = (id: string, name: string, wonValue: number, calls: number) => ({ id, name, me: id === ME, ...figuresOf({ wonValue: { now: wonValue, target: 1000 }, calls: { now: calls, target: null } }) });

  it('ranks the people by what is chosen', async () => {
    signIn(MANAGER);
    const panel = await open(performance({ people: [line(ME, 'Priya', 900, 1), line('u-arun', 'Arun', 400, 50)], total: figuresOf({ wonValue: { now: 1300, target: 2000 }, forecast: 1500 }), undated: 2 }));
    const order = () => within(panel).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0]!.textContent);
    expect(order()).toEqual(['1. Priya (you)', '2. Arun', 'Together']);
    expect(panel).toHaveTextContent('2 open deals have no expected date');
    fireEvent.click(within(panel).getByRole('button', { name: 'Calls' }));
    expect(order()).toEqual(['1. Arun', '2. Priya (you)', 'Together']);
    expect(within(panel).getByRole('link', { name: 'Set targets' })).toHaveAttribute('href', '/crm/reports?view=targets');
  });

  it('shows a salesperson their own line with every figure', async () => {
    signIn();
    const panel = await open(performance({ people: [line(ME, 'Priya', 900, 1)], total: figuresOf({ wonValue: { now: 900, target: 1000 }, forecast: 900 }) }));
    expect(within(panel).getAllByRole('row').map((row) => within(row).queryAllByRole('cell')[0]?.textContent)).toEqual([undefined, 'Money won', 'Deals won', 'New leads', 'Calls', 'Calls today']);
    expect(panel).toHaveTextContent('90%');
    expect(within(panel).queryByRole('link', { name: 'Set targets' })).toBeNull();
  });
});

describe('my own dashboard', () => {
  const list = [{ key: 'won_lost', title: 'Won and lost', formula: 'x', periodic: true }];
  const report = { key: 'won_lost', title: 'Won and lost', formula: 'Deals closed.', from: null, to: null, asOf: '2026-12-29', note: null, columns: [], rows: [] };
  const open = (boxes: string[] | null) => {
    answerGet(api.get, { '/crm/setup': setup({ dashboardBoxes: ['won_lost'] }), '/crm/dashboard': { statuses: [], open: 0, qualified: 0, today: 0, overdue: 0, newThisWeek: 0 }, '/crm/reports': list, '/crm/reports/won_lost': report, '/crm/my-dashboard': { boxes } });
    show('/crm/dashboard', { '/crm/dashboard': <CrmDashboardPage /> });
  };
  const titles = () => screen.getAllByRole('region').map((one) => within(one).getAllByRole('heading')[0]!.textContent);

  it('starts from the shop\'s, and is saved for this person alone', async () => {
    signIn();
    api.put.mockResolvedValue(ok({ boxes: ['won_lost', 'statuses'] }));
    open(null);
    await screen.findByRole('region', { name: 'Won and lost' });
    await screen.findByRole('region', { name: 'Targets in December 2026' });
    expect(titles()).toEqual(['All leads by status', 'Targets in December 2026', 'Won and lost']);
    fireEvent.click(screen.getByRole('button', { name: 'Make it my own' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Targets on my dashboard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Won and lost up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save for me' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/my-dashboard', { boxes: ['won_lost', 'statuses'] }));
  });

  it('shows what was chosen, leaves out what the person may not open, and can be given up', async () => {
    signIn();
    api.put.mockResolvedValue(ok({ boxes: null }));
    open(['won_lost', 'money', 'saved:gone', 'statuses']);
    await screen.findByRole('region', { name: 'Won and lost' });
    await screen.findByRole('region', { name: 'All leads by status' });
    expect(titles()).toEqual(['Won and lost', 'All leads by status']);
    fireEvent.click(screen.getByRole('button', { name: 'My own dashboard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use the shop\'s dashboard' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/my-dashboard', { boxes: null }));
  });
});
