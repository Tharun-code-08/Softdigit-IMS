/**
 * One owner per database table.
 *
 * The product is one database schema shared by its apps. To keep the apps apart without splitting the schema,
 * every table (Prisma model) has exactly one owner, and only the owner's code writes it. `table-ownership.spec.ts`
 * reads the source and fails when a table has no owner, or when a folder starts writing another app's table.
 *
 * Adding a table: add its model name under its owner in `TABLES`.
 * Adding a folder under `modules/` or `common/` that writes tables: add it under its app in `FOLDERS`.
 *
 * See docs/architecture/table-ownership.md.
 */

export const TABLE_OWNERS = ['inventory', 'crm', 'accounting', 'compliance', 'reports', 'admin', 'platform', 'shared'] as const;
export type TableOwner = (typeof TABLE_OWNERS)[number];

/**
 * Every Prisma model, under the app that owns it.
 *
 * - `inventory`, `crm`, `accounting`, `compliance`, `reports`: the product apps.
 * - `admin`: the workspace itself: company, stores, people and sign-in, subscription, settings, configuration,
 *   email and WhatsApp channels, API access, integrations, backups, the assistant.
 * - `platform`: the operator's side: usage metering, incidents, operations alerts, support.
 * - `shared`: written from every app by design (audit log, notifications, approvals, numbering, settings, events).
 *   Any folder may write these.
 */
