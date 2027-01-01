import type { Ionicons } from '@expo/vector-icons';
import type { DashboardSummary } from '@/hooks/use-dashboard';
import { formatDate } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import type { Status } from '@/lib/kit/status';

export type Activity = {
  key: string;
  href: string;
  title: string;
  subtitle: string;
  status: Status;
  icon: keyof typeof Ionicons.glyphMap;
  sort: string;
};

/** Latest goods receipts and issues together, newest first, each with the words of its list. Tested in activity.test.ts. */
export function recentActivity(data: DashboardSummary | undefined, limit = 6): Activity[] {
  if (!data) return [];
  const issues: Activity[] = (data.recentGoodsIssues ?? []).map((gi) => ({
    key: `gi-${gi.id}`,
    href: `/goods-issues/${gi.id}`,
    title: gi.giNumber,
    subtitle: ['Goods issue', formatDate(gi.giDate), gi.issueReason].filter(Boolean).join(' · '),
    status: documentStatus('goods-issue', gi.status),
    icon: 'exit-outline',
    sort: `${gi.giDate}|${gi.giNumber}`,
  }));
  const receipts: Activity[] = (data.recentGoodsReceipts ?? []).map((gr) => ({
    key: `gr-${gr.id}`,
    href: `/goods-receipts/${gr.id}`,
    title: gr.grNumber,
    subtitle: ['Goods receipt', formatDate(gr.grDate), gr.supplier].filter(Boolean).join(' · '),
    status: documentStatus('goods-receipt', gr.status),
    icon: 'enter-outline',
    sort: `${gr.grDate}|${gr.grNumber}`,
  }));
  return [...issues, ...receipts].sort((a, b) => b.sort.localeCompare(a.sort)).slice(0, limit);
}
