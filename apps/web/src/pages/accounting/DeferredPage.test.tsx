import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as renderUi, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { DeferredSchedule } from '@/hooks/accounting/use-deferred';
import { DeferredPage } from './DeferredPage';

const page = () => (
  <MemoryRouter>
    <DeferredPage />
  </MemoryRouter>
);
const render = () => renderUi(page());

const mutate = vi.fn();
const asked: (string | undefined)[] = [];
let rows: DeferredSchedule[] = [];
const perms = { post: true };

const kinds: (string | undefined)[] = [];
vi.mock('@/hooks/accounting/use-deferred', () => ({
  useDeferredSchedules: (filter: { status?: string; kind?: string }) => {
    asked.push(filter.status);
    kinds.push(filter.kind);
    return { data: rows, isLoading: false };
  },
  useProcessDeferred: () => ({ mutate, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.post }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const schedule = (over: Partial<DeferredSchedule>): DeferredSchedule => ({
  id: 's-1',
  kind: 'REVENUE',
  documentType: 'INVOICE',
  documentId: 'i-1',
  documentNumber: 'INV-00042',
  description: 'Annual maintenance',
  amount: '36500',
  recognizedAmount: '3100',
  remainingAmount: '33400',
  startDate: '2026-11-01T00:00:00.000Z',
  endDate: '2027-10-31T00:00:00.000Z',
  status: 'ACTIVE',
  recognizeAccount: { code: '4101', name: 'Sales' },
  deferredAccount: { code: '2142', name: 'Deferred Revenue' },
  next: { periodEnd: '2026-12-31T00:00:00.000Z', amount: '3100', note: null },
  ...over,
});

describe('DeferredPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asked.length = 0;
    perms.post = true;
    rows = [schedule({}), schedule({ id: 's-2', documentNumber: 'INV-00043', description: 'Hosting', amount: '1200', recognizedAmount: '0', remainingAmount: '1200', next: { periodEnd: '2026-11-30T00:00:00.000Z', amount: '100', note: 'The period of 2026-11-30 is locked' } })];
  });

  it('lists the running schedules with what is recognized and what is next, and totals them', () => {
    render();
    expect(asked.at(-1)).toBe('ACTIVE');
    const table = screen.getByTestId('deferred-schedules');
    expect(table).toHaveTextContent('INV-00042RevenueAnnual maintenance');
    expect(table).toHaveTextContent('3,100.00 on 31 Dec 2026');
    // A month that could not post says why.
    expect(table).toHaveTextContent('The period of 2026-11-30 is locked');
    expect(table).toHaveTextContent('2 schedules37,700.003,100.0034,600.00');
    changeField(screen.getByLabelText('Show schedules'), { target: { value: '' } });
    expect(asked.at(-1)).toBeUndefined();
    // Deferred expense (supplier bills) shows on the same page; the kind narrows it.
    changeField(screen.getByLabelText('Show kind'), { target: { value: 'EXPENSE' } });
    expect(kinds.at(-1)).toBe('EXPENSE');
  });

  it('recognizes what is due on demand, with the permission', () => {
    const { rerender } = render();
    fireEvent.click(screen.getByRole('button', { name: 'Recognize what is due' }));
    expect(mutate).toHaveBeenCalledWith({}, expect.anything());
    perms.post = false;
    rerender(page());
    expect(screen.queryByRole('button', { name: 'Recognize what is due' })).not.toBeInTheDocument();
  });
});
