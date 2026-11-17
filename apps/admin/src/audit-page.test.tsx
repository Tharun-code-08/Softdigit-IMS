import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigAuditEntry, ConfigAuditPage } from './lib/config-audit';
import { configApi } from './lib/platform-api';
import { AuditPage } from './pages/config/AuditPage';

const meta = { adminEmail: 'ops@example.com', recordCode: null };

const draftChange: ConfigAuditEntry = {
  id: 'a1',
  action: 'EXPORT_AUDIT',
  entityType: 'TenantModuleConfig',
  entityId: 'd1',
  userId: 'u1',
  oldValues: { value: { enabled: true, config: { label: 'Plants' } } },
  newValues: { platformAction: 'platform_config_draft_set', ...meta, after: { enabled: true, config: { label: 'Branches' } } },
  ipAddress: '203.0.113.7',
  createdAt: '2026-11-17T10:00:00.000Z',
};

const publish: ConfigAuditEntry = {
  ...draftChange,
  id: 'a2',
  entityType: 'ConfigVersion',
  oldValues: { value: { version: 3 } },
  newValues: { platformAction: 'platform_config_publish', ...meta, after: { version: 4, changeCount: 1 } },
};

const page = (items: ConfigAuditEntry[], nextCursor: string | null = null): ConfigAuditPage => ({
  items,
  meta: { nextCursor, limit: 20, hasMore: nextCursor !== null },
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/tenants/c1/audit']}>
        <Routes>
          <Route path="/tenants/:companyId/audit" element={<AuditPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('AuditPage', () => {
  it('lists config changes and shows what a draft change altered', async () => {
    vi.spyOn(configApi, 'audit').mockResolvedValue(page([draftChange]));
    const diff = vi.spyOn(configApi, 'diff');
    const user = userEvent.setup();
    renderPage();

    const row = (await screen.findByText('Draft changed')).closest('li') as HTMLElement;
    expect(within(row).getByText('ops@example.com', { exact: false })).toBeTruthy();
    expect(within(row).getByText('203.0.113.7', { exact: false })).toBeTruthy();

    const toggle = within(row).getByRole('button', { name: 'Show changes' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const table = within(row).getByRole('table');
    expect(within(table).getByText('config.label')).toBeTruthy();
    expect(within(table).getByText('"Plants"')).toBeTruthy();
    expect(within(table).getByText('"Branches"')).toBeTruthy();
    // A draft change carries its own before and after: no version diff to fetch.
    expect(diff).not.toHaveBeenCalled();

    await user.click(within(row).getByRole('button', { name: 'Hide changes' }));
    expect(within(row).queryByRole('table')).toBeNull();
  });

  it('shows the full config diff between the versions a publish moved between', async () => {
    vi.spyOn(configApi, 'audit').mockResolvedValue(page([publish]));
    const diff = vi.spyOn(configApi, 'diff').mockResolvedValue([{ path: 'company.rfqs.enabled', before: true, after: false }]);
    const user = userEvent.setup();
    renderPage();

    const row = (await screen.findByText('Published')).closest('li') as HTMLElement;
    expect(within(row).getByText('v3 → v4', { exact: false })).toBeTruthy();
    expect(diff).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Show changes' }));

    expect(await within(row).findByText('company.rfqs.enabled')).toBeTruthy();
    expect(diff).toHaveBeenCalledWith('c1', 3, 4);
  });

  it('says when a publish diff cannot be loaded', async () => {
    vi.spyOn(configApi, 'audit').mockResolvedValue(page([publish]));
    const err = new AxiosError('failed', '404');
    err.response = {
      status: 404,
      data: { success: false, error: { code: 'NOT_FOUND', message: 'Config version 3 not found' } },
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
    };
    vi.spyOn(configApi, 'diff').mockRejectedValue(err);
    const user = userEvent.setup();
    renderPage();

    const row = (await screen.findByText('Published')).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Show changes' }));
    expect((await within(row).findByRole('alert')).textContent).toContain('Config version 3 not found');
  });

  it('loads older changes on request, then says there are no more', async () => {
    const audit = vi
      .spyOn(configApi, 'audit')
      .mockResolvedValueOnce(page([publish], 'a2'))
      .mockResolvedValueOnce(page([draftChange]));
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Published');
    await user.click(screen.getByRole('button', { name: 'Load older changes' }));
    expect(await screen.findByText('Draft changed')).toBeTruthy();
    expect(audit).toHaveBeenLastCalledWith('c1', 'a2');
    expect(screen.queryByRole('button', { name: 'Load older changes' })).toBeNull();
    expect(screen.getByText('Start of the audit trail.')).toBeTruthy();
  });

  it('keeps the loaded changes when loading older ones fails', async () => {
    vi.spyOn(configApi, 'audit')
      .mockResolvedValueOnce(page([publish], 'a2'))
      .mockRejectedValueOnce(new Error('Network Error'));
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Published');
    await user.click(screen.getByRole('button', { name: 'Load older changes' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load older changes' })).toBeTruthy();
  });

  it('explains an empty audit trail', async () => {
    vi.spyOn(configApi, 'audit').mockResolvedValue(page([]));
    renderPage();
    expect(await screen.findByText('No config changes have been recorded for this tenant yet.')).toBeTruthy();
  });

  it('shows an error when the audit trail cannot be loaded', async () => {
    vi.spyOn(configApi, 'audit').mockRejectedValue(new Error('Network Error'));
    renderPage();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBeTruthy());
  });
});
