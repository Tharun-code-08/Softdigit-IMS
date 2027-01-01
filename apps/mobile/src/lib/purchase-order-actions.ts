import { appliesTo } from '@/lib/kit/actions';
import { PURCHASE_ORDER_ACTIONS, type PurchaseOrderAction } from '@/lib/kit/actions/purchase-order';

/**
 * Which steps on a purchase order to offer, for a page that still draws its buttons by hand, and what emailing it came to. The
 * rules stand in lib/kit/actions/purchase-order. Tested in purchase-order-actions.test.ts.
 */
export function purchaseOrderActions(status: string, may: { create: boolean; approve: boolean }) {
  const can = (id: PurchaseOrderAction) => appliesTo(PURCHASE_ORDER_ACTIONS, id, { id: '', poNumber: '', status, lifecycleStatus: status });
  return {
    confirm: can('confirm') && may.create && may.approve,
    cancel: can('cancel') && may.create,
    email: can('email') && (may.create || may.approve),
  };
}

/** The server may hold the email to send it a little later: say so instead of "emailed". */
export function emailedWords(reply: { sent?: boolean; queued?: boolean; to?: string } | null | undefined): string {
  const to = reply?.to ? ` to ${reply.to}` : '';
  if (reply?.queued && !reply.sent) return `Email queued${to}. It goes in a little while.`;
  return `Purchase order emailed${to}`;
}
