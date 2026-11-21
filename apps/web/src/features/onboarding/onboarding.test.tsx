import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { OnboardingTask } from '@/api/onboarding';
import type { ImportDetail } from '@/api/imports';
import { ChecklistPanel } from './ChecklistPanel';
import { ProgressBar } from './shared';
import { MappingEditor } from '@/features/imports/MappingEditor';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => <header><h1>{title}</h1>{children}</header> }));
vi.mock('@/store/authStore', () => {
  const state = { user: { id: 'u1', companyId: 'c1', permissions: ['data_import:read', 'data_import:write', 'onboarding:manage'] } };
  const useAuthStore = (selector: (s: typeof state) => unknown) => selector(state);
  useAuthStore.getState = () => state;
  return { useAuthStore };
});

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

function wrap(ui: React.ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const task = (over: Partial<OnboardingTask>): OnboardingTask => ({
  key: 'import_products',
  label: 'Import products',
  description: 'Bring in your item master.',
  step: 'data',
  mandatory: true,
  skippable: true,
  dependsOn: [],
  path: '/imports?domain=PRODUCTS',
  status: 'PENDING',
  satisfied: false,
  blockedBy: [],
  completedAt: null,
  completedByName: null,
  skippedAt: null,
  skippedByName: null,
  skipReason: null,
  ...over,
});

describe('ProgressBar', () => {
  it('reports real counts to assistive technology', () => {
    render(<ProgressBar value={3} max={12} label="Setup" />);
    const bar = screen.getByRole('progressbar', { name: 'Setup' });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar).toHaveAttribute('aria-valuemax', '12');
    expect(screen.getByText('3 / 12 (25%)')).toBeInTheDocument();
  });

  it('does not invent a percentage when the total is unknown', () => {
    render(<ProgressBar value={0} max={0} label="Validating" />);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(screen.getByText('Starting…')).toBeInTheDocument();
  });
});

describe('ChecklistPanel', () => {
  it('shows who completed a task, what is optional and what a task waits on', () => {
    wrap(
      <ChecklistPanel
        canManage
        tasks={[
          task({ key: 'business_profile', label: 'Complete business profile', skippable: false, status: 'COMPLETED', satisfied: true, completedByName: 'Meera', completedAt: '2026-11-01T10:00:00Z' }),
          task({ key: 'import_opening_stock', label: 'Import opening stock', blockedBy: ['import_products'] }),
          task({}),
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(within(items[0]).getByText(/Completed by Meera/)).toBeInTheDocument();
    expect(within(items[0]).getByText('Required')).toBeInTheDocument();
    expect(within(items[1]).getByText('Waiting on: Import products')).toBeInTheDocument();
    expect(within(items[2]).getByText('Optional')).toBeInTheDocument();
  });

  it('skips an optional task only with a reason', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: {} } });
    const user = userEvent.setup();
    wrap(<ChecklistPanel canManage tasks={[task({})]} />);
    await user.click(screen.getByRole('button', { name: 'Skip Import products' }));
    const confirm = screen.getByRole('button', { name: 'Skip task' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), 'We will enter them by hand');
    await user.click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/onboarding/tasks/import_products/skip', { reason: 'We will enter them by hand' }));
  });

  it('hides skip controls from people who cannot manage onboarding', () => {
    wrap(<ChecklistPanel canManage={false} tasks={[task({})]} />);
    expect(screen.queryByRole('button', { name: /^Skip/ })).not.toBeInTheDocument();
  });
});

