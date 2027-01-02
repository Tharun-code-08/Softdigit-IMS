import { AlertType, NotificationModule, type NotificationPreference } from '@prisma/client';

/**
 * What a push shows on the phone's lock screen (mobile roadmap A12, approved choice 2): a fixed
 * phrase for the kind of notification only. Never the notification's own title or message, which
 * carry document numbers, amounts and names; the app shows those after it is opened.
 */
export type PushText = { title: string; body: string };

const OPEN = 'Open SoftdigitIMS to see it.';

const BY_TYPE: Partial<Record<AlertType, string>> = {
  GOODS_RECEIPT_CREATED: 'Goods received',
  GOODS_RECEIPT_APPROVED: 'A goods receipt was approved',
  GOODS_RECEIPT_REJECTED: 'A goods receipt was rejected',
  PURCHASE_ORDER_CREATED: 'New purchase order',
  PURCHASE_ORDER_APPROVED: 'A purchase order was approved',
  PURCHASE_ORDER_REJECTED: 'A purchase order was rejected',
  RFQ_CREATED: 'New request for quotation',
  RFQ_RESPONSE_RECEIVED: 'A supplier sent a quote',
  RFQ_APPROVED: 'A request for quotation was approved',
  RFQ_REJECTED: 'A request for quotation was rejected',
  RFQ_DEADLINE: 'A quotation deadline is near',
  SALES_QUOTATION_CREATED: 'New sales quotation',
  SALES_QUOTATION_APPROVED: 'A sales quotation was approved',
  SALES_QUOTATION_REJECTED: 'A sales quotation was rejected',
  WAREHOUSE_TRANSFER_COMPLETED: 'A stock transfer is complete',
  LOW_STOCK: 'Stock is running low',
  CRITICAL_STOCK: 'Stock is critically low',
  NEGATIVE_STOCK_PREVENTION: 'A stock movement was stopped',
  INVENTORY_ADJUSTMENT_COMPLETED: 'A stock adjustment is complete',
  WAREHOUSE_CAPACITY_ALERT: 'A warehouse is nearly full',
  STOCK_EXPIRING: 'Stock is expiring soon',
  STOCK_EXPIRED: 'Stock has expired',
  NEW_DEVICE_LOGIN: 'New sign-in to your account',
  PASSWORD_CHANGED: 'Your password was changed',
  SESSION_REVOKED: 'A sign-in was ended',
  BIOMETRIC_LOGIN_ENABLED: 'Fingerprint sign-in was turned on',
  LOGIN_ATTEMPT_LOCKOUT: 'Failed sign-in attempts',
  SYSTEM_MAINTENANCE: 'Planned maintenance',
  TENANT_USAGE_ALERT: 'Your workspace is near a plan limit',
  VERSION_UPDATE: 'An app update is available',
  COMPANY_ANNOUNCEMENT: 'New announcement',
  FEATURE_RELEASE: 'Something new in SoftdigitIMS',
  CONTRACT_EXPIRY: 'A contract is ending soon',
  PO_OVERDUE: 'A purchase order is overdue',
  INVOICE_OVERDUE: 'An invoice is overdue',
  PERIOD_LOCK_REMINDER: 'An accounting period is ready to close',
  SUPPORT_REPLY: 'SoftDigit support replied',
  HR_BANK_CHANGED: 'Bank details of staff were changed',
  HR_PAY_CHANGED: 'Pay of staff was changed',
  HR_STAFF_CHANGED: 'Somebody joins, leaves or comes back',
  HR_WAITING: 'Something waits for you in HR',
  LEAD_ASSIGNED: 'You have a new lead',
  LEAD_FOLLOW_UP_DUE: 'A follow-up is due',
  LEAD_CHAT_WAITING: 'Somebody is waiting for an answer',
  LEAD_AUTOMATION: 'A lead needs a look',
  CRM_MENTION: 'A colleague named you in a comment',
  CRM_TASK: 'You have a task to do',
  CRM_MEETING: 'News of a meeting',
  CRM_TICKET: 'A service ticket needs you',
  ASSISTANT_PAPER_READ: 'Ask AI is done with your paper',
  ASSISTANT_DRAFT_WAITING: 'A draft is waiting for your yes',
};

/**
 * Notices of the CRM. In the phone app they are for a build that has the CRM pages, and for people who may open the CRM of
 * that company. Their own words name customers, and a push has only the phrases here.
 */
const CRM_NOTICES: readonly AlertType[] = [
  AlertType.LEAD_ASSIGNED,
  AlertType.LEAD_FOLLOW_UP_DUE,
  AlertType.LEAD_CHAT_WAITING,
  AlertType.LEAD_AUTOMATION,
  AlertType.CRM_MENTION,
  AlertType.CRM_TASK,
  AlertType.CRM_MEETING,
  AlertType.CRM_TICKET,
];
export const isCrmNotice = (type: AlertType): boolean => CRM_NOTICES.includes(type);

