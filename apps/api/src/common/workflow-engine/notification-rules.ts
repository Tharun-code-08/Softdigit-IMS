import { AlertType, NotificationModule, NotificationPriority, RoleName } from '@prisma/client';

/**
 * Default, code-owned notification rules keyed by `eventType`. These are the
 * fallback the Workflow (Notification) Engine uses when no per-company
 * `NotificationRule` / `NotificationTemplate` row overrides them, so the engine
 * always has a deterministic default (see plan §"Data Model", rule 6/7).
 *
 * Phase 1 delivers the IN_APP channel only: every rule here resolves recipients
 * and renders an in-app notification. WhatsApp/Email channels and customer-facing
 * dunning are layered on in Phase 2 without touching this contract.
 */

/** How a rule resolves its recipients from an event. */
export type RecipientSpec =
  /** Fan out to every user holding any of these roles in the company. */
  | { readonly kind: 'roles'; readonly roles: readonly RoleName[] }
  /** Target the single user id carried on the event payload at `field`. */
  | { readonly kind: 'payloadUser'; readonly field: string };

export interface RenderedNotification {
  readonly alertType: AlertType;
  readonly priority: NotificationPriority;
  readonly title: string;
  readonly message: string;
  readonly referenceType?: string;
  readonly referenceId?: string;
  readonly deepLink?: string;
}

export interface NotificationRuleDef {
  readonly module: NotificationModule;
  readonly recipient: RecipientSpec;
  /** Derive the alert type, priority and rendered copy from the event payload. */
  readonly build: (payload: Record<string, unknown>) => RenderedNotification;
}

/** Best-effort string read from an untyped event payload. */
const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' && value.length > 0 ? value : fallback;
/** A code as plain words for a person: GOODS_RECEIPT → goods receipt. */
const words = (value: unknown, fallback = ''): string => str(value, fallback).replace(/_/g, ' ').toLowerCase();

/** The kind of approval in plain words: which part of the program it belongs to is not said. */
const kindOf = (value: unknown): string => words(value, 'request').replace(/^crm /, '');

const uuid = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** A notice about a lot opens its product. One queued without the product refers to nothing. */
const lotProduct = (p: Record<string, unknown>): Pick<RenderedNotification, 'referenceType' | 'referenceId'> => {
  const productId = uuid(p.productId);
  return productId ? { referenceType: 'product', referenceId: productId } : {};
};

