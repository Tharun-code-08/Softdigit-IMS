import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { SALES_RIGHTS, answerGet, ok, setup, show, signIn } from '@/features/crm/test-kit';
import type { Definition } from '@/features/crm/builder/types';
import { CrmReportsPage } from './CrmReportsPage';
import { formatRegionalDate } from '@/lib/format-money';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const definition: Definition = { dataset: 'leads', columns: ['name'], filters: [], period: { field: 'added', range: 'this_month' }, group: 'status', across: null, measure: { how: 'count', of: null }, chart: 'none' };
const report = { id: 'r-1', name: 'By status', definition, onDashboard: false, mayChange: false };
const worked = {
  name: 'By status', asOf: '2026-12-29', chart: 'none', days: { from: '2026-12-01', to: '2026-12-31' }, lines: 1,
  columns: [{ key: 'status', label: 'Status', kind: 'text' }, { key: 'measure', label: 'Leads', kind: 'number' }],
  rows: [['New', 12]], total: ['All', 12],
};
const on = () => {
  const base = setup();
  return setup({ features: { ...base.document.features, reportBuilder: true } });
};

beforeEach(() => vi.clearAllMocks());

const open = (answers: object = {}) => {
  answerGet(api.get, {
    '/crm/setup': on(),
    '/crm/reports': [],
    '/crm/saved-reports': [report],
    '/crm/saved-reports/r-1/run': worked,
    '/crm/saved-reports/fields': [{ key: 'name', label: 'Name', kind: 'text', groups: false }, { key: 'status', label: 'Status', kind: 'choice', groups: true }, { key: 'added', label: 'Added', kind: 'date', groups: true }],
    ...answers,
  });
  show('/crm/reports?view=own', { '/crm/reports': <CrmReportsPage /> });
};

describe('Your reports', () => {
  it('shows a saved report, with nothing to change for who may only open it', async () => {
    signIn();
    open();
    expect(await screen.findByRole('cell', { name: 'New' })).toBeInTheDocument();
    expect(screen.getByText(`Days: ${formatRegionalDate('2026-12-01')} to ${formatRegionalDate('2026-12-31')}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New report' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excel' })).not.toBeInTheDocument();
  });

  it('builds a report and saves it', async () => {
    signIn({ role: 'MANAGER', permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    api.post.mockResolvedValue(ok({ ...report, id: 'r-2', name: 'Mine' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New report' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine' } });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Sales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/saved-reports', expect.objectContaining({ name: 'Mine', sharedRoles: ['SALES'], onDashboard: false })));
  });

  it('is not there while the report builder is off', async () => {
    signIn();
    open({ '/crm/setup': setup() });
    expect(await screen.findByText('No report is shared with you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Your own reports' })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/crm/saved-reports', undefined);
  });
});
