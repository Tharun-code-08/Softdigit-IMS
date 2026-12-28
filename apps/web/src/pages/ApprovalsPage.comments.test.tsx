import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { ApprovalsPage } from './ApprovalsPage';

const state = vi.hoisted(() => ({ approval: {} as Record<string, unknown> }));

vi.mock('@/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: { success: true, data: url === '/approvals/a1' ? state.approval : [] } }),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/approvals/ApprovalActivity', () => ({ ApprovalActivity: () => <div data-testid="approval-activity" /> }));
vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId, hideApproval }: { kind: string; recordId: string; hideApproval?: boolean }) => (
    <div data-testid="comments-panel">{kind}:{recordId}:{String(!!hideApproval)}</div>
  ),
}));

const approval = (approvalType: string) => ({
  id: 'a1', approvalType, referenceId: 'ref1', documentNumber: 'DOC-1', status: 'PENDING', requestedBy: 'u2', assignedTo: 'u1',
  createdAt: '2027-01-12T00:00:00.000Z', comments: [], steps: [], history: [],
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/approvals/a1']}>
        <Routes>
          <Route path="/approvals/:id" element={<ApprovalsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], companyId: 'c1', shopId: null } as never });
});

describe('ApprovalsPage', () => {
  it("shows a material request's comments beside the approval's own, without repeating those", async () => {
    state.approval = approval('MATERIAL_REQUEST');
    open();
    expect(await screen.findByTestId('comments-panel')).toHaveTextContent('material-requests:ref1:true');
    expect(screen.getByTestId('approval-activity')).toBeInTheDocument();
  });

  it('adds nothing to other approvals', async () => {
    state.approval = approval('PURCHASE_ORDER');
    open();
    expect(await screen.findByTestId('approval-activity')).toBeInTheDocument();
    expect(screen.queryByTestId('comments-panel')).not.toBeInTheDocument();
  });
});
