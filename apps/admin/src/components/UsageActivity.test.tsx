import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { UsageActivity } from './UsageActivity';
import { choose } from '@/test/choose';
const pending = { snapshot: { ready: false, dirty: true, scannedAt: null, error: null }, users: null, lastActivityAt: null, storage: { allocatedBytes: '1024', verifiedActiveBytes: null, coverage: 'historical-initialization-required', categories: [], largest: [], growth: [] }, documentActivity: { total: null, definition: 'Recorded headers', daily: [] }, operationStates: [], executions: [], integrations: [], connections: [] };
describe('source activity and execution history', () => {
  it('shows pending source totals honestly and sends filtered, bounded pagination requests', async () => {
    const load = vi.fn(async (path: string, params: Record<string, unknown>) => path === '/activity' ? pending : path === '/history' ? { items: [], nextCursor: null, definition: 'Logical consumption' } : { items: params.after ? [] : [{ id: 'op', jobType: 'export', category: 'job', status: 'FAILED', attempts: 2, queuedAt: '2026-11-13T01:00:00Z', durationMs: 42, correlationId: 'trace-1' }], nextCursor: params.after ? null : 'next-id' });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><UsageActivity scopeKey="tenant-a" days={7} load={load} /></QueryClientProvider>);
    expect(await screen.findByText(/Source totals have not been verified/)).toBeInTheDocument();
    expect(screen.getByText(/Historical storage initialization required/)).toBeInTheDocument();
    expect(await screen.findByText('trace-1')).toBeInTheDocument();
    await choose(screen.getByLabelText('Execution status'), 'FAILED');
    await waitFor(() => expect(load).toHaveBeenCalledWith('/operations', expect.objectContaining({ days: 7, status: 'FAILED', limit: 25 })));
    fireEvent.click(await screen.findByText('Next executions'));
    expect(await screen.findByText('No executions match these filters.')).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith('/operations', expect.objectContaining({ after: 'next-id' }));
  });
  it('renders request failures without fabricated source data', async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><UsageActivity scopeKey="tenant-b" days={1} load={async () => { throw new Error('Forbidden'); }} /></QueryClientProvider>);
    expect(await screen.findByText('Activity is unavailable. Try again.')).toBeInTheDocument();
    expect(screen.queryByText('0 total')).not.toBeInTheDocument();
  });
});