export const TABLES: Readonly<Record<TableOwner, readonly string[]>> = {
  inventory: [
    // Products
    'Product', 'ProductCategory', 'ProductPlant', 'ProductSpecification', 'ProductBarcode', 'ProductUom', 'Uom',
    'ProductAttribute', 'ProductAttributeValue', 'ProductVariantValue',
    'BarcodeTemplateVersion', 'BarcodePrintJob', 'BarcodeAuditLog', 'BarcodeHistory', 'ScanLog',
    'SerialNumber', 'SerialNumberEvent',
    // Stock
    'StorageLocation', 'StockLedger', 'StockSummary', 'CostLayer', 'StockReservation', 'StockRepostRequest',
    'InventoryLot', 'InventoryLotAlert', 'InventoryException', 'LowStockAlert', 'CompanyHealthScoreConfig',
    'StockCountSession', 'StockCountItem', 'StockCountHold', 'StockCountRecount', 'DamagedStock',
    'StockTransferHeader', 'StockTransferItem', 'StockTransferItemLot', 'StockTransferStatusHistory',
    'GoodsIssueHeader', 'GoodsIssueItem', 'GoodsIssueItemLot', 'GoodsIssueReturn', 'GoodsIssueReturnItem',
    'MaterialRequest', 'MaterialRequestItem',
    // Buying
    'Supplier', 'SupplierContact', 'SupplierBankAccount',
    'RfqHeader', 'RfqSupplier', 'RfqItem', 'SupplierQuotationHeader', 'SupplierQuotationItem',
    'ContractHeader', 'ContractItem',
    'PurchaseOrderHeader', 'PurchaseOrderItem', 'PoCancelVerification', 'ProductPriceUpdate',
    'GoodsReceiptHeader', 'GoodsReceiptItem',
    'LandedCostVoucher', 'LandedCostReceipt', 'LandedCostCharge', 'LandedCostLine',
    'SupplierReturn', 'SupplierReturnItem', 'SupplierReturnImage',
    // Selling
    'Customer', 'CustomerGroup', 'Territory', 'SalesPerson', 'PartyAddress', 'PartyContact',
    'PriceList', 'ItemPrice', 'PricingRule',
    'SalesQuotationHeader', 'SalesQuotationItem', 'SalesOrderHeader', 'SalesOrderItem',
    'DeliveryNote', 'DeliveryNoteItem',
    'CustomerReturn', 'CustomerReturnItem',
    'PosProfile', 'PosShift', 'PosMenu',
    // HR and payroll
    'Department', 'Employee', 'SalaryComponent', 'EmployeeSalaryStructureLine',
    'PayrollRun', 'Payslip', 'PayslipLine', 'EmployeeSecret', 'HrBankAccount', 'HrHistory', 'HrOwnerAlert', 'HrWaitingMessage', 'HrOpenedNotice', 'HrSilentTopic', 'HrPushPhone',
    'HrShopRules', 'Shift', 'ShiftVersion', 'HrHoliday', 'HrHolidayShop',
    'HrUsualShift', 'HrRosterDay', 'HrHomeShop', 'HrJobLine', 'HrLastDay', 'HrDocument', 'HrDocumentFile', 'HrEmployeeImport',
    'HrPersonCheckInRule', 'HrPersonCheckInShop', 'HrPunch', 'HrPunchPoint', 'HrPunchPhoto', 'HrPunchDecision', 'HrFaceStep', 'HrFace', 'HrFaceCheck', 'HrFaceMiss', 'HrConfirmedEnd', 'HrDayCorrection', 'HrDayKept', 'HrCorrectionRequest', 'HrExtraTime', 'HrHolidayWork', 'HrMonthLock', 'HrLockedDay', 'HrLockedPerson', 'HrPaidDayChange',
    'HrCompanyRule', 'HrSettingVersion', 'HrLawValue',
    'HrPayroll', 'HrLocalBody', 'HrLocalBodyRate', 'HrPersonStatutory', 'HrPfCover', 'HrEsiCover', 'HrPayChange', 'HrOpeningTotals', 'HrPayInput', 'HrOwed', 'HrOwedPayment', 'PayslipStatutory', 'HrPtChoice', 'HrRunPerson', 'PayslipVersion', 'PayslipFile', 'HrPayment', 'HrPaymentFile', 'HrBankConnection', 'HrBankRelease', 'HrBankAttempt', 'HrDue', 'HrDuePayment', 'HrDueFile',
    'HrNotice', 'HrNoticeAnswer',
    'HrLeaveType', 'HrLeaveTypeVersion', 'HrLeaveLine', 'HrLeaveImport', 'HrLeaveYear', 'HrRequest', 'HrRequestStep', 'HrLeaveRequest', 'HrPermissionRequest', 'HrLeaveDay',
  ],
  crm: [
    'CrmPerson', 'CrmContactPoint', 'CrmContactPermission', 'CrmOrganisation', 'CrmContact', 'CrmLead', 'CrmActivity', 'CrmLeadEvent',
    'CrmSetupVersion', 'CrmImport', 'CrmConversation', 'CrmPeriod', 'CrmMessage', 'CrmInbound', 'CrmQuickReply', 'CrmWaTemplate', 'CrmForm', 'CrmFormVersion', 'CrmSubmission', 'CrmSubmissionFile', 'CrmMetaPage', 'CrmLeadScore', 'CrmAiRun', 'CrmDeal', 'CrmDealItem', 'CrmDealEvent', 'CrmAutomationRun', 'CrmAutomationStep', 'CrmReport', 'CrmSegment', 'CrmCampaign', 'CrmCampaignRecipient', 'CrmCareRule', 'CrmCareItem', 'CrmFeedback', 'CrmComplaint', 'CrmReferral', 'CrmNotSame', 'CrmTask', 'CrmDealContact', 'CrmEmailTemplate', 'CrmErasure', 'CrmErasedPoint', 'CrmBookingPage', 'CrmMeeting', 'CrmMeetingPerson', 'CrmCalendarFeed', 'CrmLoyaltyEntry', 'CrmVisit', 'CrmVisitPlace', 'CrmSiteChat', 'CrmArticle', 'CrmTarget', 'CrmDashboard', 'CrmMarketplace', 'CrmMarketplaceEnquiry',
  ],
  accounting: [
    // Billing documents
    'InvoiceHeader', 'InvoiceItem', 'PaymentReceipt', 'CreditNote', 'CreditNoteItem', 'CustomerRefund', 'StoreClosingSession',
    'SupplierBillHeader', 'SupplierBillItem', 'SupplierPayment',
    // The books
    'AccountingSettings', 'GlAccount', 'FiscalYear', 'AccountingPeriod', 'CostCenter',
    'AccountingDimension', 'AccountingDimensionValue',
    'GlVoucher', 'GlEntry', 'GlEntryDimension', 'GlBalanceSnapshot', 'GlSnapshotWatermark',
    'JournalEntry', 'JournalEntryItem', 'RecurringJournal', 'RecurringJournalLine', 'RecurringJournalRun',
    'PeriodClosingVoucher', 'AccountMerge', 'LedgerRepost', 'LedgerHealthRun',
    'OpeningBalanceJournal', 'OpeningBalanceLine',
    // Receivables and payables
    'PaymentEntry', 'PaymentEntryAllocation', 'PaymentRequest', 'PaymentOrder', 'PaymentOrderLine',
    'PaymentTermsTemplate', 'PaymentTermsTemplateItem', 'PaymentSchedule', 'ModeOfPayment',
    'PartyFinanceProfile', 'LateFeeCharge', 'StatementRun', 'StatementRunItem',
    'InvoiceDiscounting', 'InvoiceDiscountingInvoice',
    // Banking
    'CompanyBankAccount', 'BankStatementImport', 'BankTransaction', 'BankReconciliationMatch', 'BankMatchingRule',
    'ChequePrintTemplate', 'BankGuarantee',
    // Currencies
    'Currency', 'FxRate', 'CompanyExchangeRate', 'FxRevaluation', 'FxRevaluationLine',
    // Planning, statements, groups, equity, subscriptions, assets
    'DeferredSchedule', 'DeferredScheduleLine', 'MonthlyDistribution', 'MonthlyDistributionMonth',
    'Budget', 'BudgetAccount',
    'FinancialStatementTemplate', 'FinancialStatementRow',
    'CompanyGroup', 'CompanyGroupMember',
    'ShareType', 'Shareholder', 'ShareTransfer',
    'BillingPlan', 'CustomerSubscription', 'CustomerSubscriptionItem', 'CustomerSubscriptionPeriod',
    'AssetCategory', 'FixedAsset', 'AssetDepreciationLine',
  ],
  compliance: [
    // GST masters
    'GstRegistration', 'GstLut', 'HsnCode', 'TaxCategory', 'TaxTemplate', 'TaxTemplateItem', 'ItemTaxTemplate', 'TaxRule',
    // GST portal, e-invoices, returns, imports, e-way bills
    'GstinLookup', 'GstinCheckFailure', 'GspRequest', 'EinvoiceDocument',
    'Gstr2bImport', 'Gstr2bDocument', 'Gstr3bFiling', 'Gstr3bFilingLine',
    'BillOfEntry', 'BillOfEntryLine',
    'EwayBill', 'EwayBillItem',
    // TDS
    'TdsSection', 'LowerDeductionCertificate', 'TdsChallan', 'TdsChallanAllocation', 'TdsForm16a',
  ],
  reports: ['ReportSavedFilter'],
  admin: [
    // Company, stores, people and sign-in
    'Company', 'Shop', 'Role', 'User', 'CompanyMembership', 'UserShopAccess', 'UserInvitation', 'StaffLogin', 'StaffPhone', 'UserConsent',
    'Session', 'OAuthAccount', 'AuthChallenge', 'PasswordResetRequest', 'UserBackupCode',
    'TrustedAppDevice', 'TrustedMfaDevice', 'StepUpDevice', 'RestoreKey', 'PhoneVerification', 'PhoneShareRequest', 'WhatsAppVerification', 'AccountDeletionRequest',
    'DeviceRegistration', 'UserDevice',
    // Sign-up, subscription, onboarding
    'SignupIntent', 'SignupVerification', 'SignupSurvey', 'TrialClaim',
    'SubscriptionPayment', 'SubscriptionInvoice', 'SubscriptionInvoiceCounter', 'SubscriptionCoupon',
    'CompanyPlanOverride', 'CompanyPlanOverrideHistory', 'CompanyFeatureGrant',
    'CompanyEngagementSnapshot', 'LifecycleCampaignEnrollment',
    'TenantOnboarding', 'TenantOnboardingTask', 'TenantTemplateInstallation',
    // Settings and configuration
    'BrandingProfile', 'MediaAsset', 'DocumentBranding',
    'TenantRegionalSettings', 'DocumentSeriesConfig', 'DataRetentionConfig',
    'TenantModuleConfig', 'ConfigVersion', 'CustomFieldDefinition',
    'FormDefinition', 'FormVersion', 'FormSection', 'FormField', 'FormRule',
    'IndustryTemplate', 'TemplateVersion', 'TemplateInstallation', 'TemplateUpdateHistory',
    // API access, integrations, extensions
    'ApiKey', 'WebhookEndpoint', 'WebhookDelivery', 'TenantSecret',
    'IntegrationConnection', 'IntegrationSync', 'IntegrationLink',
    'TenantExtension', 'ExtensionManifestVersion', 'ExtensionRegistryEntry', 'ExtensionRecord', 'ExtensionAuditEvent',
    // Email and WhatsApp
    'EmailSenderDomain', 'EmailSenderIdentity', 'EmailSenderVerification', 'EmailSuppression', 'EmailDeliveryLog',
    'SystemEmailMessage', 'CompanyEmailSuppression', 'DocumentEmailOutbox', 'WorkspaceMailAddress', 'WorkspaceMailStats', 'MailThread', 'MailMessage', 'MailAttachment',
    'ChannelAccount', 'WhatsAppMessageTemplate', 'DocumentWhatsAppOutbox', 'WhatsAppDocumentSettings',
    'CustomerContactChannel', 'UserChannelLink', 'WhatsAppLinkToken', 'WhatsAppFlowSession', 'WhatsAppDevice',
    'WhatsAppIntakeSettings', 'WhatsAppIntakeSender', 'WhatsAppIntakeSession', 'WhatsAppIntakeMessage',
    'WhatsAppIntakeDocument', 'WhatsAppIntakeEvent', 'WhatsAppIntakeProductAlias',
    // The assistant
    'Conversation', 'Message', 'AiSettings', 'AiPromptHistory', 'AiUsageLog', 'AiUsageReservation', 'AiFreeAnswerLog', 'AiAnswerCache',
    'AiAllowanceCompanyLimit', 'AiAllowanceGrant', 'AgentTask', 'AgentTaskStep', 'DocumentReading', 'AssistantFeedback',
    // Backups, imports, alerts
    'BackupProviderCredential', 'BackupArtifact', 'BackupJob', 'RestoreJob',
    'ImportJob', 'ImportRow', 'ImportIssue', 'ImportRecordLink', 'ImportRollback', 'ImportMappingProfile', 'ImportQuotaUsage',
    'AlertEvent',
  ],
  platform: [
    'TenantUsageSnapshot', 'TenantUsageEvent', 'TenantUsageAggregate', 'TenantUsageReceipt', 'TenantUsageRollup', 'TenantUsageAlert',
    'TenantQuotaBudget', 'TenantQuotaReservation', 'TenantOperation', 'TenantStorageObject',
    'PlatformAuditLog', 'PlatformSecurityEvent', 'PlatformNotification', 'PlatformNotificationRead',
    'PlatformHealthCheck', 'PlatformOpsAlert', 'PlatformRelease',
    'PlatformIncident', 'PlatformIncidentEvent', 'PlatformIncidentUpdate', 'PlatformIncidentReview', 'PlatformIncidentAction',
    'PlatformMaintenanceWindow',
    'SupportSession', 'SupportSessionAction', 'SupportConversation', 'SupportMessage', 'SupportNote', 'SupportEvent',
    'SupportTeam', 'SupportRoutingRule', 'SupportEscalation', 'SupportIncident',
    'SupportHelpArticle', 'SupportHelpArticleRevision', 'SupportThreadMemory',
    'CompanyNote', 'SalesLead', 'SalesLeadNote', 'MarketingCampaign', 'MarketingCampaignRecipient',
  ],
  shared: [
    'AuditLog', 'OutboxEvent', 'IdempotencyKey', 'JobFailure', 'DocumentSequence', 'DocumentRegistry', 'PdfJob',
    'SystemSetting', 'CompanySetting', 'UserPreference',
    'ApprovalRequest', 'ApprovalComment', 'ApprovalEscalation',
    'Notification', 'NotificationPreference', 'NotificationSubscription', 'NotificationAuditLog',
    'NotificationDelivery', 'NotificationRule', 'NotificationTemplate', 'NotificationPolicy', 'NotificationTimeline',
    'WorkflowGraph', 'WorkflowVersion', 'WorkflowNode', 'WorkflowDecisionLog',
    'FollowupThread', 'RecipientEngagement', 'DispatchBatchItem', 'CustomerActivity',
    'AiMemory', 'AssistantAction', 'ConnectorExecution',
    'RecordComment', 'RecordAttachment',
  ],
};

