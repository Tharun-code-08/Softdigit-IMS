import { humanizeCode } from '@/lib/format';
import type { ActionContext } from '@/lib/kit/actions';
import type { Status } from '@/lib/kit/status';
import { recordRoute } from '@/lib/notification-rules';
import { shopsShown } from '@/lib/stock-reports';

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

/** Unread ones first, and of those the newest. */
export const alertRows = (alerts: readonly AlertEvent[]): AlertEvent[] =>
  [...alerts].sort((one, other) => Number(one.isRead) - Number(other.isRead) || Date.parse(other.triggeredAt) - Date.parse(one.triggeredAt));

/** The server sends no more than these. */
const MOST_SENT = 100;
/** Which alerts stand here, for somebody with several shops. `shopId`: '' for every shop. */
export function alertsShown(shops: readonly { id: string; shopName: string }[], shopId: string, sent: number): string | undefined {
  const shown = shopsShown(shops, shopId);
  return shown && sent >= MOST_SENT ? `${shown}, the newest ${MOST_SENT}` : shown;
}

/** The page of what an alert is about. Null when the phone has none, and for somebody who may not open it. */
export function alertRoute({ referenceType, referenceId }: Pick<AlertEvent, 'referenceType' | 'referenceId'>, { can, usable, sees }: Pick<ActionContext, 'can' | 'usable' | 'sees'>): string | null {
  const kind = referenceType?.toUpperCase();
  const mayOpen = kind === 'PRODUCT' ? can('product:read') && usable('products') : kind === 'PURCHASE_ORDER' && sees('purchase-orders');
  return mayOpen ? recordRoute(referenceType, referenceId) : null;
}

export const alertStatus = ({ isRead, severity }: Pick<AlertEvent, 'isRead' | 'severity'>): Status =>
  isRead ? { label: 'Read', tone: 'default' } : { label: humanizeCode(severity) || 'New', tone: severity === 'CRITICAL' ? 'danger' : 'warning' };

/** What the checks came to. They look through every shop that the person may act in, also while the page shows one. */
export const checkedText = (generated: number, hasSeveralShops: boolean): string =>
  generated > 0 ? `${generated} new alert${generated === 1 ? '' : 's'}${hasSeveralShops ? ' in all your shops' : ''}` : 'Checks complete. No new alerts.';
