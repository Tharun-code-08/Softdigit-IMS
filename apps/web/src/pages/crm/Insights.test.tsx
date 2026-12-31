import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { InsightsData } from '@/features/crm/insights/Insights';
import { SALES_RIGHTS, answerGet, setup, show, signIn } from '@/features/crm/test-kit';
import { CrmReportsPage } from './CrmReportsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const data: InsightsData = {
  sales: { enough: true, month: '2027-01', value: 50012.34, missed: 12, simpleMissed: 8, past: [{ month: '2026-12', said: 40000, was: 45000 }] },
  stages: [{ name: 'Sales', stages: [{ key: 'new', name: 'New', chance: 10, closed: 5, won: null }] }],
  risk: { total: 1, customers: [{ id: 'k1', name: 'Asha', phone: null, usualGap: 20, away: 90, lastYear: 4000 }], check: { enough: true, marked: 30, stayedAway: 80, others: 50, othersStayedAway: 10 } },
  worth: { enough: false, people: 3 }, patterns: [],
};
const base = setup();
const on = setup({ features: { ...base.document.features, insights: true } });
beforeEach(() => vi.clearAllMocks());

describe('estimates', () => {
  it('stand beside how good they were, and say when a simple guess did better', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    answerGet(api.get, { '/crm/setup': on, '/crm/reports': [], '/crm/insights': data });
    show('/crm/reports', { '/crm/reports': <CrmReportsPage /> });
    fireEvent.click(await screen.findByRole('button', { name: 'Estimates' }));
    expect(await screen.findByText(/that simple guess did better/)).toBeInTheDocument();
    expect(screen.getByText(/of 30 customers this would have marked, 80% did not buy since/)).toBeInTheDocument();
    // Not exact to the rupee: it is an estimate.
    expect(screen.getByText(/About .*50,000$/)).toBeInTheDocument();
    expect(screen.getByText('Too few yet')).toBeInTheDocument();
    expect(screen.getByText(/There are 3\./)).toBeInTheDocument();
  });

  it('are not offered to salespeople', async () => {
    signIn();
    answerGet(api.get, { '/crm/setup': on, '/crm/reports': [] });
    show('/crm/reports?view=estimates', { '/crm/reports': <CrmReportsPage /> });
    expect(await screen.findByText('No report is shared with you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Estimates' })).toBeNull();
  });
});
