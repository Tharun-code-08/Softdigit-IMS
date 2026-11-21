import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { PublishedWorkflow } from '@/api/workflow-engine';
import { WorkflowEnginePage } from './WorkflowEnginePage';

const published: PublishedWorkflow = {
  graphId: 'system-graph',
  version: 1,
  workflow: {
    key: 'invoice-dunning',
    name: 'Invoice Dunning (default)',
    entryKey: 'entry',
    nodes: {
      entry: { key: 'entry', kind: 'ENTRY', label: 'Invoice issued' },
      remind: { key: 'remind', kind: 'ACTION', label: 'T-3 friendly reminder', action: { type: 'notify.customer', channel: 'AUTO', tone: 'friendly' } },
      done: { key: 'done', kind: 'TERMINAL', terminalReason: 'paid' },
    },
    adjacency: { entry: [{ from: 'entry', to: 'remind' }], remind: [{ from: 'remind', to: 'done' }], done: [] },
  },
};

vi.mock('@/api/workflow-engine', () => ({
  getEngagement: vi.fn().mockResolvedValue({ sent: 0, read: 0, replied: 0, paid: 0, readRate: 0, replyRate: 0, conversionRate: 0 }),
  getDeliveryFunnel: vi.fn().mockResolvedValue({ byState: {}, total: 0 }),
  getChannels: vi.fn().mockResolvedValue([]),
  getAiAccuracy: vi.fn().mockResolvedValue({ evaluated: 0, correct: 0, accuracy: 0 }),
  getPublishedWorkflow: vi.fn(async () => published),
  getWorkflowCatalog: vi.fn().mockResolvedValue({ actions: [], conditions: [], triggers: [] }),
  // No plan of the company's own yet: the API answers null.
  listWorkflowVersions: vi.fn().mockResolvedValue(null),
  debugWorkflow: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
// The page header works out the active app from the user's role and permissions.
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { companyId: 'c1', role: 'OWNER', permissions: [] } }) }));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: () => null,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
  globalThis.DOMMatrixReadOnly ??= class { m22 = 1; } as unknown as typeof DOMMatrixReadOnly;
  // jsdom has no matchMedia; the page header uses it to pick a compact layout.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

describe('WorkflowEnginePage workflow tab', () => {
  it('opens on the live plan for a company that has not published its own', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <WorkflowEnginePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const tab = screen.getByRole('tab', { name: /Workflow/ });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    expect(await screen.findByText('Live: version 1 (standard plan)')).toBeInTheDocument();
    expect(await screen.findByText(/standard plan is in use/)).toBeInTheDocument();
    expect(screen.getAllByText('T-3 friendly reminder').length).toBeGreaterThan(0);
  });
});
