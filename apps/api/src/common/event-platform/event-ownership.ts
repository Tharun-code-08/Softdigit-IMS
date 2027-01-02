import { EventClassification } from '@prisma/client';

/**
 * Dependency-free payload schema descriptor. We deliberately avoid adding a
 * validation library (zod) as a new dependency; this covers the field-shape
 * contract the platform needs. See docs/event-platform/schema-registry.md.
 */
export type FieldType = 'string' | 'number' | 'boolean' | 'uuid' | 'object' | 'array' | 'any';

export interface FieldSpec {
  type: FieldType;
  optional?: boolean;
}

export type PayloadSchema = Record<string, FieldSpec>;

/** Retention class governs TTL-cleanup. See docs/event-platform/retention-and-versioning.md. */
export type RetentionClass = 'short-op' | 'standard' | 'audit' | 'permanent' | 'ai' | 'marketing';

export interface EventRegistryEntry {
  eventType: string;
  eventVersion: number;
  /** The single owner module of this fact. Exactly one owner per eventType. */
  ownerModule: string;
  /** The producing service/method, for documentation + tracing. */
  producer: string;
  /** Declared consumers; adding one never changes producers. */
  consumers: string[];
  classification: EventClassification;
  payloadSchema: PayloadSchema;
  retention: RetentionClass;
  description: string;
}

const UUID: FieldSpec = { type: 'uuid' };

/**
 * The Event Ownership + Schema Registry, keyed `eventType@eventVersion`.
 * OutboxService.emit validates against this and rejects the caller's
 * transaction on an unregistered or malformed event.
 *
 * Step 1 seeds a representative set; the remaining Phase-1 events (PO approved,
 * GR created, RFQ/quotation, payments, subscription expiry, backup failure,
 * password events, new-device login) are registered as their producers are
 * migrated in later steps.
 */
