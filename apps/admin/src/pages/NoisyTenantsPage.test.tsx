import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { NoisyTenantsPage } from './NoisyTenantsPage';
function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

describe('privacy-safe operator usage view', () => {
  it('lists organisations by name without being asked, and excludes business content', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: { window: '2026-11-12T10:00:00Z', items: [{ companyId: 'tenant-a', companyName: 'Acme Retail', companyCode: 'ACME', requests: '42', customerName: 'NeverExposeCustomer' }], nextCursor: null } } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><NoisyTenantsPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('link', { name: 'Acme Retail' })).toHaveAttribute('href', '/tenants/tenant-a/usage');
    expect(get).toHaveBeenCalledWith('/platform/tenant-usage', { params: { threshold: '1', after: undefined } });
    await userEvent.type(screen.getByLabelText('Minimum requests'), '0');
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/platform/tenant-usage', { params: { threshold: '10', after: undefined } }));
    // Typing does not read once per keystroke: each read is audited.
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.queryByText('NeverExposeCustomer')).not.toBeInTheDocument();
  });

  it('opens the organisation usage from a plain cell of its row, as its name link does', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: { window: '2026-11-12T10:00:00Z', items: [{ companyId: 'tenant-a', companyName: 'Acme Retail', requests: '42' }], nextCursor: null } } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><NoisyTenantsPage /><Where /></MemoryRouter></QueryClientProvider>);
    const link = await screen.findByRole('link', { name: 'Acme Retail' });
    await userEvent.click(screen.getByText('42'));
    expect(screen.getByTestId('where').textContent).toBe(link.getAttribute('href'));
  });
});
