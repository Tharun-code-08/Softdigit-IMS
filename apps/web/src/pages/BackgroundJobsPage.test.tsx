import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { BackgroundJobsPage } from './BackgroundJobsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(cleanup);

function show(data: unknown) {
  vi.mocked(api.get).mockResolvedValue({ data: { data } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><BackgroundJobsPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Background jobs', () => {
  it('lists failures with the error and runs one again', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
    const user = show({
      failures: [{ id: 'f1', queue: 'backups', queueLabel: 'Backups', jobName: 'tenant-backup', jobId: 'j1', errorName: 'Error', errorMsg: 'disk full', attempts: 3, failedAt: '2026-11-17T02:20:00Z' }],
      lastWeek: [{ queue: 'backups', queueLabel: 'Backups', failed: 1 }],
      limit: 100,
    });
    expect(await screen.findByText('disk full')).toBeInTheDocument();
    expect(screen.getByTestId('jobs-failing')).toHaveTextContent('Backups 1');
    await user.click(screen.getByRole('button', { name: /Run again: Backups/ }));
    expect(api.post).toHaveBeenCalledWith('/settings/jobs/failures/f1/retry');
  });

  it('says all clear when nothing failed this week', async () => {
    show({ failures: [], lastWeek: [], limit: 100 });
    expect(await screen.findByTestId('jobs-healthy')).toHaveTextContent('No background job failed in the last 7 days');
  });
});