describe('MappingEditor', () => {
  const job = {
    id: 'job-1',
    domain: 'PRODUCTS',
    headers: ['Item Name', 'SKU Code', 'Selling Price', 'Purchase Price', 'Category Name', 'Notes'],
    mapping: { name: 0, sku: 1, sellingPrice: 2, purchasePrice: 3, category: null },
    suggestions: [{ field: 'sku', column: 1, header: 'SKU Code', confidence: 'alias' }],
    options: { defaultShopId: null, effectiveDate: null, skipInvalidRows: false },
    mappingProfileId: null,
    domainDefinition: {
      domain: 'PRODUCTS',
      label: 'Products',
      description: '',
      permission: 'product:write',
      strict: false,
      dependsOn: [],
      fields: [
        { key: 'sku', label: 'SKU', type: 'code', required: true, description: 'Unique code', aliases: [] },
        { key: 'name', label: 'Product name', type: 'text', required: true, description: 'Name', aliases: [] },
        { key: 'category', label: 'Category', type: 'text', required: true, description: 'Category', aliases: [] },
        { key: 'sellingPrice', label: 'Selling price', type: 'decimal', required: true, description: '', aliases: [] },
        { key: 'purchasePrice', label: 'Cost price', type: 'decimal', required: true, description: '', aliases: [] },
      ],
    },
  } as unknown as ImportDetail;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/rows')) return { data: { data: { items: [{ id: 'r1', rowNumber: 2, raw: ['Rice', 'R-1', '52', '40', 'Grains', ''], status: 'PENDING', issues: [] }], meta: { hasMore: false, nextCursor: null } } } };
      return { data: { data: [] } };
    });
  });

  it('blocks validation until every required field is mapped, then sends the mapping', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { data: { id: 'job-1' } } });
    const user = userEvent.setup();
    wrap(<MappingEditor job={job} onSaved={() => undefined} />);
    expect(screen.getByText('Still to map: Category')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Validate rows' })).toBeDisabled();
    expect(screen.getByText('Ignored columns: Category Name, Notes')).toBeInTheDocument();
    expect(await screen.findByText('R-1')).toBeInTheDocument();
    expect(screen.getByText('Recognised')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/^Category/), '4');
    await user.click(screen.getByRole('button', { name: 'Validate rows' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/imports/job-1/mapping', expect.objectContaining({ mapping: expect.objectContaining({ category: 4, sku: 1 }) })));
  });

  it('shows the server’s mapping problems against the field', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { status: 422, data: { error: { code: 'INVALID_MAPPING', message: 'bad', details: { problems: [{ field: 'sellingPrice', code: 'INCOMPATIBLE_MAPPING', message: 'Column "Notes" holds text, but Selling price needs numbers' }] } } } } });
    const user = userEvent.setup();
    wrap(<MappingEditor job={{ ...job, mapping: { ...job.mapping, category: 4 } } as ImportDetail} onSaved={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Validate rows' }));
    expect((await screen.findAllByText(/holds text, but Selling price needs numbers/)).length).toBeGreaterThan(0);
  });
});

describe('ImportDetailPage', () => {
  it('asks to skip invalid rows explicitly before confirming a master-data import', async () => {
    const { ImportDetailPage } = await import('@/pages/ImportDetailPage');
    const detail = {
      id: 'job-2',
      domain: 'PRODUCTS',
      status: 'VALIDATION_FAILED',
      stage: 'Validation found problems',
      fileName: 'products.csv',
      fileSize: 120,
      headers: ['SKU'],
      mapping: { sku: 0 },
      sheetName: 'CSV',
      headerRow: 1,
      options: { defaultShopId: null, effectiveDate: null, skipInvalidRows: false },
      counts: { total: 3, valid: 2, invalid: 1, duplicate: 0, warnings: 0, critical: 0, toCreate: 2, toUpdate: 0, committed: 0, skipped: 0 },
      progress: { done: 3, total: 3, percent: 100 },
      error: null,
      validatedAt: '2026-11-13T10:00:00Z',
      createdAt: '2026-11-13T09:59:00Z',
      createdBy: 'u1',
      users: { u1: 'Meera' },
      rollback: null,
      records: [],
      issueCounts: { ERROR: 1 },
      domainDefinition: { domain: 'PRODUCTS', label: 'Products', strict: false, fields: [{ key: 'sku', label: 'SKU', required: true, description: '', aliases: [], type: 'code' }], dependsOn: [] },
    };
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url === '/imports/job-2') return { data: { data: detail } };
      return { data: { data: { items: [], meta: { hasMore: false, nextCursor: null } } } };
    });
    vi.mocked(api.post).mockResolvedValue({ data: { data: { ...detail, status: 'IMPORTING' } } });
    const user = userEvent.setup();
    wrap(
      <Routes>
        <Route path="/imports/:id" element={<ImportDetailPage />} />
      </Routes>,
      '/imports/job-2',
    );
    await user.click(await screen.findByRole('button', { name: 'Confirm import' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(api.post).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/imports/job-2/confirm', { skipInvalidRows: true }));
  });
});
