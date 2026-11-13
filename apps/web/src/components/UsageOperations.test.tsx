import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageOperations } from './UsageOperations';
import { api } from '@/api/client';
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
const id = '11111111-1111-4111-8111-111111111111';
const performance = { observedResponses: '2', averageMs: 300, errorRate: 0.5, requestsPerMinute: 0.01, latency: { method: 'histogram-upper-bound', p50: 100, p95: 500, p99: 500 }, statuses: [{ status: 500, requests: '1' }], endpoints: [{ endpoint: 'TestController.read', requests: '2', average_ms: 300 }] };
function mount() { return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><UsageOperations days={7} /></QueryClientProvider>); }
describe('usage operational controls', () => {
  beforeEach(() => {
    let status = 'OPEN';
    vi.mocked(api.get).mockImplementation(async (url) => ({ data: { success: true, data: String(url).endsWith('/performance') ? performance : String(url).includes('/correlations/') ? { items: [{ id, category: 'workflow', metric: 'completed', durationMs: 50, occurredAt: '2026-11-13T00:00:00Z', dimensions: { jobType: 'test-flow' } }], truncated: false } : { items: [{ id, resource: 'api_requests', threshold: 80, observed: '8', quotaLimit: '10', status, createdAt: '2026-11-13T00:00:00Z' }], nextCursor: null } } }));
    vi.mocked(api.post).mockImplementation(async () => { status = 'ACKNOWLEDGED'; return { data: { acknowledged: true } }; });
  });
  it('renders backend performance and persists alert acknowledgement', async () => {
    mount();
    expect(await screen.findByText(/2 observed responses/)).toBeInTheDocument();
    expect(screen.getByText(/P50 ≤ 100 ms/)).toBeInTheDocument();
    expect(screen.getByText('TestController.read')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/tenant-usage/alerts/${id}/acknowledge`));
    expect(await screen.findByText('ACKNOWLEDGED')).toBeInTheDocument();
  });
  it('validates correlation IDs and displays the API operation timeline', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Find operation' }));
    expect(await screen.findByText('Enter a valid correlation UUID.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Correlation ID'), { target: { value: id } });
    fireEvent.click(screen.getByRole('button', { name: 'Find operation' }));
    expect(await screen.findByText(/workflow · completed · 50 ms · test-flow/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(`/tenant-usage/correlations/${id}`);
  });
});
