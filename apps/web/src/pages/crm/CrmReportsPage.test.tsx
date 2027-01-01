import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SALES_RIGHTS, answerGet, deal, setup, show, signIn } from '@/features/crm/test-kit';
import type { Report } from '@/features/crm/types';
import { CrmCalendarPage } from './CrmCalendarPage';
import { CrmDashboardPage } from './CrmDashboardPage';
import { CrmReportsPage } from './CrmReportsPage';
import { formatRegionalDate } from '@/lib/format-money';

const DAYS = `Days: ${formatRegionalDate('2026-12-01')} to ${formatRegionalDate('2026-12-29')}`;

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 29, 11, 0) });
  vi.clearAllMocks();
  signIn();
});
afterEach(() => vi.useRealTimers());

const list = [
  { key: 'won_lost', title: 'Won and lost', formula: 'Deals closed on the chosen days.', periodic: true },
  { key: 'sources', title: 'Where leads come from', formula: 'Leads added on the chosen days.', periodic: true },
];
const wonLost: Report = {
  key: 'won_lost', title: 'Won and lost', formula: 'Deals closed on the chosen days.', from: '2026-12-01', to: '2026-12-29', asOf: '2026-12-29', note: null,
  columns: [{ key: 'count', label: 'Deals', money: false, opens: true }, { key: 'value', label: 'Worth', money: true, opens: true }],
  rows: [{ key: 'won', label: 'Won', money: false, values: { count: 1, value: 7000 } }, { key: 'lost', label: 'Lost', money: false, values: { count: 0, value: 0 } }],
};

describe('Reports', () => {
  const open = () => {
    answerGet(api.get, {
      '/crm/setup': setup(),
      '/crm/reports': list,
      '/crm/reports/won_lost': wonLost,
      '/crm/reports/won_lost/records': { of: 'deals', items: [deal({ id: 'd-1', title: 'Ravi chairs', value: '7000' })], total: 1, page: 1, limit: 25 },
    });
    show('/crm/reports', { '/crm/reports': <CrmReportsPage /> });
  };

  it('shows how a report is counted and opens the records behind a figure', async () => {
    open();
    expect(await screen.findByText('Deals closed on the chosen days.')).toBeInTheDocument();
    expect(await screen.findByText(DAYS)).toBeInTheDocument();
    // Nothing to open behind a zero.
    expect(screen.queryByRole('button', { name: /Lost, Deals/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Won, Deals: 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('link', { name: /Ravi chairs/ })).toHaveAttribute('href', '/crm/deals/d-1');
    expect(api.get).toHaveBeenCalledWith('/crm/reports/won_lost/records', { params: expect.objectContaining({ row: 'won', column: 'count', page: 1 }) });
  });

  it('counts the days that are chosen', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Last month' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/crm/reports/won_lost', { params: { from: '2026-11-01', to: '2026-11-30' } }));
  });

  it('offers a file only to who may export', async () => {
    open();
    await screen.findByText(DAYS);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:export'] });
    expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument();
  });
});

describe('Dashboard boxes', () => {
  const figures = { statuses: [], open: 0, qualified: 0, today: 0, overdue: 0, newThisWeek: 0 };

  it('shows the reports the setup names that this person may open, in its order', async () => {
    const base = setup().document;
    answerGet(api.get, {
      '/crm/setup': setup({ ...base, dashboardBoxes: ['won_lost', 'money'] }),
      '/crm/dashboard': figures,
      '/crm/reports': list,
      '/crm/reports/won_lost': wonLost,
    });
    show('/crm/dashboard', { '/crm/dashboard': <CrmDashboardPage /> });
    expect(await screen.findByRole('region', { name: 'Won and lost' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Money by stage' })).toBeNull();
    expect(screen.getByRole('link', { name: 'All reports' })).toHaveAttribute('href', '/crm/reports');
  });
});

describe('Calendar', () => {
  it('puts follow-ups and expected deals on their days, and goes month by month', async () => {
    answerGet(api.get, {
      '/crm/calendar': (params: { month: string }) => ({
        month: params.month, timeZone: 'Asia/Kolkata',
        followUps: params.month === '2026-12' ? [{ id: 'f-1', leadId: 'l-1', day: '2026-12-30', dueAt: '2026-12-30T05:00:00.000Z', done: false, name: 'Meena', note: 'Send photos', owner: 'Priya' }] : [],
        deals: params.month === '2026-12' ? [{ id: 'd-1', day: '2026-12-31', title: 'Ravi chairs', value: '7000', owner: 'Priya' }] : [],
        tasks: params.month === '2026-12' ? [{ id: 't-1', day: '2026-12-30', title: 'Print the price list', done: true, owner: 'Priya' }] : [],
      }),
    });
    show('/crm/calendar', { '/crm/calendar': <CrmCalendarPage /> });
    expect(await screen.findByRole('link', { name: 'Call Meena' })).toHaveAttribute('href', '/crm/leads/l-1');
    expect(screen.getByRole('link', { name: /Ravi chairs/ })).toHaveAttribute('href', '/crm/deals/d-1');
    expect(screen.getByRole('link', { name: 'Print the price list' })).toHaveAttribute('href', '/crm/my-day?view=tasks');
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByText('Nothing is planned in this month.')).toBeInTheDocument();
    expect(screen.getByText('January 2027')).toBeInTheDocument();
  });
});
