import { describe, expect, it } from 'vitest';
import type { DashboardSummary } from '@/hooks/use-dashboard';
import { recentActivity } from './activity';

const summary = {
  recentGoodsIssues: [{ id: 'i1', giNumber: 'GI-7', giDate: '2026-12-30', status: 'POSTED', issueReason: 'Used in the kitchen' }],
  recentGoodsReceipts: [
    { id: 'r1', grNumber: 'GR-3', grDate: '2026-12-31', supplier: 'Sri Traders', status: 'DRAFT' },
    { id: 'r0', grNumber: 'GR-2', grDate: '2026-12-29', status: 'SOMETHING_LATER' },
  ],
} as unknown as DashboardSummary;

describe('recent activity', () => {
  it('has receipts and issues together, the newest first', () => {
    expect(recentActivity(summary).map(({ href, title, subtitle }) => [href, title, subtitle])).toEqual([
      ['/goods-receipts/r1', 'GR-3', 'Goods receipt · 31 Dec 2026 · Sri Traders'],
      ['/goods-issues/i1', 'GI-7', 'Goods issue · 30 Dec 2026 · Used in the kitchen'],
      ['/goods-receipts/r0', 'GR-2', 'Goods receipt · 29 Dec 2026'],
    ]);
    expect(recentActivity(summary, 1)).toHaveLength(1);
    expect(recentActivity(undefined)).toEqual([]);
  });

  it('says how each stands in the words of the lists, and not in the codes of the server', () => {
    expect(recentActivity(summary).map(({ status }) => status)).toEqual([{ label: 'Draft', tone: 'warning' }, { label: 'Posted', tone: 'success' }, { label: 'Something later', tone: 'default' }]);
  });
});
