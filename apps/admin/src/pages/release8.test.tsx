import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { incidentsApi, maintenanceApi, securityApi, type Incident, type SecuritySummary } from '@/lib/incidents-api';
import { NAV_GROUPS } from '@/lib/navigation';
import { adminLink } from '@/lib/safe-redirect';
import { IncidentDetailPage } from './incidents/IncidentDetailPage';
import { IncidentsPage } from './incidents/IncidentsPage';
import { MaintenancePage } from './incidents/MaintenancePage';
import { SecurityCenterPage } from './security/SecurityCenterPage';

const INC = '7a1b2c3d-1111-4111-8111-111111111111';
const ALERT = '9e8d7c6b-2222-4222-8222-222222222222';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function wrap(ui: React.ReactNode, path = '/', route = '*') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
          <Route path="/incidents/:incidentId" element={<p>Detail page</p>} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const summary: SecuritySummary = {
  days: 7,
  generatedAt: '2026-12-05T10:00:00Z',
  note: 'Visibility only.',
  eventsRecordedFrom: '2026-12-01T00:00:00Z',
  droppedOnThisInstance: 0,
  deniedAdmin: { source: 'platform_security_events', total: 4, lastDayByHour: [{ hour: '2026-12-05T09:00:00Z', count: 4 }], byReason: [{ reason: 'NOT_PLATFORM_ADMIN', count: 4 }], topAccounts: [{ userId: 'u1', name: 'Asha', count: 4 }] },
  signIns: { source: 'auth_events', failedByDay: [{ day: '2026-12-05', count: 3 }], failedByReason: [], repeatedFailures: [], unknownAccount: 2, unknownAccountByDay: [], lockouts: 0, lockedNow: [] },
  mfaAndSessions: { source: 'platform_audit_logs', mfaResets: [], twoStepTurnedOff: 0, sessionsEndedByPlatform: 0, sessionsRevoked: [], refreshTokenReuse: 0 },
  supportAccess: { source: 'support_sessions', activeNow: [], started: 1, ended: 1 },
  rateLimits: { source: 'none', byDay: [] },
};

const incident = (over: Partial<Incident> = {}): Incident => ({
  id: INC,
  number: 12,
  title: 'Queue backlog on worker-2',
  severity: 'SEV2',
  status: 'INVESTIGATING',
  services: ['queues'],
  scope: 'ALL',
  companies: [],
  owner: { id: 'u1', name: 'Asha' },
  responders: [],
  createdBy: { id: 'u1', name: 'Asha' },
  impactSummary: null,
  startedAt: '2026-12-05T09:00:00Z',
  detectedAt: '2026-12-05T09:05:00Z',
  acknowledgedAt: '2026-12-05T09:06:00Z',
  resolvedAt: null,
  version: 3,
  diagnosticIds: [],
  alerts: [],
  conversations: [],
  timeline: [{ id: 't1', kind: 'note', at: '2026-12-05T09:10:00Z', author: { id: 'u1', name: 'Asha' }, body: 'Internal: worker-2 OOM', data: null }],
  updates: [],
  review: null,
  actions: [],
  ...over,
});

beforeEach(() => vi.restoreAllMocks());

describe('Control Center release 8: navigation and links', () => {
  it('adds the incident pages and the Security events page', () => {
    const items = (label: string) => NAV_GROUPS.find((g) => g.label === label)?.items.map((i) => i.to);
    expect(items('Operations')).toEqual(expect.arrayContaining(['/incidents', '/maintenance']));
    expect(items('Security')).toContain('/security');
  });

  it('accepts links to the new pages only', () => {
    expect(adminLink('/security')).toBe('/security');
    expect(adminLink(`/incidents/${INC}`)).toBe(`/incidents/${INC}`);
    expect(adminLink('/maintenance')).toBe('/maintenance');
    expect(adminLink('//evil.example/incidents')).toBeNull();
    expect(adminLink('/incidentsX')).toBeNull();
  });
});

describe('Security events', () => {
  it('shows the summary and loads the event list only when asked', async () => {
    vi.spyOn(securityApi, 'summary').mockResolvedValue(summary);
    vi.spyOn(securityApi, 'retention').mockResolvedValue({ rows: [{ store: 'Security events', kept: '90 days', holds: 'Kind, account ID, address', source: 'code' }], note: 'Per store.' });
    const events = vi.spyOn(securityApi, 'events').mockResolvedValue({ items: [], nextCursor: null });
    wrap(<SecurityCenterPage />);
    expect(await screen.findByText('Refused admin requests')).toBeInTheDocument();
    expect(await screen.findByText('90 days')).toBeInTheDocument();
    expect(events).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show events' }));
    await waitFor(() => expect(events).toHaveBeenCalledTimes(1));
  });
});

