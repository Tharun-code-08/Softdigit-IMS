import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebhookDelivery, WebhookEndpoint, WebhookList, WebhookWithSecret } from '@/hooks/use-webhooks';
import { WebhooksPage } from './WebhooksPage';

// B6.2b: webhooks: endpoints, the secret shown once, test sends, the delivery log and retries.

const mutate = { create: vi.fn(), update: vi.fn(), rotate: vi.fn(), remove: vi.fn(), test: vi.fn(), retry: vi.fn() };
const state: { list?: WebhookList; deliveries: WebhookDelivery[] } = { deliveries: [] };

vi.mock('@/hooks/use-webhooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-webhooks')>()),
  useWebhooks: () => ({ data: state.list, isLoading: false, error: null }),
  useWebhookDeliveries: () => ({ data: state.deliveries, isLoading: false, error: null }),
  useCreateWebhook: () => ({ mutate: mutate.create, isPending: false }),
  useUpdateWebhook: () => ({ mutate: mutate.update, isPending: false }),
  useRotateWebhookSecret: () => ({ mutate: mutate.rotate, isPending: false }),
  useDeleteWebhook: () => ({ mutate: mutate.remove, isPending: false }),
  useTestWebhook: () => ({ mutate: mutate.test, isPending: false }),
  useRetryWebhookDelivery: () => ({ mutate: mutate.retry, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const endpoint = (over: Partial<WebhookEndpoint> = {}): WebhookEndpoint => ({
  id: 'w1',
  url: 'https://erp.example.com/hooks',
  description: 'ERP',
  events: ['invoice.paid'],
  isActive: true,
  disabledReason: null,
  secretHint: 'whsec_AbCdEf',
  consecutiveFailures: 0,
  lastSuccessAt: null,
  lastFailureAt: null,
  createdAt: '2026-11-25T10:00:00Z',
  createdBy: { id: 'u1', name: 'Owner' },
  ...over,
});

const page = () =>
  render(
    <MemoryRouter>
      <WebhooksPage />
    </MemoryRouter>,
  );

describe('Webhooks page', () => {
  beforeEach(() => {
    Object.values(mutate).forEach((m) => m.mockReset());
    state.list = { endpoints: [endpoint()], events: [{ type: 'invoice.paid', label: 'An invoice was fully paid' }, { type: 'stock.fell-below-minimum', label: 'A product fell below its minimum stock' }], limit: 10 };
    state.deliveries = [];
  });

  it('lists endpoints with their events by label and the secret hint only', () => {
    page();
    const card = screen.getByTestId('endpoint-w1');
    expect(within(card).getByText('https://erp.example.com/hooks')).toBeInTheDocument();
    expect(within(card).getByText('An invoice was fully paid')).toBeInTheDocument();
    expect(within(card).getByText(/secret whsec_AbCdEf…/)).toBeInTheDocument();
  });

  it('adds an endpoint and shows its secret once', () => {
    const created: WebhookWithSecret = { ...endpoint({ id: 'w2' }), secret: 'whsec_' + 'x'.repeat(43) };
    mutate.create.mockImplementation((_i: unknown, o: { onSuccess: (w: WebhookWithSecret) => void }) => o.onSuccess(created));
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Add endpoint' }));
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://erp.example.com/new' } });
    fireEvent.click(screen.getByLabelText('stock.fell-below-minimum'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add endpoint' }).at(-1)!);
    expect(mutate.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://erp.example.com/new', events: ['stock.fell-below-minimum'] }), expect.anything());
    expect(screen.getByTestId('webhook-secret')).toHaveTextContent(created.secret);
  });

  it('sends a test, switches off, and shows the delivery log with a retry for failures', () => {
    state.deliveries = [
      { id: 'd1', endpointId: 'w1', eventId: 'e1', eventType: 'invoice.paid', status: 'DEAD', attempts: 8, nextAttemptAt: null, lastStatusCode: 500, lastError: 'The endpoint answered HTTP 500', durationMs: 40, deliveredAt: null, createdAt: '2026-11-25T10:00:00Z' },
      { id: 'd2', endpointId: 'w1', eventId: 'e2', eventType: 'invoice.paid', status: 'SUCCEEDED', attempts: 1, nextAttemptAt: null, lastStatusCode: 200, lastError: null, durationMs: 30, deliveredAt: '2026-11-25T10:01:00Z', createdAt: '2026-11-25T10:01:00Z' },
    ];
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(mutate.test).toHaveBeenCalledWith('w1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Switch off' }));
    expect(mutate.update).toHaveBeenCalledWith({ id: 'w1', isActive: false }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Deliveries' }));
    const log = screen.getByTestId('deliveries-w1');
    expect(within(log).getByText('Failed')).toBeInTheDocument();
    expect(within(log).getByText('Delivered')).toBeInTheDocument();
    expect(within(log).getAllByRole('button', { name: 'Send again' })).toHaveLength(1);
    fireEvent.click(within(log).getByRole('button', { name: 'Send again' }));
    expect(mutate.retry).toHaveBeenCalledWith('d1', expect.anything());
  });

  it('shows why an endpoint was switched off', () => {
    state.list = { ...state.list!, endpoints: [endpoint({ isActive: false, disabledReason: 'Switched off after 20 deliveries in a row failed every attempt' })] };
    page();
    expect(screen.getByText(/Switched off after 20 deliveries/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeInTheDocument();
  });
});
