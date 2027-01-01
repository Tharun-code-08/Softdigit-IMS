/** Central allowlist: new model fields do not silently enter customer artifacts. */
const FIELDS: Record<string, string[]> = {
  company: ['id', 'companyCode', 'companyName', 'address', 'isActive', 'createdAt', 'updatedAt', 'regionalSettings'],
  shops: ['id', 'companyId', 'shopNumber', 'shopName', 'address', 'contactPerson', 'mobile', 'email', 'isActive', 'costingMethod', 'functionalCurrency', 'taxId'],
  storageLocations: ['id', 'shopId', 'code', 'name', 'description', 'isActive'],
  products: ['id', 'companyId', 'productCode', 'description', 'uom', 'category', 'hsnCode', 'materialGroup', 'brand', 'taxPreference', 'gstRate', 'purchasePrice', 'sellingPrice', 'isActive', 'customFields'],
  suppliers: ['id', 'companyId', 'supplierCode', 'supplierName', 'taxId', 'vatNumber', 'rating', 'categories', 'contactPerson', 'email', 'phone', 'street', 'city', 'state', 'postalCode', 'country', 'paymentTerms', 'isActive', 'customFields'],
  customers: ['id', 'shopId', 'customerCode', 'customerName', 'email', 'phone', 'taxId', 'street', 'city', 'state', 'postalCode', 'country', 'isActive', 'customFields'],
  productPlants: ['id', 'productId', 'shopId', 'storageLocationId', 'openingStock', 'minStockLevel', 'maxStockLevel', 'reorderQty', 'isActive'],
  productSpecifications: ['id', 'productId', 'label', 'value', 'sortOrder'],
  stockSummaries: ['id', 'shopId', 'productId', 'currentStock', 'avgCost', 'lastMovementAt'],
  stockLedgers: ['id', 'shopId', 'productId', 'transactionType', 'transactionRef', 'transactionDate', 'inQty', 'outQty', 'balanceQty', 'unitRate', 'value', 'remarks'],
};
const DOCUMENT_FIELDS = ['id', 'shopId', 'customerId', 'salesOrderId', 'purchaseOrderId', 'status', 'remarks', 'currency', 'fxRateUsed', 'discountAmount', 'taxAmount', 'totalValue', 'customFields', 'createdAt', 'updatedAt'];
FIELDS.purchaseOrders = [...DOCUMENT_FIELDS, 'poNumber', 'poDate', 'supplier'];
FIELDS.goodsReceipts = [...DOCUMENT_FIELDS, 'grNumber', 'grDate', 'supplierName', 'supplierRef', 'postedAt'];
FIELDS.goodsIssues = [...DOCUMENT_FIELDS, 'giNumber', 'giDate', 'issueType', 'issueReason', 'otherReason', 'postedAt'];
FIELDS.salesOrders = [...DOCUMENT_FIELDS, 'soNumber', 'orderDate', 'expectedDate', 'fulfillmentStatus'];
FIELDS.invoices = [...DOCUMENT_FIELDS, 'invoiceNumber', 'invoiceDate', 'paidValue', 'creditedValue', 'dueDate', 'fromTill'];
FIELDS.paymentReceipts = ['id', 'shopId', 'invoiceId', 'receiptNumber', 'receiptDate', 'amount', 'currency', 'fxRateUsed', 'method', 'reference', 'remarks', 'reversedAt', 'reversedById', 'reversalReason'];
const LINE_FIELDS = ['id', 'productId', 'quantity', 'uom', 'lineValue', 'discountAmount', 'taxRate', 'taxAmount', 'cgstRate', 'sgstRate', 'igstRate'];
FIELDS.purchaseOrderItems = [...LINE_FIELDS, 'poHeaderId', 'orderQty', 'receivedQty', 'rate', 'storageLocationId'];
FIELDS.goodsReceiptItems = [...LINE_FIELDS, 'grHeaderId', 'purchaseRate', 'batchNumber', 'serialNumber', 'expiryDate', 'storageLocationId'];
FIELDS.goodsIssueItems = [...LINE_FIELDS, 'giHeaderId', 'availableStockSnapshot'];
FIELDS.salesOrderItems = [...LINE_FIELDS, 'soHeaderId', 'unitPrice', 'shippedQty'];
FIELDS.crmSetupVersions = ['id', 'version', 'basedOn', 'state', 'document', 'revision', 'reason', 'createdById', 'publishedById', 'publishedAt', 'createdAt'];
FIELDS.crmReports = ['id', 'name', 'definition', 'sharedRoles', 'onDashboard', 'createdById', 'createdAt'];
FIELDS.crmPeople = ['id', 'mergedIntoId', 'createdAt'];
FIELDS.crmContactPoints = ['id', 'personId', 'kind', 'value', 'createdAt'];
FIELDS.crmContactPermissions = ['id', 'contactPointId', 'shopId', 'channel', 'purpose', 'given', 'basis', 'text', 'textVersion', 'source', 'proof', 'validUntil', 'createdById', 'createdAt'];
FIELDS.crmOrganisations = ['id', 'shopId', 'name', 'gstin', 'city', 'answers', 'ownerId', 'createdById', 'parentId', 'createdAt'];
FIELDS.crmContacts = ['id', 'shopId', 'personId', 'organisationId', 'customerId', 'name', 'phone', 'phoneDigits', 'email', 'city', 'birthDay', 'birthMonth', 'birthYear', 'answers', 'ownerId', 'createdById', 'createdAt'];
FIELDS.crmImports = ['id', 'shopId', 'what', 'key', 'checksum', 'fileName', 'rows', 'added', 'known', 'skipped', 'takenBackAt', 'createdById', 'createdAt'];
FIELDS.crmLeads = ['id', 'shopId', 'personId', 'contactId', 'customerId', 'importId', 'previousLeadId', 'need', 'productGroup', 'quantity', 'budget', 'neededBy', 'answers', 'statusKey', 'statusKind', 'statusAt', 'closedReason', 'ownerId', 'sourceKey', 'latestSourceKey', 'campaign', 'enquiryAt', 'nextFollowUpAt', 'firstContactAt', 'convertedAt', 'deletedAt', 'deletedById', 'createdById', 'createdAt', 'temperature', 'points', 'marks', 'labels', 'verify'];
FIELDS.crmActivities = ['id', 'leadId', 'type', 'outcome', 'body', 'dueAt', 'doneAt', 'remindedAt', 'createdById', 'createdAt'];
FIELDS.crmLeadEvents = ['id', 'leadId', 'type', 'fromStatusKey', 'toStatusKey', 'rule', 'data', 'undoneAt', 'actorId', 'createdAt'];
FIELDS.crmLeadScores = ['id', 'leadId', 'temperature', 'points', 'reason', 'nextStep', 'signals', 'facts', 'marks', 'model', 'promptVersion', 'createdAt'];
FIELDS.crmDeals = ['id', 'shopId', 'contactId', 'leadId', 'ownerId', 'title', 'pipelineKey', 'stageKey', 'stageKind', 'value', 'expectedOn', 'answers', 'lostReason', 'lostNote', 'stageAt', 'closedAt', 'deletedAt', 'deletedById', 'createdById', 'createdAt'];
FIELDS.crmDealItems = ['id', 'dealId', 'productId', 'name', 'quantity', 'price', 'listPrice', 'position'];
FIELDS.crmDealEvents = ['id', 'dealId', 'type', 'pipelineKey', 'fromStageKey', 'stageKey', 'stageName', 'stageKind', 'chance', 'value', 'shopId', 'ownerId', 'data', 'actorId', 'sourceKey', 'createdAt'];
// Not in a file: the files of chats and forms, the addresses and secrets of forms, and the connections to Meta and to marketplaces.
FIELDS.crmConversations = ['id', 'channel', 'account', 'address', 'personId', 'profileName', 'lastInboundAt', 'createdAt'];
FIELDS.crmPeriods = ['id', 'conversationId', 'shopId', 'ownerId', 'contactId', 'leadId', 'state', 'labels', 'waitingSince', 'lastMessageAt', 'sharesEarlier', 'startedAt', 'endedAt'];
FIELDS.crmMessages = ['id', 'conversationId', 'periodId', 'direction', 'kind', 'body', 'externalId', 'status', 'error', 'sentById', 'byAi', 'at', 'mediaType', 'fileName', 'sizeBytes', 'createdAt'];
FIELDS.crmQuickReplies = ['id', 'shopId', 'title', 'body', 'createdAt'];
FIELDS.crmWaTemplates = ['id', 'wabaId', 'title', 'name', 'language', 'category', 'body', 'variables', 'status', 'createdById', 'createdAt'];
FIELDS.crmEmailTemplates = ['id', 'name', 'subject', 'body', 'createdById', 'createdAt'];
FIELDS.crmForms = ['id', 'shopId', 'name', 'waCode', 'sourceKey', 'campaign', 'active', 'version', 'createdById', 'createdAt'];
FIELDS.crmFormVersions = ['id', 'formId', 'version', 'content', 'createdById', 'createdAt'];
FIELDS.crmSubmissions = ['id', 'formId', 'shopId', 'via', 'externalId', 'data', 'isTest', 'state', 'attempts', 'personId', 'leadId', 'createdAt', 'processedAt'];
FIELDS.crmSegments = ['id', 'shopId', 'name', 'definition', 'createdById', 'createdAt'];
FIELDS.crmCampaigns = ['id', 'shopId', 'name', 'segmentId', 'templateId', 'windowDays', 'state', 'channel', 'emailTemplateId', 'subject', 'body', 'startAt', 'stopReason', 'definition', 'rate', 'people', 'approvedById', 'approvedAt', 'finishedAt', 'createdById', 'createdAt'];
FIELDS.crmCampaignRecipients = ['id', 'campaignId', 'careItemId', 'shopId', 'customerId', 'leadId', 'name', 'address', 'state', 'note', 'body', 'claimedAt', 'sentAt', 'externalId', 'deliveredAt', 'readAt', 'answeredAt', 'stoppedAt', 'createdAt'];
FIELDS.crmCareRules = ['id', 'shopId', 'name', 'kind', 'category', 'days', 'templateId', 'active', 'createdById', 'createdAt'];
FIELDS.crmCareItems = ['id', 'shopId', 'ruleId', 'kind', 'customerId', 'about', 'aboutDate', 'sourceKey', 'state', 'note', 'doneById', 'doneAt', 'createdAt'];
FIELDS.crmFeedback = ['id', 'shopId', 'itemId', 'customerId', 'rating', 'words', 'answeredAt', 'expiresAt', 'createdAt'];
FIELDS.crmComplaints = ['id', 'shopId', 'customerId', 'contactId', 'periodId', 'number', 'kind', 'priority', 'dueAt', 'raisedAt', 'openedAt', 'customerNote', 'feedbackId', 'text', 'state', 'ownerId', 'solution', 'solvedAt', 'createdById', 'createdAt'];
FIELDS.crmReferrals = ['id', 'leadId', 'customerId', 'createdById', 'createdAt'];
FIELDS.crmTasks = ['id', 'shopId', 'title', 'note', 'dueAt', 'repeat', 'repeatDay', 'assigneeId', 'createdById', 'doneAt', 'doneById', 'remindedAt', 'leadId', 'dealId', 'contactId', 'organisationId', 'createdAt'];
FIELDS.crmDealContacts = ['id', 'dealId', 'contactId', 'role', 'createdAt'];
FIELDS.crmNotSame = ['id', 'aId', 'bId', 'createdById', 'createdAt'];
// Not the addresses of private calendars, nor where somebody was at a check-in.
FIELDS.crmBookingPages = ['id', 'shopId', 'formId', 'title', 'intro', 'hostIds', 'minutes', 'gapMinutes', 'noticeHours', 'daysAhead', 'place', 'link', 'active', 'createdById', 'createdAt'];
FIELDS.crmMeetings = ['id', 'shopId', 'title', 'startsAt', 'endsAt', 'place', 'link', 'note', 'state', 'outcome', 'hostId', 'createdById', 'leadId', 'dealId', 'contactId', 'bookingPageId', 'sequence', 'remindedAt', 'createdAt'];
FIELDS.crmMeetingPeople = ['id', 'meetingId', 'userId', 'contactId', 'invite', 'removedAt', 'createdAt'];
FIELDS.crmVisits = ['id', 'shopId', 'userId', 'onDay', 'position', 'purpose', 'leadId', 'contactId', 'customerId', 'checkedInAt', 'checkedOutAt', 'outcome', 'createdById', 'createdAt'];
FIELDS.crmLoyaltyEntries = ['id', 'shopId', 'customerId', 'kind', 'points', 'onDay', 'expiresOn', 'sourceKey', 'about', 'note', 'createdById', 'createdAt'];
FIELDS.crmSiteChats = ['id', 'shopId', 'name', 'colour', 'greeting', 'consent', 'origins', 'createdById', 'createdAt'];
FIELDS.crmArticles = ['id', 'title', 'body', 'labels', 'createdById', 'createdAt'];
FIELDS.crmTargets = ['id', 'shopId', 'userId', 'month', 'wonValue', 'dealsWon', 'newLeads', 'calls', 'callsADay', 'setById', 'createdAt'];
FIELDS.crmDashboards = ['id', 'userId', 'boxes', 'createdAt'];
FIELDS.crmAutomationRuns = ['id', 'automationKey', 'setupVersion', 'recordType', 'recordId', 'leadId', 'dealId', 'sourceKey', 'chain', 'at', 'state', 'reason', 'seq', 'attempts', 'createdAt'];
FIELDS.crmAutomationSteps = ['id', 'runId', 'seq', 'at', 'what', 'state', 'note', 'error', 'createdAt', 'finishedAt'];
const SECRET_KEY = /password|secret|token|credential|private.?key|api.?key|smtp|encrypted|authorization|session/i;
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, child]) => [key, scrub(child)]));
  return value;
}
export function exportRecord(entity: string, row: Record<string, unknown>): Record<string, unknown> {
  const allowed = Object.hasOwn(FIELDS, entity) ? FIELDS[entity] : undefined;
  if (!allowed) throw new Error(`Entity is not approved for tenant export: ${entity}`);
  // The answers of a lead, and what was typed into a form, are stored by the key of the company's own field, such as `token_amount`: a name, not a secret.
  const asIs = (key: string) => (entity === 'crmLeads' && key === 'answers') || (entity === 'crmSubmissions' && key === 'data') || (entity === 'crmFormVersions' && key === 'content');
  return Object.fromEntries(allowed.filter((key) => Object.hasOwn(row, key)).map((key) => [key, asIs(key) ? row[key] : scrub(row[key])]));
}
export function protectExport<T extends { company: Record<string, unknown> }>(payload: T): T {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => Object.hasOwn(FIELDS, key) || key === 'backupSchemaVersion' || key === 'exportedAt').map(([key, value]) => [key, key === 'company' ? exportRecord(key, value) : Array.isArray(value) ? value.map((row) => exportRecord(key, row)) : value])) as T;
}
