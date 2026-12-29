import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { CustomersPage } from './CustomersPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => false, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/parties/PartyFinancePanel', () => ({ PartyFinancePanel: () => null }));
vi.mock('@/components/parties/PartyBookPanel', () => ({ PartyBookPanel: () => null }));
vi.mock('@/components/customers/CustomerWhatsAppConsent', () => ({ CustomerWhatsAppConsent: () => null }));
vi.mock('@/hooks/use-customers', async (original) => ({
  ...(await original<typeof import('@/hooks/use-customers')>()),
  useCustomers: () => ({ data: [{ id: 'cu1', customerName: 'Meena Stores', email: 'meena@example.test', isActive: true }], isLoading: false }),
  useCustomer: () => ({ data: undefined, isError: false }),
}));

describe('CustomersPage rows', () => {
  it('opens a customer from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <CustomersPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('meena@example.test'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Meena Stores');
  });
});
