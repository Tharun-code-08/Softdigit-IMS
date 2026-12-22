import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configApi, transferApi, type DraftImportResult } from './lib/platform-api';
import { TemplatesPage } from './pages/config/TemplatesPage';
import { choose } from '@/test/choose';

const version = (n: number) => ({ id: `v${n}`, version: n, sourceVersion: null, changeNote: null, publishedBy: 'u', publishedAt: '2026-11-05' });
const loaded = (over: Partial<DraftImportResult> = {}): DraftImportResult => ({
  mode: 'merge',
  planLocked: [],
  preview: { baseVersion: 0, issues: [], changes: [{ path: 'company.rfqs.enabled', before: true, after: false }] },
  ...over,
});

function apiError(status: number, error: { code: string; message: string; details?: unknown }) {
  const err = new AxiosError('failed', String(status));
  err.response = { status, data: { success: false, error }, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } };
  return err;
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/tenants/c1/templates']}>
        <Routes>
          <Route path="/tenants/:companyId/templates" element={<TemplatesPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const jsonFile = (name: string, text: string) => new File([text], name, { type: 'application/json' });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(transferApi, 'listTemplates').mockResolvedValue([
    { key: 'retail', version: 1, label: 'Retail & POS', description: 'For shops.', modules: { sales: { enabled: true }, rfqs: { enabled: false } } },
  ]);
  vi.spyOn(configApi, 'listVersions').mockResolvedValue([version(2), version(1)]);
});

describe('TemplatesPage', () => {
  it('loads a template only after confirming, and says nothing is live yet', async () => {
    const importDraft = vi.spyOn(transferApi, 'importDraft').mockResolvedValue(loaded());
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Turns off: rfqs.', { exact: false })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load into drafts' }));
    expect(importDraft).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm: load Retail & POS' }));

    await waitFor(() => expect(importDraft).toHaveBeenCalledWith('c1', { templateKey: 'retail' }));
    expect((await screen.findByRole('status')).textContent).toContain('Nothing is live until you publish');
    expect(screen.getByRole('link', { name: 'Go to preview and publish' }).getAttribute('href')).toBe('/tenants/c1/publish');
  });

  it('can cancel loading a template', async () => {
    const importDraft = vi.spyOn(transferApi, 'importDraft').mockResolvedValue(loaded());
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Load into drafts' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Load into drafts' })).toBeTruthy();
    expect(importDraft).not.toHaveBeenCalled();
  });

  it('warns about modules outside the plan and problems found in the preview', async () => {
    vi.spyOn(transferApi, 'importDraft').mockResolvedValue(
      loaded({
        planLocked: ['contracts'],
        preview: { baseVersion: 0, changes: [], issues: [{ path: 'shops.s1.sales.enabled', message: 'Sales requires Products' }] },
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Load into drafts' }));
    await user.click(screen.getByRole('button', { name: 'Confirm: load Retail & POS' }));
    expect((await screen.findByRole('status')).textContent).toContain('does not include: contracts');
    expect(screen.getByRole('alert').textContent).toContain('Sales requires Products');
  });

  it('imports a chosen file only after the admin confirms the replace', async () => {
    const importDraft = vi.spyOn(transferApi, 'importDraft').mockResolvedValue(loaded({ mode: 'replace' }));
    const user = userEvent.setup();
    renderPage();
    await user.upload(screen.getByLabelText('Config file'), jsonFile('staging.json', '{"format":"x"}'));
    const replace = await screen.findByRole('button', { name: 'Replace drafts with staging.json' });
    expect(importDraft).not.toHaveBeenCalled();
    await user.click(replace);
    await waitFor(() => expect(importDraft).toHaveBeenCalledWith('c1', { file: { format: 'x' } }));
  });

  it('refuses a file that is not JSON without calling the API', async () => {
    const importDraft = vi.spyOn(transferApi, 'importDraft').mockResolvedValue(loaded());
    const user = userEvent.setup();
    renderPage();
    await user.upload(screen.getByLabelText('Config file'), jsonFile('notes.json', 'not json'));
    expect((await screen.findByRole('alert')).textContent).toContain('notes.json is not a JSON file');
    expect(screen.queryByRole('button', { name: /Replace drafts/ })).toBeNull();
    expect(importDraft).not.toHaveBeenCalled();
  });

  it('lists every problem when the API refuses a file', async () => {
    vi.spyOn(transferApi, 'importDraft').mockRejectedValue(
      apiError(422, { code: 'CONFIG_INVALID', message: 'Invalid configuration', details: [{ path: 'modules.teleport', message: 'Unknown module' }, { path: 'schemaVersion', message: 'Too new' }] }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.upload(screen.getByLabelText('Config file'), jsonFile('bad.json', '{}'));
    await user.click(await screen.findByRole('button', { name: 'Replace drafts with bad.json' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Nothing was loaded');
    expect(alert.textContent).toContain('modules.teleport');
    expect(alert.textContent).toContain('schemaVersion');
  });

  it('exports the chosen version', async () => {
    const exportVersion = vi.spyOn(transferApi, 'exportVersion').mockResolvedValue({ format: 'x' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Version' }).getAttribute('data-value')).toBe('2'));
    await choose(screen.getByRole('combobox', { name: 'Version' }), '1');
    await user.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(exportVersion).toHaveBeenCalledWith('c1', 1));
    await waitFor(() => expect(click).toHaveBeenCalled());
  });

  it('says so when there is nothing to export', async () => {
    vi.spyOn(configApi, 'listVersions').mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Nothing has been published yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  });
});