/**
 * Notices about HR. In the phone app they are for a build that has the HR pages, and for people who may open HR. Their own
 * words name people, and a push has only the phrases here.
 */
const HR_NOTICES: readonly AlertType[] = [AlertType.HR_BANK_CHANGED, AlertType.HR_PAY_CHANGED, AlertType.HR_STAFF_CHANGED, AlertType.HR_WAITING];
export const isHrNotice = (type: AlertType): boolean => HR_NOTICES.includes(type);

/** A product at its minimum or used up: one switch in the settings decides about both. */
export const isLowStockNotice = (type: AlertType): boolean => type === AlertType.LOW_STOCK || type === AlertType.CRITICAL_STOCK;

/**
 * Low stock does not ring at night, also when a product is used up: nobody orders it before the morning. Of HR only a bank account
 * does: a wrong one costs money, and the email about it goes at once too. The notice itself stands in the app at once.
 */
export const waitsForMorning = (type: AlertType): boolean => isLowStockNotice(type) || (isHrNotice(type) && type !== AlertType.HR_BANK_CHANGED);

/** A change of pay that waits for the Owner's yes. Nothing takes its notice away when they have decided. */
export const asksAboutPay = ({ module, type }: { module: NotificationModule; type: AlertType }): boolean => module === NotificationModule.APPROVAL && type === AlertType.HR_PAY_CHANGED;

/** What the phone app does not list, count or mark read. `showsHr`, `showsCrm`: this build has those pages, and the person may open them. */
export const hiddenInPhoneApp = ({ showsHr, showsCrm }: { showsHr: boolean; showsCrm: boolean }): AlertType[] => [...(showsCrm ? [] : CRM_NOTICES), ...(showsHr ? [] : HR_NOTICES)];

/**
 * Approval notifications reuse the purchase-order types: created = waiting on you, approved and
 * rejected = the answer to your request. For HR the types of a change are reused: nothing has changed before the yes.
 */
const APPROVAL: Partial<Record<AlertType, string>> = {
  PURCHASE_ORDER_CREATED: 'An approval is waiting for you',
  PURCHASE_ORDER_APPROVED: 'Your request was approved',
  PURCHASE_ORDER_REJECTED: 'Your request was rejected',
  HR_PAY_CHANGED: 'A change of pay waits for your yes',
  HR_BANK_CHANGED: 'A bank account waits for your yes',
};

export function pushTextFor(n: { module: NotificationModule; type: AlertType }): PushText {
  const title = (n.module === NotificationModule.APPROVAL ? APPROVAL[n.type] : undefined) ?? BY_TYPE[n.type] ?? 'New notification';
  return { title, body: OPEN };
}

type PreferenceKey = keyof Pick<
  NotificationPreference,
  'grCreated' | 'grApproved' | 'grRejected' | 'poApprovalRequired' | 'poApproved' | 'poRejected' | 'lowStockAlert' | 'transferCompleted' | 'inventoryAdjustment' | 'loginAlert' | 'deviceAlert' | 'assistantNotices'
>;

const PREFERENCE: Partial<Record<AlertType, PreferenceKey>> = {
  GOODS_RECEIPT_CREATED: 'grCreated',
  GOODS_RECEIPT_APPROVED: 'grApproved',
  GOODS_RECEIPT_REJECTED: 'grRejected',
  PURCHASE_ORDER_CREATED: 'poApprovalRequired',
  PURCHASE_ORDER_APPROVED: 'poApproved',
  PURCHASE_ORDER_REJECTED: 'poRejected',
  LOW_STOCK: 'lowStockAlert',
  CRITICAL_STOCK: 'lowStockAlert',
  WAREHOUSE_TRANSFER_COMPLETED: 'transferCompleted',
  INVENTORY_ADJUSTMENT_COMPLETED: 'inventoryAdjustment',
  NEW_DEVICE_LOGIN: 'deviceAlert',
  LOGIN_ATTEMPT_LOCKOUT: 'loginAlert',
  ASSISTANT_PAPER_READ: 'assistantNotices',
  ASSISTANT_DRAFT_WAITING: 'assistantNotices',
};

/**
 * Whether this notification is pushed to the phone app. The person's settings decide: "Push" off stops all of them.
 * Approvals are always pushed (someone is waiting on the answer); other kinds follow their switch; kinds with no switch,
 * such as those of HR and of the CRM, are pushed. No saved settings means the defaults (everything on). Which phones and
 * people a notice of HR or of the CRM is for is asked in push.service.
 */
export function pushAllowed(
  prefs: Pick<NotificationPreference, 'pushEnabled' | PreferenceKey> | null,
  n: { module: NotificationModule; type: AlertType },
): boolean {
  if (!prefs) return true;
  if (!prefs.pushEnabled) return false;
  if (n.module === NotificationModule.APPROVAL) return true;
  const key = PREFERENCE[n.type];
  return key ? prefs[key] !== false : true;
}
