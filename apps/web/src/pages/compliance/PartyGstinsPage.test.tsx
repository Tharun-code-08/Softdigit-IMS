import type { ReactElement } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GspUsage, PartyGstinCheckResult, PartyGstinFilter, PartyGstinReport, PartyGstinRow } from '@/hooks/compliance/use-gst-portal';
import { GspUsagePage } from './GspUsagePage';
import { checkSummary, PartyGstinsPage } from './PartyGstinsPage';

// B5.3: party GSTIN status, checked on demand, and GST portal usage.

const checkMutate = vi.fn();
const asked: PartyGstinFilter[] = [];
const state: { report?: PartyGstinReport; usage?: GspUsage; canTax: boolean } = { canTax: true };

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

vi.mock('@/hooks/compliance/use-gst-portal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-gst-portal')>()),
  usePartyGstins: (filter: PartyGstinFilter) => {
    asked.push(filter);
    return { data: state.report, isLoading: false, error: null };
  },
  useCheckPartyGstins: () => ({ mutate: checkMutate, isPending: false }),
  useGspUsage: () => ({ data: state.usage, isLoading: false, error: null }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => state.canTax }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const row = (over: Partial<PartyGstinRow>): PartyGstinRow => ({
  partyType: 'CUSTOMER',
  partyId: 'c1',
  partyName: 'Closed Traders',
  partyCode: 'C-001',
  gstin: '27AAPFU0939F9ZA',
  state: 'CANCELLED',
  stale: false,
  legalName: 'Closed Traders & Co',
  tradeName: null,
  cancelledOn: '2026-10-01',
  checkedAt: '2026-11-24T10:00:00Z',
  error: null,
  ...over,
});

const report = (over: Partial<PartyGstinReport> = {}): PartyGstinReport => ({
  summary: { parties: 5, gstins: 4, due: 2, stale: 1, ACTIVE: 1, CANCELLED: 1, SUSPENDED: 1, INACTIVE: 0, REFUSED: 1, UNCHECKED: 1, INVALID: 0 },
  canCheck: true,
  rows: [
    row({}),
    row({ partyType: 'SUPPLIER', partyId: 's1', partyName: 'Paused Mills', partyCode: 'S-001', state: 'SUSPENDED', cancelledOn: null, stale: true }),
    row({ partyId: 'c2', partyName: 'Ghost Traders', partyCode: 'C-002', state: 'REFUSED', cancelledOn: null, legalName: null, error: 'The GSTIN is not registered on the GST portal (3001)' }),
  ],
  ...over,
});

