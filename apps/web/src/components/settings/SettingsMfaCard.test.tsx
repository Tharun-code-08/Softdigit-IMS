import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { SettingsMfaCard } from './SettingsMfaCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Status = {
  enabled: boolean;
  method: 'sms' | 'totp' | null;
  mobile?: boolean;
  app?: boolean;
  phone: string | null;
  enrolledAt: string | null;
  channels?: { sms: boolean; whatsapp: boolean };
};

const mobileOnly: Status = { enabled: true, method: 'sms', mobile: true, app: false, phone: '+91 ••••• 43210', enrolledAt: '2026-12-01T08:00:00.000Z', channels: { sms: true, whatsapp: false } };
const both: Status = { ...mobileOnly, app: true };
const appOnly: Status = { enabled: true, method: 'totp', mobile: false, app: true, phone: null, enrolledAt: '2026-12-01T08:00:00.000Z' };
const off: Status = { enabled: false, method: null, mobile: false, app: false, phone: null, enrolledAt: null };

function show(status: Status) {
  vi.mocked(api.get).mockResolvedValue({ data: { data: status } });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SettingsMfaCard />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('Two-step verification card: two ways', () => {
  it('shows mobile codes as the main way and offers to add the authenticator app', async () => {
    show(mobileOnly);
    const mobile = await screen.findByTestId('way-mobile');
    expect(within(mobile).getByText(/Mobile code · main way/)).toBeInTheDocument();
    expect(within(mobile).getByText('On')).toBeInTheDocument();
    const app = screen.getByTestId('way-app');
    expect(within(app).getByText('Not set up')).toBeInTheDocument();
    expect(within(app).getByRole('button', { name: 'Add an authenticator app' })).toBeInTheDocument();
    // With only one way on, neither can be removed: that would leave no way to confirm a sign-in.
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('shows both ways on, each with a Remove button, and asks which code the confirm step uses', async () => {
    const user = show(both);
    const mobile = await screen.findByTestId('way-mobile');
    const app = screen.getByTestId('way-app');
    expect(within(mobile).getByText('On')).toBeInTheDocument();
    expect(within(app).getByText('On')).toBeInTheDocument();
    expect(within(app).queryByRole('button', { name: 'Add an authenticator app' })).toBeNull();

    await user.click(within(app).getByRole('button', { name: 'Remove' }));
    const group = await screen.findByRole('group', { name: 'Which code will you enter?' });
    // The main way (mobile) is the default proof; the app is one click away.
    expect(within(group).getByRole('button', { name: 'Code from my mobile' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Authenticator app' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/Codes to your mobile still work/)).toBeInTheDocument();
  });

  it('removes the app with a code from the mobile and says which way it was', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { mobile: true, app: false, method: 'sms' } } });
    const user = show(both);
    await user.click(within(await screen.findByTestId('way-app')).getByRole('button', { name: 'Remove' }));

    const dialog = await screen.findByRole('dialog');
    // The Remove button in the dialog is disabled until a full code is typed.
    const dialogRemove = within(dialog).getByRole('button', { name: 'Remove' });
    expect(dialogRemove).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Code from your mobile'), '123456');
    expect(dialogRemove).toBeEnabled();
    await user.click(dialogRemove);

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/method/remove', { remove: 'totp', code: '123456', method: 'sms' }),
    );
  });

  it('removes the mobile codes with a code from the app once the app is chosen as the proof', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { mobile: false, app: true, method: 'totp' } } });
    const user = show(both);
    await user.click(within(await screen.findByTestId('way-mobile')).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The authenticator app becomes your only way/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Authenticator app' }));
    await user.type(within(dialog).getByLabelText('Current authenticator code'), '654321');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/method/remove', { remove: 'sms', code: '654321', method: 'totp' }),
    );
  });

  it('sends no method when only one way is on, so an older server accepts the call', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { backupCodes: ['a', 'b'], regeneratedAt: '2026-12-10T10:00:00.000Z' } } });
    const user = show(appOnly);
    await user.click(await screen.findByRole('button', { name: 'Regenerate backup codes' }));
    await user.type(await screen.findByLabelText('Current authenticator code'), '111222');
    await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/backup-codes/regenerate', { code: '111222', method: undefined }),
    );
  });

  it('labels the app as the main way when it is the only one, and lets mobile codes be added', async () => {
    show(appOnly);
    const app = await screen.findByTestId('way-app');
    expect(within(app).getByText(/Authenticator app \(MFA\) · main way/)).toBeInTheDocument();
    const mobile = screen.getByTestId('way-mobile');
    expect(within(mobile).getByText('Off')).toBeInTheDocument();
    expect(within(mobile).getByRole('button', { name: 'Add mobile codes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('shows the set-up choices when two-step is off', async () => {
    show(off);
    expect(await screen.findByText('Disabled')).toBeInTheDocument();
    expect(screen.queryByTestId('way-mobile')).toBeNull();
    expect(screen.queryByTestId('way-app')).toBeNull();
  });
});