export const EVENT_REGISTRY: EventRegistryEntry[] = [
  {
    eventType: 'crm.leads-assigned',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'LeadsService.tellOwner',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      userId: UUID,
      count: { type: 'number' },
      leadId: { type: 'uuid', optional: true },
      leadName: { type: 'string', optional: true },
    },
    retention: 'standard',
    description: 'Somebody was given one lead, or a list of them.',
  },
  {
    eventType: 'crm.follow-up-due',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'FollowUpReminders.run',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, leadId: UUID, leadName: { type: 'string' }, note: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A planned follow-up of a lead is due now.',
  },
  {
    eventType: 'crm.task-due',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'FollowUpReminders.run',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, taskId: UUID, title: { type: 'string' }, note: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A task is due now.',
  },
  {
    eventType: 'crm.task-given',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'TasksService.tell',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, taskId: UUID, title: { type: 'string' }, by: { type: 'string' } },
    retention: 'standard',
    description: 'A colleague gave somebody a task.',
  },
  {
    eventType: 'crm.meeting-soon',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'FollowUpReminders.run',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, meetingId: UUID, title: { type: 'string' }, when: { type: 'string' }, place: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A meeting starts in half an hour.',
  },
  {
    eventType: 'crm.meeting-news',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'MeetingsService.tell',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, meetingId: UUID, what: { type: 'string' }, title: { type: 'string' }, when: { type: 'string' }, by: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A colleague planned, moved or cancelled a meeting, or a customer booked one.',
  },
  {
    eventType: 'crm.ticket-late',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'TicketDeadlines.company',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, ticketId: UUID, number: { type: 'number', optional: true }, name: { type: 'string' }, owner: { type: 'string', optional: true }, text: { type: 'string' } },
    retention: 'standard',
    description: 'A service ticket was not solved by its deadline: its managers are told once.',
  },
  {
    eventType: 'crm.ticket-given',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'CareService.changeComplaint',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, ticketId: UUID, number: { type: 'number', optional: true }, by: { type: 'string' }, text: { type: 'string' }, again: { type: 'boolean', optional: true } },
    retention: 'standard',
    description: 'A colleague gave somebody a service ticket, or the customer says that it is not solved.',
  },
  {
    eventType: 'crm.mentioned',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'CommentMentions.tell',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, leadId: { type: 'uuid', optional: true }, dealId: { type: 'uuid', optional: true }, name: { type: 'string' }, by: { type: 'string' }, text: { type: 'string' } },
    retention: 'standard',
    description: 'Somebody was named in a comment on a lead or a deal.',
  },
  {
    eventType: 'crm.automation-notice',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'AutomationRunner.act',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, leadId: UUID, leadName: { type: 'string' }, text: { type: 'string' } },
    retention: 'standard',
    description: 'An automation tells a person something about a lead.',
  },
  {
    eventType: 'crm.chat-waiting',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'ArrivalService.receive',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { userId: UUID, periodId: UUID, name: { type: 'string' } },
    retention: 'standard',
    description: 'Somebody wrote to the company on WhatsApp, by email or in the chat box of its website, and waits for an answer.',
  },
  {
    eventType: 'sales-quotation.status-changed',
    eventVersion: 1,
    ownerModule: 'sales-quotations',
    producer: 'SalesQuotationsService, QuotationPortalService',
    consumers: ['crm-deal-quotations'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { dealId: { type: 'uuid', optional: true }, leadId: { type: 'uuid', optional: true }, quotationId: UUID, number: { type: 'string' }, status: { type: 'string' }, total: { type: 'string' }, deleted: { type: 'boolean', optional: true } },
    retention: 'standard',
    description: 'A quotation made for a CRM deal, or for a lead with no deal, was sent, answered, cancelled, deleted as a draft or turned into an order.',
  },
  {
    eventType: 'crm.lead-created',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'addEvent (crm/leads/lead-store.ts)',
    consumers: ['tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { leadId: UUID, shopId: { type: 'uuid', optional: true }, ownerId: { type: 'uuid', optional: true }, contactId: UUID, statusKey: { type: 'string' }, statusKind: { type: 'string' }, sourceKey: { type: 'string' } },
    retention: 'standard',
    description: 'A lead is new. Told only to a company whose webhook asks for it.',
  },
  {
    eventType: 'crm.lead-status-changed',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'addEvent (crm/leads/lead-store.ts)',
    consumers: ['tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { leadId: UUID, shopId: { type: 'uuid', optional: true }, ownerId: { type: 'uuid', optional: true }, contactId: UUID, statusKey: { type: 'string' }, statusKind: { type: 'string' }, sourceKey: { type: 'string' }, fromStatusKey: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A lead has another status.',
  },
  {
    eventType: 'crm.deal-created',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'addDealEvent (crm/deals/deal-events.ts)',
    consumers: ['tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { dealId: UUID, shopId: UUID, contactId: UUID, leadId: { type: 'uuid', optional: true }, ownerId: { type: 'uuid', optional: true }, pipelineKey: { type: 'string' }, stageKey: { type: 'string' }, stageKind: { type: 'string' }, value: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A deal is new.',
  },
  {
    eventType: 'crm.deal-stage-changed',
    eventVersion: 1,
    ownerModule: 'crm',
    producer: 'addDealEvent (crm/deals/deal-events.ts)',
    consumers: ['tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: { dealId: UUID, shopId: UUID, contactId: UUID, leadId: { type: 'uuid', optional: true }, ownerId: { type: 'uuid', optional: true }, pipelineKey: { type: 'string' }, stageKey: { type: 'string' }, stageKind: { type: 'string' }, value: { type: 'string', optional: true }, fromStageKey: { type: 'string', optional: true } },
    retention: 'standard',
    description: 'A deal was moved into another stage; `stageKind` says whether it is won or lost.',
  },
  {
    eventType: 'purchase-order.created',
    eventVersion: 1,
    ownerModule: 'purchase-orders',
    producer: 'PurchaseOrderService.create',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      purchaseOrderId: UUID,
      poNumber: { type: 'string' },
      supplierId: { type: 'uuid', optional: true },
      supplierName: { type: 'string' },
      totalAmount: { type: 'number' },
      createdBy: { type: 'uuid', optional: true },
    },
    retention: 'standard',
    description: 'A purchase order was created and awaits downstream reaction.',
  },
  {
    eventType: 'goods-receipt.created',
    eventVersion: 1,
    ownerModule: 'goods-receipts',
    producer: 'GoodsReceiptsService.create',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      goodsReceiptId: UUID,
      grNumber: { type: 'string' },
      poNumber: { type: 'string', optional: true },
      supplierName: { type: 'string' },
      shopId: UUID,
      createdBy: { type: 'uuid', optional: true },
    },
    retention: 'standard',
    description: 'A goods receipt was posted; notify the procurement/inventory team.',
  },
  {
    eventType: 'stock.fell-below-minimum',
    eventVersion: 1,
    ownerModule: 'stock',
    producer: 'LowStockService.announce',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      productId: UUID,
      productName: { type: 'string' },
      shopId: UUID,
      critical: { type: 'boolean' },
      currentStock: { type: 'number' },
      shopName: { type: 'string', optional: true },
      minStock: { type: 'number', optional: true },
      uom: { type: 'string', optional: true },
      // The document that took the goods: its type and number.
      document: { type: 'object', optional: true },
      // How many products that document took to their minimum, and whether this event is the first of them.
      together: { type: 'number', optional: true },
      isFirst: { type: 'boolean', optional: true },
    },
    retention: 'standard',
    description: 'A sale, issue, transfer, return, damage report or count took a product to its minimum in a shop, or below it (crossing only).',
  },
  {
    eventType: 'quotation.received',
    eventVersion: 1,
    ownerModule: 'supplier-portal',
    producer: 'SupplierPortalService.submitQuote',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      quoteNumber: { type: 'string' },
      rfqId: UUID,
      rfqNumber: { type: 'string', optional: true },
      supplierName: { type: 'string' },
    },
    retention: 'standard',
    description: 'A supplier submitted a quotation/bid against an RFQ.',
  },
  {
    eventType: 'approval.requested',
    eventVersion: 1,
    ownerModule: 'approvals',
    producer: 'ApprovalService.notifyRequested (inbox requests, journal and payment entries, material requests, stocktakes)',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      approvalId: UUID,
      approvalType: { type: 'string' },
      documentNumber: { type: 'string', optional: true },
      description: { type: 'string', optional: true },
      assignedToUserId: UUID,
    },
    retention: 'standard',
    description: 'An approval request was created and awaits a specific approver.',
  },
  {
    eventType: 'approval.approved',
    eventVersion: 1,
    ownerModule: 'approvals',
    producer: 'ApprovalService.notifyDecided (approvals inbox, stocktakes)',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      approvalId: UUID,
      approvalType: { type: 'string' },
      documentNumber: { type: 'string', optional: true },
      requestedByUserId: UUID,
    },
    retention: 'standard',
    description: 'An approval request was approved; notify the requester.',
  },
  {
    eventType: 'approval.rejected',
    eventVersion: 1,
    ownerModule: 'approvals',
    producer: 'ApprovalService.notifyDecided (approvals inbox, stocktakes)',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      approvalId: UUID,
      approvalType: { type: 'string' },
      documentNumber: { type: 'string', optional: true },
      requestedByUserId: UUID,
      rejectionReason: { type: 'string', optional: true },
    },
    retention: 'standard',
    description: 'An approval request was rejected; notify the requester.',
  },
  {
    eventType: 'auth.otp-requested',
    eventVersion: 1,
    ownerModule: 'auth',
    producer: 'AuthService.requestOtp',
    consumers: ['notification-engine'],
    classification: EventClassification.AUTHENTICATION,
    payloadSchema: {
      userId: UUID,
      channelHint: { type: 'string', optional: true },
      phoneMasked: { type: 'string', optional: true },
      emailMasked: { type: 'string', optional: true },
      purpose: { type: 'string' },
      // The live OTP value is NEVER stored in the payload; it is delivered
      // out-of-band to the provider render step. See security model.
      otpRef: { type: 'string' },
    },
    retention: 'short-op',
    description: 'A one-time password was requested; deliver via WhatsApp with email fallback.',
  },
  {
    eventType: 'inventory-lot.expiring',
    eventVersion: 1,
    ownerModule: 'stock',
    producer: 'ExpiryScanProcessor.scanCompanyExpiry',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      lotId: UUID,
      lotNumber: { type: 'string' },
      productId: UUID,
      productName: { type: 'string' },
      shopId: UUID,
      expiryDate: { type: 'string' },
      daysLeft: { type: 'number' },
      qtyOnHand: { type: 'string' },
      unitCost: { type: 'string', optional: true },
      threshold: { type: 'number' },
    },
    retention: 'standard',
    description: 'A lot is expiring within the warning threshold (7 or 3 days).',
  },
  {
    eventType: 'inventory-lot.expiring-critical',
    eventVersion: 1,
    ownerModule: 'stock',
    producer: 'ExpiryScanProcessor.scanCompanyExpiry',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      lotId: UUID,
      lotNumber: { type: 'string' },
      productId: UUID,
      productName: { type: 'string' },
      shopId: UUID,
      expiryDate: { type: 'string' },
      daysLeft: { type: 'number' },
      qtyOnHand: { type: 'string' },
      unitCost: { type: 'string', optional: true },
      threshold: { type: 'number' },
    },
    retention: 'standard',
    description: 'A lot is expiring critically (1 day remaining).',
  },
  {
    eventType: 'inventory-lot.expired',
    eventVersion: 1,
    ownerModule: 'stock',
    producer: 'ExpiryScanProcessor.scanCompanyExpiry',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      lotId: UUID,
      // Optional: events queued before they were sent carry the lot alone.
      productId: { ...UUID, optional: true },
      productName: { type: 'string', optional: true },
      threshold: { type: 'number' },
    },
    retention: 'standard',
    description: 'A lot has expired and been auto-blocked.',
  },
  {
    eventType: 'workflow.action-requested',
    eventVersion: 1,
    ownerModule: 'workflow-engine',
    producer: 'GraphDunningExecutor.sweep, IntegrationSyncDispatcher',
    consumers: ['connector-runner'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      workflowKey: { type: 'string' },
      workflowVersion: { type: 'number' },
      threadId: UUID,
      nodeKey: { type: 'string' },
      actionType: { type: 'string' },
      params: { type: 'object', optional: true },
      invoiceId: { ...UUID, optional: true },
      invoiceNumber: { type: 'string', optional: true },
      customerId: { ...UUID, optional: true },
      // A sync's product or stock record (#195).
      productId: { ...UUID, optional: true },
      shopId: { ...UUID, optional: true },
      // An inbound import's sync, whose cursor the import moves.
      syncId: { ...UUID, optional: true },
    },
    retention: 'standard',
    description: 'A workflow or a sync reached a connector action (webhook, crm.update, shopify.*, ...); the connector runner executes it (#190, #195).',
  },
  {
    eventType: 'invoice.dunning-step',
    eventVersion: 1,
    ownerModule: 'email-notifications',
    producer: 'DunningScheduler.sweep',
    consumers: ['notification-engine'],
    classification: EventClassification.FINANCIAL,
    payloadSchema: {
      invoiceId: UUID,
      invoiceNumber: { type: 'string' },
      customerId: UUID,
      stepIndex: { type: 'number' },
      tone: { type: 'string' },
      audience: { type: 'string' },
      daysFromDue: { type: 'number' },
      balanceDue: { type: 'number' },
      channels: { type: 'array' },
    },
    retention: 'standard',
    description: 'A dunning ladder step is due for an unpaid invoice; deliver the reminder/escalation.',
  },
  {
    eventType: 'invoice.paid',
    eventVersion: 1,
    ownerModule: 'invoices',
    producer: 'PaymentReceiptsService.record',
    consumers: ['notification-engine', 'tenant-webhooks'],
    classification: EventClassification.FINANCIAL,
    payloadSchema: {
      invoiceId: UUID,
      invoiceNumber: { type: 'string' },
      customerId: UUID,
      paidValue: { type: 'number' },
      totalValue: { type: 'number' },
    },
    retention: 'standard',
    description: 'An invoice was fully settled; resolve any active dunning thread (stop-on-payment).',
  },
  {
    eventType: 'invoice.created',
    eventVersion: 1,
    ownerModule: 'invoices',
    producer: 'InvoicesService.create, PosService.completeSale',
    consumers: ['tenant-webhooks'],
    classification: EventClassification.FINANCIAL,
    payloadSchema: {
      invoiceId: UUID,
      invoiceNumber: { type: 'string' },
      kind: { type: 'string' },
      source: { type: 'string' },
      status: { type: 'string' },
      customerId: UUID,
      shopId: UUID,
      invoiceDate: { type: 'string' },
      dueDate: { type: 'string', optional: true },
      totalValue: { type: 'number' },
      currency: { type: 'string' },
    },
    retention: 'standard',
    description: 'An invoice or debit note was issued (including POS sales); for webhooks.',
  },
  {
    eventType: 'einvoice.requested',
    eventVersion: 1,
    ownerModule: 'accounting',
    producer: 'EinvoiceRequestService.requestInTx',
    consumers: ['einvoice-requested'],
    classification: EventClassification.COMPLIANCE,
    payloadSchema: {
      einvoiceId: UUID,
      documentType: { type: 'string' },
      documentId: UUID,
      request: { type: 'number' },
    },
    retention: 'audit',
    description: 'An invoice, debit note or credit note needs an IRN from the GST portal; the e-invoice worker asks the provider after the document commits.',
  },
  {
    eventType: 'customer.replied',
    eventVersion: 1,
    ownerModule: 'agent-platform',
    producer: 'WhatsAppWebhookController.handleInbound',
    consumers: ['notification-engine'],
    classification: EventClassification.OPERATIONAL,
    payloadSchema: {
      customerId: UUID,
      channel: { type: 'string' },
      providerMessageId: { type: 'string', optional: true },
    },
    retention: 'short-op',
    description: 'A customer replied on an outbound channel; pause active dunning (stop-on-reply).',
  },
];

const registryKey = (eventType: string, eventVersion: number) => `${eventType}@${eventVersion}`;

const REGISTRY_INDEX: ReadonlyMap<string, EventRegistryEntry> = new Map(
  EVENT_REGISTRY.map((e) => [registryKey(e.eventType, e.eventVersion), e]),
);

export function lookupEvent(eventType: string, eventVersion: number): EventRegistryEntry | undefined {
  return REGISTRY_INDEX.get(registryKey(eventType, eventVersion));
}