const page = (ui: ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('Party GSTINs', () => {
  beforeEach(() => {
    checkMutate.mockReset();
    asked.length = 0;
    state.report = report();
    state.canTax = true;
  });

  it('shows the parties needing attention first, with their status and a link to the party', () => {
    page(<PartyGstinsPage />);
    expect(asked[0]).toBe('problems');
    const table = screen.getByTestId('party-gstins');
    expect(within(table).getByText('Cancelled')).toBeInTheDocument();
    expect(within(table).getByText('since 1 Oct 2026')).toBeInTheDocument();
    expect(within(table).getByText('Suspended')).toBeInTheDocument();
    expect(within(table).getByText('over a week ago')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Paused Mills' })).toHaveAttribute('href', '/suppliers?record=s1');
    expect(within(table).getByRole('link', { name: 'Closed Traders' })).toHaveAttribute('href', '/customers?record=c1');
    expect(within(table).getByText('Not found on the portal')).toBeInTheDocument();
    expect(within(table).getByText('The GSTIN is not registered on the GST portal (3001)')).toBeInTheDocument();
    expect(within(screen.getByTestId('party-gstin-summary')).getByText('Checked over a week ago')).toBeInTheDocument();
  });

  it('switches the filter', () => {
    page(<PartyGstinsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(asked.at(-1)).toBe('all');
    fireEvent.click(screen.getByRole('button', { name: 'Due a check' }));
    expect(asked.at(-1)).toBe('unchecked');
  });

  it('checks the due GSTINs and shows what happened', () => {
    const result: PartyGstinCheckResult = { due: 3, checked: 1, refused: 1, failed: 1, remaining: 1, stopped: null, failures: [{ gstin: '27AAPFU0939F1ZB', message: 'no such GSTIN' }] };
    checkMutate.mockImplementation((_: unknown, opts: { onSuccess: (r: PartyGstinCheckResult) => void }) => opts.onSuccess(result));
    page(<PartyGstinsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Check now (2 due)' }));
    expect(checkMutate).toHaveBeenCalled();
    const box = screen.getByTestId('check-result');
    expect(box).toHaveTextContent('1 checked, 1 not found on the portal, 1 could not be checked, 1 still due.');
    expect(box).toHaveTextContent('no such GSTIN');
  });

  it('asks for portal credentials first, and hides the check without compliance:write', () => {
    state.report = report({ canCheck: false });
    const { unmount } = page(<PartyGstinsPage />);
    expect(screen.getByTestId('no-credentials')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check now/ })).toBeDisabled();
    unmount();
    state.canTax = false;
    page(<PartyGstinsPage />);
    expect(screen.queryByRole('button', { name: /Check now/ })).not.toBeInTheDocument();
  });

  it('says what an empty filter means', () => {
    state.report = report({ rows: [] });
    page(<PartyGstinsPage />);
    expect(screen.getByText('No cancelled, suspended, unknown or mistyped GSTINs among the ones checked.')).toBeInTheDocument();
  });

  it('sums up a check in a sentence', () => {
    expect(checkSummary({ due: 0, checked: 0, refused: 0, failed: 0, remaining: 0, stopped: null, failures: [] })).toBe('Every party GSTIN was checked within the last week.');
    expect(checkSummary({ due: 3, checked: 3, refused: 0, failed: 0, remaining: 0, stopped: null, failures: [] })).toBe('3 checked.');
  });
});

describe('a row of the party GSTINs', () => {
  it('opens its party', () => {
    state.report = report();
    state.canTax = true;
    page(
      <>
        <PartyGstinsPage />
        <Where />
      </>,
    );
    fireEvent.click(screen.getByText('over a week ago'));
    expect(screen.getByTestId('where').textContent).toBe('/suppliers?record=s1');
  });
});

describe('GST portal usage', () => {
  it('shows totals, operations with labels, days and the latest failures', () => {
    state.usage = {
      days: 30,
      since: '2026-10-26T00:00:00Z',
      timeZone: 'Asia/Kolkata',
      totals: { calls: 12, failed: 2, successRate: 83.3, avgMs: 120 },
      operations: [
        { operation: 'LOOKUP_GSTIN', calls: 9, failed: 1, successRate: 88.9, avgMs: 100 },
        { operation: 'GENERATE_IRN', calls: 3, failed: 1, successRate: 66.7, avgMs: 180 },
      ],
      byDay: [
        { day: '2026-11-24', calls: 5, failed: 0 },
        { day: '2026-11-25', calls: 7, failed: 2 },
      ],
      byRegistration: [{ registrationId: 'r1', gstin: '29AAACW1234K1Z5', calls: 12 }],
      recentFailures: [{ id: 'f1', operation: 'GENERATE_IRN', provider: 'MOCK', gstin: '29AAACW1234K1Z5', errorCode: '2150', errorMessage: 'Duplicate IRN', durationMs: 40, at: '2026-11-25T09:00:00Z' }],
    };
    page(<GspUsagePage />);
    expect(within(screen.getByTestId('gsp-usage-totals')).getByText('83.3%')).toBeInTheDocument();
    const ops = screen.getByTestId('gsp-usage-operations');
    expect(within(ops).getByText('GSTIN lookup')).toBeInTheDocument();
    expect(within(ops).getByText('E-invoice (IRN)')).toBeInTheDocument();
    expect(within(screen.getByTestId('gsp-usage-days')).getByText('(2 failed)')).toBeInTheDocument();
    expect(within(screen.getByTestId('gsp-usage-failures')).getByText('Duplicate IRN')).toBeInTheDocument();
  });

  it('says when there were no calls', () => {
    state.usage = { days: 7, since: '2026-11-18T00:00:00Z', timeZone: 'Asia/Kolkata', totals: { calls: 0, failed: 0, successRate: null, avgMs: null }, operations: [], byDay: [], byRegistration: [], recentFailures: [] };
    page(<GspUsagePage />);
    expect(screen.getByText('No calls to the GST portal in the last 7 days.')).toBeInTheDocument();
  });
});
