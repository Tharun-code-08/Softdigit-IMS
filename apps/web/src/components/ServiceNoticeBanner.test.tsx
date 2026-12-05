import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ServiceNoticeBanner } from './ServiceNoticeBanner';
import { useServiceNotices, type ServiceNotices } from '@/lib/service-notices';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/lib/service-notices', () => ({ useServiceNotices: vi.fn(), SERVICE_NOTICES_KEY: ['service-notices'] }));
afterEach(cleanup);

const notices = (data: Partial<ServiceNotices>) => ({ data: { incidents: [], maintenance: [], ...data } }) as never;
const incident = { id: 'i1', services: ['api'], status: 'IDENTIFIED' as const, message: 'Some pages are failing to load. We are on it.', updatedAt: '2026-12-05T10:00:00.000Z' };
const windowSoon = { id: 'm1', title: 'Database upgrade', message: 'The app may be unavailable for an hour.', services: ['database'], startsAt: '2026-12-07T20:00:00.000Z', endsAt: '2026-12-07T21:00:00.000Z', inProgress: false };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: 's', permissions: [], onboardingStage: 'DONE' } });
});

describe('Service notice banner', () => {
  it('shows the published incident update and planned maintenance', () => {
    vi.mocked(useServiceNotices).mockReturnValue(notices({ incidents: [incident], maintenance: [windowSoon] }));
    render(<ServiceNoticeBanner />);
    expect(screen.getByText(/found the cause/)).toBeInTheDocument();
    expect(screen.getByText(incident.message)).toBeInTheDocument();
    expect(screen.getByText(/Planned maintenance: Database upgrade/)).toBeInTheDocument();
  });

  it('shows nothing when there is nothing to tell, or the check failed', () => {
    vi.mocked(useServiceNotices).mockReturnValue(notices({}));
    const { container } = render(<ServiceNoticeBanner />);
    expect(container).toBeEmptyDOMElement();
    cleanup();
    vi.mocked(useServiceNotices).mockReturnValue({ data: undefined } as never);
    expect(render(<ServiceNoticeBanner />).container).toBeEmptyDOMElement();
  });

  it('remembers a dismissed update, and shows a newer one again', async () => {
    vi.mocked(useServiceNotices).mockReturnValue(notices({ incidents: [incident] }));
    render(<ServiceNoticeBanner />);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(incident.message)).not.toBeInTheDocument();
    cleanup();
    render(<ServiceNoticeBanner />);
    expect(screen.queryByText(incident.message)).not.toBeInTheDocument();
    cleanup();
    vi.mocked(useServiceNotices).mockReturnValue(notices({ incidents: [{ ...incident, status: 'RESOLVED', message: 'All fixed.', updatedAt: '2026-12-05T11:00:00.000Z' }] }));
    render(<ServiceNoticeBanner />);
    expect(screen.getByText('All fixed.')).toBeInTheDocument();
  });
});
