import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workflowAdminApi, type WorkflowRow } from '@/lib/workflow-admin-api';
import { APPROVAL_CHAIN_KEY, ApprovalChainPage } from './WorkflowPolicyPage';

const catalog = { actions: [{ type: 'approval' }], conditions: [], triggers: [] };
const saved = (version: number): WorkflowRow => ({
  id: 'w1',
  key: APPROVAL_CHAIN_KEY,
  name: 'Purchase order approval chain',
  enabled: true,
  isSystem: false,
  latestVersion: version,
  document: {
    key: APPROVAL_CHAIN_KEY,
    name: 'x',
    edges: [],
    nodes: [
      { key: 'approval-1', kind: 'ACTION', action: { type: 'approval', params: { approverRole: 'PURCHASE_MANAGER' } } },
      { key: 'approval-2', kind: 'ACTION', action: { type: 'approval', params: { approverRole: 'ADMIN' } } },
      { key: 'approval-3', kind: 'ACTION', action: { type: 'approval', params: { approverRole: 'OWNER' } } },
    ],
  },
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/tenants/c1/approval-chain']}>
        <Routes>
          <Route path="/tenants/:companyId/approval-chain" element={<ApprovalChainPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Approval chain', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('creates the chain the first time', async () => {
    vi.spyOn(workflowAdminApi, 'catalog').mockResolvedValue(catalog);
    vi.spyOn(workflowAdminApi, 'list').mockResolvedValue([]);
    const create = vi.spyOn(workflowAdminApi, 'create').mockResolvedValue(saved(1));
    const update = vi.spyOn(workflowAdminApi, 'update');
    renderPage();
    const button = await screen.findByRole('button', { name: 'Save approval chain' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(update).not.toHaveBeenCalled();
  });

  it('publishes a new version of the same chain on a later save, starting from the saved levels', async () => {
    vi.spyOn(workflowAdminApi, 'catalog').mockResolvedValue(catalog);
    vi.spyOn(workflowAdminApi, 'list').mockResolvedValue([saved(1)]);
    const create = vi.spyOn(workflowAdminApi, 'create');
    const update = vi.spyOn(workflowAdminApi, 'update').mockResolvedValue(saved(2));
    renderPage();
    expect(await screen.findByText(/In use: version 1, 3 levels/)).toBeTruthy();
    expect((screen.getByLabelText('Approval levels') as HTMLSelectElement).value).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'Save new version' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('c1', 'w1', expect.objectContaining({ key: APPROVAL_CHAIN_KEY })));
    expect(create).not.toHaveBeenCalled();
    expect(await screen.findByText(`Saved: version 2 of ${APPROVAL_CHAIN_KEY}`)).toBeTruthy();
  });
});
