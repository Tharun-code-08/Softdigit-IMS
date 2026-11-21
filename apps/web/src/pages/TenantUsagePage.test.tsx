import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { TenantUsagePage } from './TenantUsagePage';
import { api } from '@/api/client';
vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => <header><h1>{title}</h1>{children}</header> }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
describe('tenant usage page', () => {
  it('uses the API plan and explicitly reports unconfigured quotas', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: { plan: 'PRO', policies: {}, usage: [], budgets: [], truncated: false } } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TenantUsagePage /></QueryClientProvider>);
    expect(await screen.findByText('Plan: PRO')).toBeInTheDocument();
    expect(screen.getByText(/No quota policies configured/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/tenant-usage', { params: { days: 30 } });
  });
  it('shows authorization failures without inventing usage', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Forbidden'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TenantUsagePage /></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Usage is unavailable');
  });
});
