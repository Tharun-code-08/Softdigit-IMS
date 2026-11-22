import type { DashboardPeriod } from '@/hooks/use-dashboard';
import { localDateString } from '@/lib/local-date';

export const DASHBOARD_PERIODS = ['today', 'yesterday', '7d', '30d', 'month'] as const;
export type DashboardPeriodKey = (typeof DASHBOARD_PERIODS)[number];

export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriodKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  month: 'This month',
};

/** The period as the user's own calendar dates (sent as YYYY-MM-DD; never UTC-shifted). */
export function dashboardPeriodRange(key: DashboardPeriodKey, now: Date = new Date()): DashboardPeriod {
  const day = (offset: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return localDateString(d);
  };
  switch (key) {
    case 'yesterday':
      return { dateFrom: day(-1), dateTo: day(-1) };
    case '7d':
      return { dateFrom: day(-6), dateTo: day(0) };
    case '30d':
      return { dateFrom: day(-29), dateTo: day(0) };
    case 'month':
      return { dateFrom: localDateString(new Date(now.getFullYear(), now.getMonth(), 1)), dateTo: day(0) };
    default:
      return { dateFrom: day(0), dateTo: day(0) };
  }
}

/** "Today's sales" for today, otherwise "Sales · Last 7 days" and so on. */
export function periodKpiLabel(key: DashboardPeriodKey, noun: 'sales' | 'purchases'): string {
  if (key === 'today') return `Today's ${noun}`;
  if (key === 'yesterday') return `Yesterday's ${noun}`;
  return `${noun === 'sales' ? 'Sales' : 'Purchases'} · ${DASHBOARD_PERIOD_LABELS[key]}`;
}
