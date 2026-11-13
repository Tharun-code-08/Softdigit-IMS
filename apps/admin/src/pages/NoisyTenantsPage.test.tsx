import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { NoisyTenantsPage } from './NoisyTenantsPage';
describe('privacy-safe operator usage view', () => {
  it('shows tenant aggregate identifiers and excludes business content', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: { window: '2026-11-12T10:00:00Z', items: [{ companyId: 'tenant-a', requests: '42', customerName: 'NeverExposeCustomer' }], nextCursor: null } } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><NoisyTenantsPage /></MemoryRouter></QueryClientProvider>);
    await userEvent.type(screen.getByLabelText('Minimum requests'), '3');
    expect(await screen.findByRole('link', { name: 'tenant-a' })).toHaveAttribute('href', '/tenants/tenant-a/usage');
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.queryByText('NeverExposeCustomer')).not.toBeInTheDocument();
  });
});