export const NOTIFICATION_RULES: Readonly<Record<string, NotificationRuleDef>> = {
  'crm.leads-assigned': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => {
      const many = typeof p.count === 'number' && p.count > 1;
      return {
        alertType: AlertType.LEAD_ASSIGNED,
        priority: NotificationPriority.NORMAL,
        title: many ? `${p.count} new leads for you` : 'New lead for you',
        message: many ? 'They are in your list.' : `${str(p.leadName, 'A lead')} is yours now.`,
        referenceType: 'crm_lead',
        referenceId: uuid(p.leadId),
        deepLink: uuid(p.leadId) ? `/crm/leads/${uuid(p.leadId)}` : '/crm/leads?view=mine',
      };
    },
  },
  'crm.follow-up-due': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.LEAD_FOLLOW_UP_DUE,
      priority: NotificationPriority.HIGH,
      title: `Follow up: ${str(p.leadName, 'a lead')}`,
      message: str(p.note, 'You planned this for now.'),
      referenceType: 'crm_lead',
      referenceId: uuid(p.leadId),
      deepLink: `/crm/leads/${uuid(p.leadId)}`,
    }),
  },
  'crm.task-due': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.CRM_TASK,
      priority: NotificationPriority.HIGH,
      title: `To do: ${str(p.title, 'a task')}`,
      message: str(p.note, 'It is due now.'),
      referenceType: 'crm_task',
      referenceId: uuid(p.taskId),
      deepLink: '/crm/my-day?view=tasks',
    }),
  },
  'crm.task-given': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.CRM_TASK,
      priority: NotificationPriority.NORMAL,
      title: `${str(p.by, 'A colleague')} gave you a task`,
      message: str(p.title, 'A new task.'),
      referenceType: 'crm_task',
      referenceId: uuid(p.taskId),
      deepLink: '/crm/my-day?view=tasks',
    }),
  },
  'crm.meeting-soon': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.CRM_MEETING,
      priority: NotificationPriority.HIGH,
      title: `Meeting soon: ${str(p.title, 'a meeting')}`,
      message: [str(p.when), str(p.place)].filter(Boolean).join(', ') || 'It starts in half an hour.',
      referenceType: 'crm_meeting',
      referenceId: uuid(p.meetingId),
      deepLink: '/crm/my-day',
    }),
  },
  'crm.meeting-news': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => {
      const by = str(p.by, 'A colleague');
      const said: Record<string, string> = { INVITED: `${by} planned a meeting with you`, MOVED: `${by} changed a meeting`, CANCELLED: `${by} cancelled a meeting`, BOOKED: 'A customer booked a meeting with you' };
      return {
        alertType: AlertType.CRM_MEETING,
        priority: NotificationPriority.NORMAL,
        title: said[str(p.what)] ?? 'News of a meeting',
        message: `${str(p.title, 'A meeting')}, ${str(p.when)}`,
        referenceType: 'crm_meeting',
        referenceId: uuid(p.meetingId),
        deepLink: '/crm/calendar',
      };
    },
  },
  'crm.ticket-late': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.CRM_TICKET,
      priority: NotificationPriority.HIGH,
      title: `Late: ticket ${typeof p.number === 'number' ? p.number : ''} of ${str(p.name, 'a customer')}`.replace('  ', ' '),
      message: `${str(p.owner) ? `With ${str(p.owner)}` : 'Nobody has it'}. ${str(p.text, 'It is not solved yet.')}`,
      referenceType: 'crm_complaint',
      referenceId: uuid(p.ticketId),
      deepLink: `/crm/people?view=care&part=complaints&ticket=${uuid(p.ticketId)}`,
    }),
  },
  'crm.ticket-given': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.CRM_TICKET,
      priority: NotificationPriority.NORMAL,
      title: (p.again === true ? `Not solved, says ${str(p.by, 'the customer')}: ticket ${typeof p.number === 'number' ? p.number : ''}` : `${str(p.by, 'A colleague')} gave you ticket ${typeof p.number === 'number' ? p.number : ''}`).trim(),
      message: str(p.text, 'Have a look at it.'),
      referenceType: 'crm_complaint',
      referenceId: uuid(p.ticketId),
      deepLink: `/crm/people?view=care&part=complaints&ticket=${uuid(p.ticketId)}`,
    }),
  },
  'crm.mentioned': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => {
      const deal = uuid(p.dealId);
      return {
        alertType: AlertType.CRM_MENTION,
        priority: NotificationPriority.NORMAL,
        title: `${str(p.by, 'A colleague')} named you: ${str(p.name, deal ? 'a deal' : 'a lead')}`,
        message: str(p.text, 'Have a look at the comment.'),
        referenceType: deal ? 'crm_deal' : 'crm_lead',
        referenceId: deal ?? uuid(p.leadId),
        deepLink: deal ? `/crm/deals/${deal}` : `/crm/leads/${uuid(p.leadId)}`,
      };
    },
  },
  'crm.automation-notice': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.LEAD_AUTOMATION,
      priority: NotificationPriority.NORMAL,
      title: str(p.leadName, 'A lead'),
      message: str(p.text, 'Have a look at this lead.'),
      referenceType: 'crm_lead',
      referenceId: uuid(p.leadId),
      deepLink: `/crm/leads/${uuid(p.leadId)}`,
    }),
  },
  'crm.chat-waiting': {
    module: NotificationModule.CRM,
    recipient: { kind: 'payloadUser', field: 'userId' },
    build: (p) => ({
      alertType: AlertType.LEAD_CHAT_WAITING,
      priority: NotificationPriority.HIGH,
      title: `${str(p.name, 'Somebody')} is waiting for an answer`,
      message: 'A message came in to your inbox.',
      referenceType: 'crm_period',
      referenceId: uuid(p.periodId),
      deepLink: `/crm/inbox/${uuid(p.periodId)}`,
    }),
  },
  'purchase-order.created': {
    module: NotificationModule.PURCHASE_ORDER,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.PURCHASE_MANAGER] },
    build: (p) => ({
      alertType: AlertType.PURCHASE_ORDER_CREATED,
      priority: NotificationPriority.NORMAL,
      title: `Purchase order ${str(p.poNumber, 'created')}`,
      message: `PO ${str(p.poNumber)} for ${str(p.supplierName, 'a supplier')} was created.`,
      referenceType: 'purchase_order',
      referenceId: uuid(p.purchaseOrderId),
    }),
  },
  'goods-receipt.created': {
    module: NotificationModule.GOODS_RECEIPT,
    recipient: {
      kind: 'roles',
      roles: [RoleName.OWNER, RoleName.ADMIN, RoleName.INVENTORY_MANAGER, RoleName.PURCHASE_MANAGER],
    },
    build: (p) => {
      const poRef = str(p.poNumber) ? ` for ${str(p.poNumber)}` : '';
      const grId = uuid(p.goodsReceiptId);
      return {
        alertType: AlertType.GOODS_RECEIPT_CREATED,
        priority: NotificationPriority.NORMAL,
        title: 'Goods Received',
        message: `${str(p.grNumber)} has been posted${poRef}`,
        referenceType: 'goods_receipt',
        referenceId: grId,
        deepLink: grId ? `/goods-receipts/${grId}` : undefined,
      };
    },
  },
  'stock.fell-below-minimum': {
    module: NotificationModule.INVENTORY,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.INVENTORY_MANAGER] },
    build: (p) => {
      const critical = p.critical === true;
      return {
        alertType: critical ? AlertType.CRITICAL_STOCK : AlertType.LOW_STOCK,
        priority: critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
        title: critical ? 'Critical stock' : 'Low stock',
        message: `${str(p.productName, 'A product')} is at ${str(p.currentStock, '0')} — at or below its minimum.`,
        referenceType: 'product',
        referenceId: uuid(p.productId),
      };
    },
  },
  'quotation.received': {
    module: NotificationModule.RFQ,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.PURCHASE_MANAGER] },
    build: (p) => ({
      alertType: AlertType.RFQ_RESPONSE_RECEIVED,
      priority: NotificationPriority.NORMAL,
      title: `Quote ${str(p.quoteNumber, 'received')}`,
      message: `${str(p.supplierName, 'A supplier')} submitted quote ${str(p.quoteNumber)}${
        str(p.rfqNumber) ? ` for RFQ ${str(p.rfqNumber)}` : ''
      }.`,
      referenceType: 'rfq',
      referenceId: uuid(p.rfqId),
    }),
  },
  'approval.requested': {
    module: NotificationModule.APPROVAL,
    recipient: { kind: 'payloadUser', field: 'assignedToUserId' },
    build: (p) => ({
      alertType: AlertType.PURCHASE_ORDER_CREATED,
      priority: NotificationPriority.HIGH,
      title: `Approval needed: ${kindOf(p.approvalType)}`,
      // An automation asks a question of its own: without it nobody knows what the yes is for.
      message: p.approvalType === 'CRM_AUTOMATION' && str(p.description) ? `${str(p.documentNumber, 'A lead')}. ${str(p.description)}` : `${str(p.documentNumber, 'A document')} awaits your approval.`,
      referenceType: 'approval',
      referenceId: uuid(p.approvalId),
      deepLink: uuid(p.approvalId) ? `/approvals/${uuid(p.approvalId)}` : undefined,
    }),
  },
  'approval.approved': {
    module: NotificationModule.APPROVAL,
    recipient: { kind: 'payloadUser', field: 'requestedByUserId' },
    build: (p) => ({
      alertType: AlertType.PURCHASE_ORDER_APPROVED,
      priority: NotificationPriority.NORMAL,
      title: `Approved: ${kindOf(p.approvalType)}`,
      message: `${str(p.documentNumber, 'Your request')} was approved.`,
      referenceType: 'approval',
      referenceId: uuid(p.approvalId),
      deepLink: uuid(p.approvalId) ? `/approvals/${uuid(p.approvalId)}` : undefined,
    }),
  },
  'approval.rejected': {
    module: NotificationModule.APPROVAL,
    recipient: { kind: 'payloadUser', field: 'requestedByUserId' },
    build: (p) => ({
      alertType: AlertType.PURCHASE_ORDER_REJECTED,
      priority: NotificationPriority.HIGH,
      title: `Rejected: ${kindOf(p.approvalType)}`,
      message: `${str(p.documentNumber, 'Your request')} was rejected${
        str(p.rejectionReason) ? `: ${str(p.rejectionReason)}` : ''
      }.`,
      referenceType: 'approval',
      referenceId: uuid(p.approvalId),
      deepLink: uuid(p.approvalId) ? `/approvals/${uuid(p.approvalId)}` : undefined,
    }),
  },
  'inventory-lot.expiring': {
    module: NotificationModule.INVENTORY,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.INVENTORY_MANAGER] },
    build: (p) => ({
      alertType: AlertType.STOCK_EXPIRING,
      priority: NotificationPriority.NORMAL,
      title: 'Lot expiring',
      message: `Lot ${str(p.lotNumber)} of ${str(p.productName, 'a product')} expires in ${str(
        p.daysLeft,
        'a few',
      )} day(s).`,
      ...lotProduct(p),
    }),
  },
  'inventory-lot.expiring-critical': {
    module: NotificationModule.INVENTORY,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.INVENTORY_MANAGER] },
    build: (p) => ({
      alertType: AlertType.STOCK_EXPIRING,
      priority: NotificationPriority.HIGH,
      title: 'Lot expiring tomorrow',
      message: `Lot ${str(p.lotNumber)} of ${str(p.productName, 'a product')} expires within 1 day.`,
      ...lotProduct(p),
    }),
  },
  'inventory-lot.expired': {
    module: NotificationModule.INVENTORY,
    recipient: { kind: 'roles', roles: [RoleName.OWNER, RoleName.INVENTORY_MANAGER] },
    build: (p) => ({
      alertType: AlertType.STOCK_EXPIRED,
      priority: NotificationPriority.HIGH,
      title: 'Lot expired',
      message: str(p.productName)
        ? `A lot of ${str(p.productName)} has expired and was auto-blocked.`
        : 'An inventory lot has expired and was auto-blocked.',
      ...lotProduct(p),
    }),
  },
};

export const isNotifiableEvent = (eventType: string): boolean =>
  Object.prototype.hasOwnProperty.call(NOTIFICATION_RULES, eventType);
