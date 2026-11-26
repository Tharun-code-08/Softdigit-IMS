import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { BackupStatus } from '@/hooks/use-backups';
import { BackupScheduleCard } from './BackupScheduleCard';

vi.mock('@/api/client', () => ({ api: { put: vi.fn() } }));
afterEach(cleanup);

const base: BackupStatus = { googleDriveConfigured: false, googleDriveConnected: false, googleDriveEmail: null, latestBackupAt: null, schemaVersion: 1, encryptionReady: true };

function show(status: BackupStatus) {
  render(<QueryClientProvider client={new QueryClient()}><BackupScheduleCard status={status} /></QueryClientProvider>);
  return userEvent.setup();
}

describe('Scheduled backups card', () => {
  it('saves a daily schedule keeping 14 copies', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { frequency: 'daily', keep: 14 } });
    const user = show({ ...base, schedule: { frequency: 'off', keep: 7 }, lastScheduled: null });
    await user.selectOptions(screen.getByLabelText('How often'), 'daily');
    await user.clear(screen.getByLabelText('Copies to keep'));
    await user.type(screen.getByLabelText('Copies to keep'), '14');
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(api.put).toHaveBeenCalledWith('/backups/schedule', { frequency: 'daily', keep: 14 });
  });

  it('shows a failed scheduled backup', () => {
    show({ ...base, schedule: { frequency: 'daily', keep: 7 }, lastScheduled: { status: 'FAILED', startedAt: '2026-11-17T02:20:00Z', completedAt: null, errorMessage: 'disk full' } });
    expect(screen.getByRole('alert')).toHaveTextContent('disk full');
  });

  it('cannot schedule without encryption on the server', async () => {
    const user = show({ ...base, encryptionReady: false, schedule: { frequency: 'off', keep: 7 }, lastScheduled: null });
    expect(screen.getByRole('alert')).toHaveTextContent('encryption is not set up');
    await user.selectOptions(screen.getByLabelText('How often'), 'weekly');
    expect(screen.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
  });

  it('offers Plus instead of a schedule on a plan without backup automation', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <BackupScheduleCard status={{ ...base, schedule: { frequency: 'off', keep: 7 }, lastScheduled: null }} automationAllowed={false} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upgrade to Plus' })).toHaveAttribute('href', '/upgrade');
    expect(screen.queryByLabelText('How often')).not.toBeInTheDocument();
  });

  it('shows nothing for an older server without schedules', () => {
    const { container } = render(<QueryClientProvider client={new QueryClient()}><BackupScheduleCard status={base} /></QueryClientProvider>);
    expect(container).toBeEmptyDOMElement();
  });
});