/**
 * The app each source folder writes for, as paths under `apps/api/src`. A folder writes its own app's tables and
 * the shared ones. Only folders that write a table have to be listed; the spec names a missing one.
 */
export const FOLDERS: Readonly<Record<TableOwner, readonly string[]>> = {
  inventory: [
    'modules/attendance', 'modules/barcodes', 'modules/contracts', 'modules/crm-groups', 'modules/customers', 'modules/damaged-stock',
    'modules/dashboard', 'modules/dispatch', 'modules/employee-import', 'modules/employees', 'modules/goods-issues', 'modules/goods-receipts',
    'modules/hr-documents', 'modules/hr-face', 'modules/hr-job', 'modules/hr-leave', 'modules/hr-messages', 'modules/hr-months', 'modules/hr-notice', 'modules/hr-owner-alerts', 'modules/hr-permission', 'modules/hr-settings', 'modules/hr-setup', 'modules/landed-cost', 'modules/material-requests', 'modules/party-book', 'modules/payroll', 'modules/pos',
    'modules/pricing', 'modules/products', 'modules/purchase-orders', 'modules/quotation-portal', 'modules/quotations',
    'modules/returns', 'modules/rfqs', 'modules/sales-orders', 'modules/sales-quotations', 'modules/serials',
    'modules/stock', 'modules/stock-transfers', 'modules/stocktake', 'modules/storage-locations', 'modules/supplier-portal',
    'modules/suppliers', 'modules/units', 'modules/variants', 'modules/warehouse',
  ],
  accounting: [
    'modules/accounting', 'modules/dunning', 'modules/finance-overview', 'modules/fx', 'modules/invoices',
    'modules/opening-balances', 'modules/payments', 'modules/statements', 'modules/store-closing',
    'modules/supplier-bills', 'modules/supplier-payments',
  ],
  crm: ['modules/crm', 'modules/crm-ai'],
  compliance: ['modules/compliance', 'modules/eway-bills'],
  reports: ['modules/reports', 'modules/export'],
  admin: [
    'modules/agent-platform', 'modules/alerts', 'modules/api-access', 'modules/audit', 'modules/auth',
    'modules/backup', 'modules/billing', 'modules/business-mail', 'modules/companies', 'modules/company-settings', 'modules/config-admin',
    'modules/coupons', 'modules/data-import', 'modules/device-registration', 'modules/document-email',
    'modules/document-series', 'modules/email-activity', 'modules/email-notifications', 'modules/email-preferences', 'modules/email-senders',
    'modules/extensions', 'modules/hr-roles', 'modules/integrations', 'modules/job-health', 'modules/mail-inbox', 'modules/me-config',
    'modules/onboarding', 'modules/regional-settings', 'modules/secret-vault', 'modules/shops',
    'modules/staff-logins', 'modules/subscription-lifecycle', 'modules/users', 'modules/welcome', 'modules/whatsapp-business',
    'modules/whatsapp-intake',
    'common/auth', 'common/branding', 'common/config', 'common/integrations', 'common/mail', 'common/otp',
  ],
  platform: [
    'modules/platform', 'modules/platform-ai', 'modules/platform-incidents', 'modules/platform-lifecycle',
    'modules/platform-leads', 'modules/platform-marketing', 'modules/platform-notifications', 'modules/platform-ops', 'modules/platform-overview', 'modules/platform-security',
    'modules/platform-users', 'modules/support-access', 'modules/support-chat',
    'common/observability', 'common/security',
  ],
  shared: [
    'common/record-comments',
    'modules/record-comments',
    'modules/approvals', 'modules/documents', 'modules/health', 'modules/notifications', 'modules/postal-codes',
    'common/event-platform', 'common/pdf', 'common/private-files', 'common/queue', 'common/queues', 'common/retention', 'common/utils',
    'common/workflow-engine',
  ],
};

