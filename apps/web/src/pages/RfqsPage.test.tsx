import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { RfqsPage } from './RfqsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/hooks/use-rfqs', async (original) => ({
  ...(await original<typeof import('@/hooks/use-rfqs')>()),
  useRfqs: () => ({ data: [{ id: 'r1', rfqNumber: 'RFQ-4', title: 'Festival stock', status: 'DRAFT', createdAt: '2026-11-02', items: [], invites: [], quotations: [], suppliers: [] }], isLoading: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('RfqsPage rows', () => {
  it('opens a request for quotation from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/rfqs']}>
          <RfqsPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const row = screen.getByRole('button', { name: 'RFQ-4' }).closest('tr')!;
    fireEvent.click(row.cells[1]);
    expect(screen.getByTestId('where').textContent).toBe('/rfqs/r1');
  });
});
