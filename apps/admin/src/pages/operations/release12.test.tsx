import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OnCallSection } from '@/components/OnCallSection';
import { monitoringApi, type PagerView, type ReleasesView } from '@/lib/monitoring-api';
import { ReleasesPage } from './ReleasesPage';
import { SchedulesPage } from './SchedulesPage';

const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

const pager: PagerView = {
  settings: { emails: ['ops@example.com'], whatsappNumbers: [], repeatMinutes: 15 },
  updatedAt: null,
  channels: { email: { ready: true }, whatsapp: { ready: false, template: null, why: 'Set PLATFORM_ALERT_WHATSAPP_TEMPLATE once Meta approves the alert template.' }, sms: { ready: false, why: 'Off by decision.' } },
};

const releases: ReleasesView = {
  running: '1.4.0+abc1234',
  releases: [{ id: 'r1', version: '1.4.0', commitSha: 'abc1234', firstSeenAt: '2027-06-20T00:00:00Z', lastSeenAt: '2027-06-22T00:00:00Z', source: 'boot', notes: null, recordedByEmail: null }],
  backups: { configured: false, source: null, error: null, lastBackupAt: null, lastBackupBytes: null, lastRestoreDrillAt: null, lastRestoreDrillResult: null, backupAgeHours: null, restoreDrillAgeDays: null },
  minimumVersions: { android: '2.0.0', ios: null, desktop: null },
  phoneSwitches: [],
  apps: { android: { versions: [{ version: '2.1.0', devices: 5 }, { version: '1.9.0', devices: 2 }], devices: 7, belowMinimum: 2 }, ios: { versions: [], devices: 0, belowMinimum: 0 }, desktop: { reported: false, why: 'The desktop app does not report its version yet.' } },
  heartbeat: { configured: false, lastPingAt: null, lastOk: null, lastError: null },
  sites: [{ url: 'https://app.example.com', ok: true, detail: 'HTTP 200', certDaysLeft: 50 }],
};

describe('Release 12: never miss a problem', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('saves on-call contacts with a reason, and sends a test page showing each channel', async () => {
    vi.spyOn(monitoringApi, 'pager').mockResolvedValue(pager);
    const save = vi.spyOn(monitoringApi, 'setPager').mockResolvedValue({ ...pager, replayed: false });
    vi.spyOn(monitoringApi, 'testPager').mockResolvedValue({ results: [{ channel: 'email', to: 'ops@example.com', ok: true }, { channel: 'whatsapp', to: '••••3210', ok: false, error: 'not ready' }] });
    wrap(<OnCallSection />);
    expect(await screen.findByText(/PLATFORM_ALERT_WHATSAPP_TEMPLATE/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send a test page' }));
    expect(await screen.findByText('Email to ops@example.com: sent')).toBeTruthy();
    expect(screen.getByText('WhatsApp to ••••3210: not sent (not ready)')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/WhatsApp numbers/), { target: { value: '+919876543210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'New on-call phone' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ emails: ['ops@example.com'], whatsappNumbers: ['+919876543210'], repeatMinutes: 15, reason: 'New on-call phone', requestId: expect.any(String) }));
  });

  it('lists schedules and marks a failed last run', async () => {
    vi.spyOn(monitoringApi, 'schedules').mockResolvedValue({
      at: '2027-06-22T12:00:00Z',
      schedules: [
        { queue: 'platform-checks', key: 'platform-health-check', name: 'health-check', pattern: '*/5 * * * *', everyMs: null, tz: null, nextRunAt: '2027-06-22T12:05:00Z', lastRunAt: '2027-06-22T12:00:00Z', lastState: 'completed', lastError: null, late: false },
        { queue: 'subscription-lifecycle', key: 'daily', name: 'daily', pattern: '0 3 * * *', everyMs: null, tz: null, nextRunAt: null, lastRunAt: '2027-06-22T03:00:00Z', lastState: 'failed', lastError: 'SMTP down', late: true },
      ],
    });
    wrap(<SchedulesPage />);
    expect(await screen.findByText('SMTP down')).toBeTruthy();
    expect(screen.getByText('1 late or failing.')).toBeTruthy();
  });

  it('says plainly when backups and the heartbeat are not set up, and shows app versions below the minimum', async () => {
    vi.spyOn(monitoringApi, 'releases').mockResolvedValue(releases);
    wrap(<ReleasesPage />);
    expect(await screen.findByText(/PLATFORM_BACKUP_STATUS_FILE/)).toBeTruthy();
    expect(screen.getByText(/off until PLATFORM_HEARTBEAT_URL is set/)).toBeTruthy();
    expect(screen.getByText('2 below 2.0.0')).toBeTruthy();
    expect(screen.getByText('Running 1.4.0+abc1234.')).toBeTruthy();
  });

  it('switches a section of the phone app off below a version, with a reason', async () => {
    vi.spyOn(monitoringApi, 'releases').mockResolvedValue(releases);
    const save = vi.spyOn(monitoringApi, 'setPhoneSwitches').mockResolvedValue({ phoneSwitches: [], replayed: false });
    wrap(<ReleasesPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Switch off Point of sale' }));
    const below = screen.getByLabelText('Point of sale: only below version');
    const button = screen.getByRole('button', { name: 'Save sections…' }) as HTMLButtonElement;
    fireEvent.change(below, { target: { value: '2.2' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(below, { target: { value: '2.2.0' } });
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Sale totals are wrong' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ switches: [{ section: 'pos', below: '2.2.0' }], reason: 'Sale totals are wrong', requestId: expect.any(String) }));
  });
});
