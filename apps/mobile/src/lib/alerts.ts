import { humanizeCode } from '@/lib/format';
import type { Status } from '@/lib/kit/status';

/** The alerts that the server's checks have raised, such as for low stock. Pure, tested in alerts.test.ts. */
export type AlertEvent = {
  id: string;
  alertType: string;
  severity: string;
  title: string;
  message: string;
  isRead: boolean;
  triggeredAt: string;
  /** Null: it is about the whole company. */
  shopId?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
};

/** Unread ones first, and of those the newest. `shopId`: '' for every shop that the person may see. */
export function alertRows(alerts: readonly AlertEvent[], shopId: string): AlertEvent[] {
  return alerts
    .filter((alert) => !shopId || !alert.shopId || alert.shopId === shopId)
    .sort((one, other) => Number(one.isRead) - Number(other.isRead) || Date.parse(other.triggeredAt) - Date.parse(one.triggeredAt));
}

export const alertStatus = ({ isRead, severity }: Pick<AlertEvent, 'isRead' | 'severity'>): Status =>
  isRead ? { label: 'Read', tone: 'default' } : { label: humanizeCode(severity) || 'New', tone: severity === 'CRITICAL' ? 'danger' : 'warning' };

/** What the checks came to. */
export const checkedText = (generated: number): string => (generated > 0 ? `${generated} new alert${generated === 1 ? '' : 's'}` : 'Checks complete. No new alerts.');