describe('Security events rows', () => {
  const listed: SecuritySummary = {
    ...summary,
    signIns: { ...summary.signIns, repeatedFailures: [{ userId: 'u2', name: 'Ravi', count: 5 }], lockedNow: [{ userId: 'u3', name: 'Meena', lockedUntil: '2026-12-05T12:00:00Z', failedCount: 5 }] },
    supportAccess: { ...summary.supportAccess, activeNow: [{ id: 's1', companyId: 'c1', companyName: 'Acme Traders', operator: 'Admin One', activatedAt: '2026-12-05T10:00:00Z', expiresAt: '2026-12-05T11:00:00Z' }] },
  };

  it.each([
    ['Accounts refused most', 'Asha', '4'],
    ['Repeated failed sign-ins', 'Ravi', '5'],
    ['Locked now', 'Meena', null],
    ['Active support sessions', 'Acme Traders', 'Admin One'],
  ])('opens the record from a plain cell of "%s", as its link does', async (caption, name, cell) => {
    vi.spyOn(securityApi, 'summary').mockResolvedValue(listed);
    vi.spyOn(securityApi, 'retention').mockResolvedValue({ rows: [], note: '' });
    wrap(<SecurityCenterPage />);
    const table = await screen.findByRole('table', { name: caption });
    const link = within(table).getByRole('link', { name });
    const href = link.getAttribute('href');
    // Where the other cell is only a date, take the last one of the row.
    fireEvent.click(cell ? within(table).getByText(cell) : link.closest('tr')!.lastElementChild!);
    expect(screen.getByTestId('where').textContent).toBe(href);
  });
});

describe('Incidents', () => {
  it('opens an incident from a plain cell of its row, as its title link does', async () => {
    vi.spyOn(incidentsApi, 'list').mockResolvedValue({
      items: [{ ...incident(), owner: { id: 'u1', name: 'Asha' }, affectedCount: null, publishedUpdates: 0, openActions: 0, hasReview: false }],
      nextCursor: null,
      openActions: [],
    });
    wrap(<IncidentsPage />, '/incidents');
    const href = (await screen.findByRole('link', { name: '#12 Queue backlog on worker-2' })).getAttribute('href');
    fireEvent.click(screen.getByText('all workspaces'));
    expect(screen.getByText('Detail page')).toBeInTheDocument();
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('opens a linked support conversation from anywhere on its line, as its link does', async () => {
    vi.spyOn(incidentsApi, 'get').mockResolvedValue(incident({ conversations: [{ id: 'conv-1', status: 'HUMAN', createdAt: '2026-12-05T09:00:00Z', companyName: 'Acme Traders' }] }));
    vi.spyOn(incidentsApi, 'people').mockResolvedValue([]);
    wrap(<IncidentDetailPage />, `/x/${INC}`, '/x/:incidentId');
    const link = await screen.findByRole('link', { name: 'Support conversation' });
    const href = link.getAttribute('href');
    fireEvent.click(link.closest('li')!);
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('opens an incident from an alert with the alert linked and the title prefilled', async () => {
    vi.spyOn(incidentsApi, 'list').mockResolvedValue({ items: [], nextCursor: null, openActions: [] });
    vi.spyOn(incidentsApi, 'people').mockResolvedValue([{ id: 'u1', name: 'Asha' }]);
    const create = vi.spyOn(incidentsApi, 'create').mockResolvedValue({ id: INC, number: 12, replayed: false });
    wrap(<IncidentsPage />, `/incidents?fromAlert=${ALERT}&title=${encodeURIComponent('CPU high')}`);
    expect(await screen.findByText('Open an incident from this alert')).toBeInTheDocument();
    expect(screen.getByDisplayValue('CPU high')).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Open incident' });
    expect(confirm).toBeDisabled(); // no service chosen yet
    fireEvent.click(screen.getByLabelText('Database'));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({ alertId: ALERT, title: 'CPU high', services: ['database'], scope: 'ALL', severity: 'SEV2' });
    expect(await screen.findByText('Detail page')).toBeInTheDocument();
  });

  it('publishes to customers only after the text is confirmed, and never sends notes', async () => {
    vi.spyOn(incidentsApi, 'get').mockResolvedValue(incident());
    vi.spyOn(incidentsApi, 'people').mockResolvedValue([{ id: 'u1', name: 'Asha' }]);
    const publish = vi.spyOn(incidentsApi, 'publish').mockResolvedValue({ id: 'u9', status: 'INVESTIGATING', affected: null });
    wrap(<IncidentDetailPage />, `/x/${INC}`, '/x/:incidentId');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish update…' }));
    const confirm = screen.getByRole('button', { name: 'Publish to customers' });
    fireEvent.change(screen.getByLabelText(/What customers will read/), { target: { value: 'Some reports are delayed. We are working on it.' } });
    expect(confirm).toBeDisabled();
    expect(screen.getByLabelText('Preview')).toHaveTextContent('Some reports are delayed.');
    expect(screen.getByLabelText('Preview')).not.toHaveTextContent('worker-2');
    fireEvent.click(screen.getByLabelText(/holds no internal detail/));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    const [id, body] = publish.mock.calls[0];
    expect(id).toBe(INC);
    expect(body).toMatchObject({ body: 'Some reports are delayed. We are working on it.', customerVisible: true });
    expect(JSON.stringify(body)).not.toContain('worker-2');
  });
});

describe('Maintenance', () => {
  it('refuses a window that ends before it starts', async () => {
    vi.spyOn(maintenanceApi, 'list').mockResolvedValue([]);
    const schedule = vi.spyOn(maintenanceApi, 'schedule');
    wrap(<MaintenancePage />);
    expect(await screen.findByText('None.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule maintenance' }));
    fireEvent.change(screen.getByLabelText('Starts (your time)'), { target: { value: '2027-01-10T10:00' } });
    fireEvent.change(screen.getByLabelText('Ends (your time)'), { target: { value: '2027-01-10T09:00' } });
    expect(screen.getByText('The window must end after it starts.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ends (your time)'), { target: { value: '2027-01-20T09:00' } });
    expect(screen.getByText('A window lasts at most 7 days.')).toBeInTheDocument();
    expect(schedule).not.toHaveBeenCalled();
  });
});
