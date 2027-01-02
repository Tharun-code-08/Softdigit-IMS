import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { PATH_METADATA } from '@nestjs/common/constants';
import { isModuleKey } from './module-registry';
import { ALSO_REQUIRES_MODULES_KEY, REQUIRES_MODULE_KEY } from './requires-module.decorator';

/**
 * Controllers that are deliberately not tied to a tenant module. Anything else
 * must declare @RequiresModule, so a new business controller cannot ship
 * without ModuleEnabledGuard covering it.
 */
const EXEMPT: Record<string, string> = {
  // Identity, billing, platform and personal routes (spec §9.1).
  AuthController: 'sign-in and session',
  PublicBookingController: 'no sign-in: the service checks that the page is open and the company has the CRM and the feature on',
  PublicCalendarController: 'no sign-in: the secret address is one person’s; the service checks that the company has the CRM and the feature on',
  PublicChatController: 'no sign-in: the service checks that the chat box is open and the company has the CRM and the feature on',
  PublicMailStopController: 'no sign-in: the signed link is one person’s, and a stop is taken whatever the company has switched on',
  PublicFeedbackController: 'no sign-in: the link is one customer’s; the service checks that the company has the CRM and the feature on',
  PublicFormsController: 'no sign-in: the service checks that the form is open and the company has the CRM on',
  PublicMarketplacesController: 'no sign-in: the address holds a secret; the service checks that the company has the CRM and the feature on',
  PublicMetaController: 'no sign-in: a signed call from Meta; the service checks that the Page’s company has the CRM on',
  GoogleOnboardingController: 'public sign-up before a company exists',
  StepUpController: 'sign-in security: confirming it is you on the phone (mobile A10)',
  RestoreKeyController: 'sign-in on a new phone: a key made for a sign-in, and the sign-in it opens again',
  HrAccessController: 'sign-in security: opening the HR pages with a code, which must work when they are locked',
  EmailChangeController: 'the person\'s own sign-in email (identity, no business module)',
  EmailPreferencesController: "the person's own email choices and the unsubscribe link (no business module)",
  WelcomeController: 'first-run plan choice before a company exists (no modules to gate yet)',
  UsersController: 'user admin and /users/me',
  SupportSessionController: 'support access review must stay reachable, like user admin',
  SavesController: "what the caller's own saves made; the ids only, whatever module they belong to",
  ComplianceController: 'needs e-way bills or GST & TDS (either); the service checks both and refuses when neither is on',
  FinanceOverviewController: 'one overview across invoices, bills, payments and accounting; each part is shown only when its own module is on',
  DeviceRegistrationController: 'personal devices',
  BillingController: 'subscription billing must stay reachable',
  BillingWebhookController: 'payment provider webhook',
  SesEventsController: 'mail provider webhook (delivery events)',
  MailInboundController: 'mail provider webhook (received mail)',
  PlatformWorkspaceMailController: 'platform admin (workspace mail addresses)',
  PlatformEmailPreviewsController: 'platform admin (email design previews)',
  PlatformEmailSuppressionsController: 'platform admin (platform mail suppression list)',
  PlatformEmailDeliveriesController: 'platform admin (email delivery log)',
  PlatformNoReplyMailController: 'platform admin (no-reply mail log and the people it reaches)',
  PlatformOpsController: 'platform admin (System Operations: health, queues, alerts)',
  PlatformSecurityController: 'platform admin (Security Center)',
  PlatformIncidentsController: 'platform admin (incidents)',
  PlatformMaintenanceController: 'platform admin (maintenance windows)',
  StatusNoticesController: 'every signed-in person: service notices for their own workspace',
  PlatformSubscriptionsController: 'platform admin',
  PlatformCouponsController: 'platform admin (subscription coupons)',
  PlatformFeatureGrantsController: 'platform admin (plans and per-shop feature grants)',
  PlatformMonitoringController: 'platform admin (on-call paging, schedules, releases and backups)',
  AppVersionsController: 'public (minimum app versions, read before sign-in)',
  PlatformMoneyController: 'platform admin (refunds, credit notes, paid period, invoice register)',
  PlatformStepUpController: 'platform admin (step-up codes before money and account changes)',
  PlatformLeadsController: 'platform admin (sales leads)',
  PlatformPhoneRequestsController: 'platform admin (a mobile number on a second account)',
  AccountDeletionController: 'the person\'s own account (no business module)',
  PublicAccountDeletionController: 'no sign-in: asking for an account to be deleted, proved by an emailed link',
  PlatformAccountDeletionsController: 'platform admin (account deletion requests)',
  PlatformMarketingController: 'platform admin (marketing campaigns)',
  PublicLeadsController: 'public Talk-to-us form, no workspace',
  PublicPlansController: 'public plan catalogue, no workspace',
  PlatformPlanOverrideController: 'platform admin (Enterprise limits and bank-transfer payments)',
  PlatformPricingSwitchoverController: 'platform admin (one-time steps for the 2027 prices)',
  PlatformNotificationController: 'platform admin',
  PlatformSupportController: 'platform admin (support inbox)',
  PlatformOverviewController: 'platform admin (overview, tenant 360, audit trail)',
  PlatformLifecycleController: 'platform admin (tenant lifecycle and billing)',
  PlatformUsersController: 'platform admin (user directory, account recovery, support access)',
  PlatformAiController: 'platform admin (AI Command Center: usage, budgets, emergency stop, tenant AI controls)',
  SupportChatController: "the caller's own support conversation (help for any module, gated by the support-chat flag)",
  ConfigAdminController: 'platform admin (tenant config)',
  PlatformFeatureFlagsController: 'platform admin (tenant feature flags)',
  PlatformFeatureRegistryController: 'platform admin (feature flag registry and emergency off switch)',
  PlatformCustomFieldsController: 'platform admin (tenant custom fields)',
  PlatformCrmSetupController: 'platform admin (CRM setup of a tenant)',
  PlatformCrmDraftController: 'platform admin (an automation the AI draws for a tenant; it saves nothing)',
  PlatformWorkflowsController: 'platform admin (tenant workflows)',
  PlatformPoliciesController: 'platform admin (tenant policy rules)',
  PlatformPolicyVocabularyController: 'platform admin (policy vocabulary)',
  PlatformTemplatesController: 'platform admin (config templates)',
  PlatformConfigCompatibilityController: 'platform admin (config compatibility report)',
  HrAppController: 'HR phone app: who is signed in and their companies; each part of the app is on only when its own module is',
  MeConfigController: 'the user\'s own resolved config and preferences',
  PhoneNumberController: 'the person\'s own mobile number (a sign-in identity, no business module)',
  ExtensionRuntimeController: 'tenant extensions name their own required modules; ExtensionRuntimeService refuses one while any is unavailable',
  // Infrastructure.
  HealthController: 'health checks',
  MetricsController: 'metrics scrape',
  TenantUsageController: 'quota and usage controls must stay reachable when tenant business modules are disabled',
  OperatorUsageController: 'platform aggregate monitoring and quota administration, guarded by PlatformAdminGuard',
  QueueMetricsController: 'queue metrics',
  PdfHealthController: 'PDF renderer health',
  WorkflowEngineController: 'engine shared by every workflow-enabled module',
  DispatchWebhookController: 'workflow webhook ingress',
  PostalCodesController: 'reference data lookup',
  // Cross-module tools: they serve several modules' data at once.
  AuditController: 'audit log across modules',
  BackupController: 'data portability must stay reachable',
  ExportController: 'exports across modules',
  DocumentsController: 'PDF documents across modules',
  WhatsAppDocumentsController: 'WhatsApp sends of documents across modules, like DocumentsController; each checks the document’s own access',
  DocumentDesignController: 'PDF designs across document kinds, like DocumentsController; DocumentDesignService requires a tenant administrator',
  FormStudioController: 'form designs for any customisable module (owner/admin); FormStudioService checks the module supports visual forms',
  AlertsController: 'stock alerts across modules',
  InventoryLotsController: 'lot data used by receipts, issues and reports',
  InventoryHealthController: 'inventory checks across modules',
  StockRepostsController: 'stock revaluation after any earlier-dated movement (receipts, issues, transfers, returns), with or without accounting',
  DamagedStockController: 'no registry module yet',
  DamagedStockCommentsController: 'comments on damage reports, which belong to no module',
  // Tenant onboarding (E21) configures the modules, so it must stay reachable whatever they are set to.
  OnboardingController: 'tenant setup that turns modules on and off',
  IndustryTemplateController: 'installs module configuration into the config draft, like onboarding (owner/admin)',
  DataImportController: 'imports across modules; DataImportService checks each import domain\'s module',
  OpeningBalancesController: 'opening balances across customers, suppliers, cash and bank',
  // WhatsApp assistant has its own settings and plan gate.
  WhatsAppWebhookController: 'provider webhook',
  FlowEndpointController: 'provider webhook (WhatsApp Flow data endpoint)',
  LinkController: 'WhatsApp account link',
  AiSettingsController: 'assistant settings',
  DeliveryReconcileController: 'delivery reconciliation ops across modules',
  AssistantController: 'in-app assistant: read-only tools filtered by the user permissions, like the WhatsApp assistant',
  AssistantChatsController: "the in-app assistant's saved chats: each person's own, under the same rules as AssistantController",
  AssistantFeedbackController: "thumbs up or down on the person's own assistant replies, under the same rules as AssistantController",
  PlatformAssistantFeedbackController: 'platform admin (assistant feedback totals)',
  PlatformAiAllowanceController: 'platform admin (tenant AI allowance and top-ups)',
  PlatformWhatsAppSenderController: 'platform admin (which WhatsApp account a tenant sends documents from)',
  PlatformBusinessTemplateController: 'platform admin (the industry template a tenant runs on; tenants cannot change it)',
  SecretVaultController: 'integration credentials must stay manageable, like billing',
  ConnectionsController: 'integration connections must stay manageable, like billing',
  ConnectorExecutionsController: 'what integrations did must stay readable, like the connections',
  IntegrationSyncsController: 'integration syncs must stay manageable, like the connections',
  IntegrationVersionsController: 'what the integration hub speaks must stay readable, like the connections',
  // Public token portals have no tenant user. Their services check the module
  // with ModuleAccessService, using the company the link token belongs to.
  SupplierPortalController: 'public portal; SupplierPortalService checks supplier-portal',
  QuotationPortalController: 'public portal; QuotationPortalService checks sales-quotations',
};

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