/** Tools that load data for every app, so they write whatever table they are given. */
export const WRITES_ANY_TABLE: Readonly<Record<string, string>> = {
  'modules/backup': 'restores a workspace from its backup, table by table',
  'modules/data-import': 'creates the products, parties and opening stock it imports',
};

export type CrossOwnerWrite = { folder: string; tables: readonly string[]; why: string };

/**
 * Writes into another app's table that exist today. This list may only shrink: move the write behind the owner's
 * service (or an event the owner handles) and delete the entry. A new entry needs the same review as a new
 * dependency between apps.
 */
export const CROSS_OWNER_WRITES: readonly CrossOwnerWrite[] = [
  {
    folder: 'common/pdf',
    tables: [
      'GoodsIssueHeader', 'GoodsReceiptHeader', 'InvoiceHeader', 'PaymentReceipt', 'PurchaseOrderHeader',
      'SalesOrderHeader', 'SalesQuotationHeader', 'SupplierBillHeader', 'SupplierPayment', 'SupplierReturn',
    ],
    why: 'records the generated PDF on the document it was made for',
  },
  { folder: 'common/utils', tables: ['Customer', 'Supplier'], why: 'the walk-in customer and the one-off supplier, created on first use' },
  { folder: 'common/utils', tables: ['Shop'], why: 'attaches a store created without a company to the company of its creator' },
  { folder: 'common/workflow-engine', tables: ['IntegrationLink', 'IntegrationSync'], why: 'connectors record what they synced' },
  { folder: 'modules/accounting', tables: ['Customer', 'Supplier'], why: 'marks a party as a company of the same group (consolidation)' },
  { folder: 'modules/accounting', tables: ['EinvoiceDocument'], why: 'queues the e-invoice request in the transaction that posts the invoice' },
  { folder: 'modules/accounting', tables: ['TaxTemplateItem', 'TdsSection'], why: 'merging two ledger accounts repoints the tax masters that name the old one' },
  { folder: 'modules/compliance', tables: ['Shop'], why: 'sets the GST registration a store sells under' },
  { folder: 'modules/integrations', tables: ['Customer'], why: 'an imported online order creates its customer' },
  { folder: 'modules/notifications', tables: ['DeviceRegistration'], why: 'clears push tokens the push service reports as gone' },
  { folder: 'modules/platform-lifecycle', tables: ['Company'], why: 'an operator action on a workspace (suspend, reactivate, change plan, extend the trial) changes its company row' },
  { folder: 'modules/platform-notifications', tables: ['EmailDeliveryLog'], why: 'records an operator email it sent, so the same one is not sent twice' },
  { folder: 'modules/shops', tables: ['StorageLocation'], why: 'a new store gets its main storage location' },
];

