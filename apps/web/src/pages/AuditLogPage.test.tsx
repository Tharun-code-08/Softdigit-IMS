import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AuditLogPage, auditParams, changeSummary } from './AuditLogPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-users', () => ({ useUsers: () => ({ data: [{ id: 'u1', name: 'Asha' }] }) }));
afterEach(cleanup);

function setup() {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        data: [{ id: 'a1', action: 'UPDATE', entityType: 'INVOICE', entityId: 'inv-1', oldValues: { status: 'DRAFT' }, newValues: { status: 'POSTED' }, createdAt: '2026-11-17T06:00:00Z', user: { id: 'u1', name: 'Asha' } }],
        total: 1,
        page: 1,
        limit: 50,
        hasMore: false,
      },
    },
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AuditLogPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Audit log', () => {
  it('lists changes with who, record and what changed', async () => {
    setup();
    expect(await screen.findByText('status: DRAFT → POSTED')).toBeInTheDocument();
    expect(screen.getAllByText('Asha').length).toBeGreaterThan(0);
    expect(screen.getByText('inv-1')).toBeInTheDocument();
  });

  it('filters by person, action and record', async () => {
    const user = setup();
    await screen.findByText('status: DRAFT → POSTED');
    await user.selectOptions(screen.getByLabelText('Person'), 'u1');
    await user.selectOptions(screen.getByLabelText('Action'), 'POST');
    await user.type(screen.getByLabelText('Record type'), 'INVOICE');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(api.get).toHaveBeenLastCalledWith('/audit', { params: expect.objectContaining({ userId: 'u1', action: 'POST', entityType: 'INVOICE', page: 1 }) });
  });

  it('turns dates into whole days and summarises only changed fields', () => {
    const p = auditParams({ userId: '', action: '', entityType: ' ', entityId: '', from: '2026-11-01', to: '2026-11-17' });
    expect(Object.keys(p).sort()).toEqual(['endDate', 'startDate']);
    expect(new Date(p.endDate).getTime()).toBeGreaterThan(new Date(p.startDate).getTime());
    expect(changeSummary({ a: 1, b: 2 }, { a: 1, b: 3, c: 'x' })).toBe('b: 2 → 3; c: x');
  });
});

describe('Audit log without the plan', () => {
  it('shows why instead of an empty table', async () => {
    vi.mocked(api.get).mockRejectedValue({ isAxiosError: true, response: { status: 403, data: { error: { message: 'Audit logging requires the Plus plan.' } } } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AuditLogPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Plus plan');
    expect(screen.queryByRole('table')).toBeNull();
  });
});