function controllers(): { name: string; file: string; module: unknown; also: unknown }[] {
  const src = join(__dirname, '..', '..');
  return controllerFiles(src).flatMap((file) =>
    Object.values(require(file) as Record<string, unknown>)
      .filter((value): value is new (...args: never[]) => unknown => typeof value === 'function')
      .filter((cls) => Reflect.getMetadata(PATH_METADATA, cls) !== undefined)
      .map((cls) => ({
        name: cls.name,
        file: relative(src, file),
        module: Reflect.getMetadata(REQUIRES_MODULE_KEY, cls) as unknown,
        also: Reflect.getMetadata(ALSO_REQUIRES_MODULES_KEY, cls) as unknown,
      })),
  );
}

describe('@RequiresModule route table', () => {
  const all = controllers();

  it('finds the app controllers', () => {
    expect(all.length).toBeGreaterThan(40);
  });

  it('every business controller declares a valid @RequiresModule', () => {
    const missing = all.filter((c) => c.module === undefined && !(c.name in EXEMPT)).map((c) => c.file);
    expect(missing).toEqual([]);
    const invalid = all.filter((c) => c.module !== undefined && !isModuleKey(String(c.module))).map((c) => c.file);
    expect(invalid).toEqual([]);
  });

  it('puts GST and TDS in the compliance module, and only TDS needs the books as well', () => {
    const names = (list: typeof all) => list.map((c) => c.name).sort();
    expect(names(all.filter((c) => c.module === 'compliance'))).toEqual([
      'BillsOfEntryController',
      'EinvoicesController',
      'GstLutsController',
      'GstPortalController',
      'GstRegistersController',
      'Gstr2bController',
      'Gstr3bFilingsController',
      'TaxController',
      'TdsChallansController',
      'TdsController',
    ]);
    // A second module is named only where a page needs two switched on; it must be a real, different module.
    const withMore = all.filter((c) => c.also !== undefined);
    expect(withMore.map((c) => ({ name: c.name, module: c.module, also: c.also })).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'TdsChallansController', module: 'compliance', also: ['accounting'] },
      { name: 'TdsController', module: 'compliance', also: ['accounting'] },
    ]);
    for (const c of withMore) for (const key of c.also as string[]) expect({ file: c.file, valid: isModuleKey(key) && key !== c.module }).toEqual({ file: c.file, valid: true });
  });

  it('leaves what document forms ask about TDS with the books alone', () => {
    // A handler's own @RequiresModule replaces its controller's. Among the Compliance controllers only these two do so:
    // the supplier form lists the TDS sections and a payment entry previews its deduction, with GST & TDS on or off.
    const own = all
      .filter((c) => c.module === 'compliance')
      .flatMap((c) => {
        const cls = Object.values(require(join(__dirname, '..', '..', c.file)) as Record<string, unknown>).find((v) => typeof v === 'function' && v.name === c.name) as { prototype: Record<string, unknown> };
        return Object.getOwnPropertyNames(cls.prototype)
          .filter((name) => name !== 'constructor' && typeof cls.prototype[name] === 'function')
          .map((name) => ({ route: `${c.name}.${name}`, module: Reflect.getMetadata(REQUIRES_MODULE_KEY, cls.prototype[name] as object) as unknown, also: Reflect.getMetadata(ALSO_REQUIRES_MODULES_KEY, cls.prototype[name] as object) as unknown }))
          .filter((h) => h.module !== undefined);
      });
    expect(own.sort((a, b) => a.route.localeCompare(b.route))).toEqual([
      { route: 'TdsController.overview', module: 'accounting', also: undefined },
      { route: 'TdsController.preview', module: 'accounting', also: undefined },
    ]);
  });

  it('exempt controllers do not also declare a module, and every exemption still exists', () => {
    const names = new Set(all.map((c) => c.name));
    expect(Object.keys(EXEMPT).filter((name) => !names.has(name))).toEqual([]);
    expect(all.filter((c) => c.name in EXEMPT && c.module !== undefined).map((c) => c.name)).toEqual([]);
  });
});