/** The general ledger. Other apps ask the accounting module for figures; they do not read these tables. */
export const LEDGER_TABLES = [
  'GlVoucher', 'GlEntry', 'GlEntryDimension', 'GlBalanceSnapshot', 'GlSnapshotWatermark', 'JournalEntry', 'JournalEntryItem',
] as const;

export type LedgerRead = { file: string; tables: readonly string[]; why: string };

/** Ledger reads outside `modules/accounting` that exist today. This list may only shrink. */
export const LEDGER_READS_OUTSIDE_ACCOUNTING: readonly LedgerRead[] = [
  { file: 'modules/auth/auth.service.ts', tables: ['JournalEntry'], why: 'separation of duties: who posted the journal entries of the last 90 days' },
  { file: 'modules/billing/subscription.service.ts', tables: ['JournalEntry'], why: 'counts manual journals against the plan limit' },
  { file: 'modules/compliance/imports/bills-of-entry.service.ts', tables: ['GlVoucher'], why: 'shows the voucher a bill of entry posted' },
  { file: 'modules/compliance/tds/tds-challans.service.ts', tables: ['GlVoucher'], why: 'shows the voucher a TDS challan posted' },
  { file: 'modules/compliance/tds/tds.service.ts', tables: ['GlEntry'], why: 'TDS payable: opening balance and movement of the TDS accounts' },
];
