import { CompanySuspensionGuard } from './common/guards/company-suspension.guard';
import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TenantRlsInterceptor } from './common/tenant/tenant-rls.interceptor';
import { PlatformAuditOutcomeInterceptor } from './modules/platform/platform-audit-outcome.interceptor';
import { StepUpGuard } from './common/auth/step-up';
import { ModuleEnabledGuard } from './common/config/module-enabled.guard';
import { CustomFieldsInterceptor } from './common/config/custom-fields.interceptor';
import { ModuleFieldsInterceptor } from './common/config/module-fields.interceptor';
import { WarningsHeaderInterceptor } from './common/interceptors/warnings-header.interceptor';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { CacheModule } from './common/cache/cache.module';
import { OpsSignalsModule } from './common/ops-signals/ops-signals.module';
import { REDIS_CLIENT } from './common/cache/redis.provider';
import { namedThrottlers } from './common/throttler/named-throttlers';
import { ThrottlerRedisStorage } from './common/throttler/throttler-redis.storage';
import type Redis from 'ioredis';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { envValidationSchema } from './config/env.validation';
import { resolveEnvFilePaths } from './config/resolve-env-files';
import { AppVersionGuard } from './common/guards/app-version.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { OnboardingAccessGuard } from './common/guards/onboarding-access.guard';
import { StaffAccessGuard } from './common/guards/staff-access.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { PrismaModule } from './prisma/prisma.module';
import { SecurityEventsModule } from './common/security/security-events.service';
import { DataRetentionModule } from './common/retention/data-retention.service';
import { SecurityThrottlerGuard } from './common/security/security-throttler.guard';
import { AuthModule } from './modules/auth/auth.module';
import { WelcomeModule } from './modules/welcome/welcome.module';
import { ShopsModule } from './modules/shops/shops.module';
import { ProductsModule } from './modules/products/products.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { CrmGroupsModule } from './modules/crm-groups/crm-groups.module';
import { CrmAiModule } from './modules/crm-ai/crm-ai.module';
import { CrmModule } from './modules/crm/crm.module';
import { PartyBookModule } from './modules/party-book/party-book.module';
import { StockModule } from './modules/stock/stock.module';
import { GoodsReceiptsModule } from './modules/goods-receipts/goods-receipts.module';
import { GoodsIssuesModule } from './modules/goods-issues/goods-issues.module';
import { DamagedStockModule } from './modules/damaged-stock/damaged-stock.module';
import { StockTransfersModule } from './modules/stock-transfers/stock-transfers.module';
import { PurchaseOrdersModule } from './modules/purchase-orders/purchase-orders.module';
import { ReportsModule } from './modules/reports/reports.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { UsersModule } from './modules/users/users.module';
import { ExportModule } from './modules/export/export.module';
import { AuditModule } from './modules/audit/audit.module';
import { SecretVaultModule } from './modules/secret-vault/secret-vault.module';
import { ApiAccessModule } from './modules/api-access/api-access.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { ShopifyOrdersModule } from './modules/integrations/shopify/shopify-orders.module';
import { WooCommerceOrdersModule } from './modules/integrations/woocommerce/woocommerce-orders.module';
import { RazorpayPaymentsModule } from './modules/integrations/razorpay/razorpay-payments.module';
import { GoogleSheetsModule } from './modules/integrations/google-sheets/google-sheets.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { StorageLocationsModule } from './modules/storage-locations/storage-locations.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { RfqsModule } from './modules/rfqs/rfqs.module';
import { QuotationsModule } from './modules/quotations/quotations.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { CustomersModule } from './modules/customers/customers.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { StaffLoginsModule } from './modules/staff-logins/staff-logins.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { HrAppModule } from './modules/hr-app/hr-app.module';
import { EmployeeImportModule } from './modules/employee-import/employee-import.module';
import { HrDocumentsModule } from './modules/hr-documents/hr-documents.module';
import { HrHomeModule } from './modules/hr-home/home.module';
import { HrJobModule } from './modules/hr-job/hr-job.module';
import { HrLeaveModule } from './modules/hr-leave/hr-leave.module';
import { HrMonthsModule } from './modules/hr-months/hr-months.module';
import { HrNoticeModule } from './modules/hr-notice/hr-notice.module';
import { HrMessagesModule } from './modules/hr-messages/hr-messages.module';
import { HrOwnerAlertsModule } from './modules/hr-owner-alerts/hr-owner-alerts.module';
import { HrRolesModule } from './modules/hr-roles/hr-roles.module';
import { HrSetupModule } from './modules/hr-setup/hr-setup.module';
import { HrSettingsModule } from './modules/hr-settings/hr-settings.module';
import { SetupListModule } from './modules/hr-setup-list/setup-list.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { PayslipsModule } from './modules/payroll/payslips/payslips.module';
import { SalesOrdersModule } from './modules/sales-orders/sales-orders.module';
import { SalesQuotationsModule } from './modules/sales-quotations/sales-quotations.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { SupplierBillsModule } from './modules/supplier-bills/supplier-bills.module';
import { SupplierPaymentsModule } from './modules/supplier-payments/supplier-payments.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { SupplierPortalModule } from './modules/supplier-portal/supplier-portal.module';
import { QuotationPortalModule } from './modules/quotation-portal/quotation-portal.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { WorkflowEngineModule } from './common/workflow-engine/workflow-engine.module';
import { HrDoorGuard } from './common/auth/hr-door.guard';
import { HrOfficeModule } from './common/auth/hr-office.module';
import { DunningModule } from './modules/dunning/dunning.module';
import { DeviceRegistrationModule } from './modules/device-registration/device-registration.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AccountingModule } from './modules/accounting/accounting.module';
import { LedgerPortModule } from './modules/accounting/posting/ledger-port.module';
import { EwayBillsModule } from './modules/eway-bills/eway-bills.module';
import { QueuesModule } from './common/queues/queues.module';
import { QueueModule } from './common/queue/queue.module';
import { UploadModule } from './common/upload/upload.module';
import { ObservabilityModule } from './common/observability/observability.module';
import { TenantUsageGuard } from './common/observability/tenant-usage.guard';
import { MetricsMiddleware } from './common/observability/metrics.middleware';
import { TenantConfigModule } from './common/config/config.module';
import { ConfigAdminModule } from './modules/config-admin/config-admin.module';
import { MeConfigModule } from './modules/me-config/me-config.module';
import { PlatformNotificationsModule } from './modules/platform-notifications/platform-notifications.module';
import { ExtensionsModule } from './modules/extensions/extensions.module';
import { FxModule } from './modules/fx/fx.module';
import { MailModule } from './common/mail/mail.module';
import { MailInboxModule } from './modules/mail-inbox/mail-inbox.module';
import { WhatsAppBusinessModule } from './modules/whatsapp-business/whatsapp-business.module';
import { WhatsAppIntakeModule } from './modules/whatsapp-intake/whatsapp-intake.module';
import { BillingModule } from './modules/billing/billing.module';
import { SubscriptionWriteGuard } from './modules/billing/guards/subscription-write.guard';
import { PlanFeatureGuard } from './modules/billing/guards/plan-feature.guard';
import { PostalCodesModule } from './modules/postal-codes/postal-codes.module';
import { BackupModule } from './modules/backup/backup.module';
import { JobHealthModule } from './modules/job-health/job-health.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { FinanceOverviewModule } from './modules/finance-overview/finance-overview.module';
import { WarehouseModule } from './modules/warehouse/warehouse.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { AgentPlatformModule } from './modules/agent-platform/agent-platform.module';
import { SupportChatModule } from './modules/support-chat/support-chat.module';
import { PlatformOverviewModule } from './modules/platform-overview/platform-overview.module';
import { PlatformLifecycleModule } from './modules/platform-lifecycle/platform-lifecycle.module';
import { PlatformUsersModule } from './modules/platform-users/platform-users.module';
import { PlatformAiModule } from './modules/platform-ai/platform-ai.module';
import { PlatformOpsModule } from './modules/platform-ops/platform-ops.module';
import { PlatformSecurityModule } from './modules/platform-security/platform-security.module';
import { PlatformIncidentsModule } from './modules/platform-incidents/platform-incidents.module';
import { PlatformModule } from './modules/platform/platform.module';
import { PlatformCouponsModule } from './modules/coupons/platform-coupons.module';
import { PlatformLeadsModule } from './modules/platform-leads/platform-leads.module';
import { PlatformMarketingModule } from './modules/platform-marketing/platform-marketing.module';
import { StatementsModule } from './modules/statements/statements.module';
import { EmailActivityModule } from './modules/email-activity/email-activity.module';
import { StoreClosingModule } from './modules/store-closing/store-closing.module';
import { StocktakeModule } from './modules/stocktake/stocktake.module';
import { PosModule } from './modules/pos/pos.module';
import { UnitsModule } from './modules/units/units.module';
import { VariantsModule } from './modules/variants/variants.module';
import { MaterialRequestsModule } from './modules/material-requests/material-requests.module';
import { RecordCommentsModule } from './modules/record-comments/record-comments.module';
import { LandedCostModule } from './modules/landed-cost/landed-cost.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { SerialsModule } from './modules/serials/serials.module';
import { SupportAccessModule } from './modules/support-access/support-access.module';
import { EmailPreferencesModule } from './modules/email-preferences/email-preferences.module';
import { RegionalSettingsModule } from './modules/regional-settings/regional-settings.module';
import { DataImportModule } from './modules/data-import/data-import.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { OpeningBalancesModule } from './modules/opening-balances/opening-balances.module';
import { SupportSessionGuard } from './modules/support-access/support-session.guard';
import { SupportSessionAuditInterceptor } from './modules/support-access/support-session-audit.interceptor';
import { redisConnectionOptions } from './common/cache/redis-connection';
import { SavesModule } from './modules/saves/saves.module';

const envFileCandidates = resolveEnvFilePaths(__dirname);

@Module({
  imports: [
    CacheModule,
    OpsSignalsModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: envFileCandidates.length > 0 ? envFileCandidates : ['.env'],
      validationSchema: envValidationSchema,
    }),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_SECRET') ?? process.env.JWT_SECRET;
        if (!secret?.trim()) {
          throw new Error(
            'JWT_SECRET is missing. Ensure apps/api/.env exists and restart the API (see retail-ims/README).',
          );
        }
        return {
          secret,
          signOptions: {
            expiresIn: config.get<string>('JWT_ACCESS_EXPIRES', '15m') as
              | `${number}m`
              | `${number}d`
              | `${number}h`,
          },
        };
      },
    }),
    BullModule.forRootAsync({
      // Install tenant/correlation instrumentation before Bull binds process().
      extraOptions: { manualRegistration: true },
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        // Every registerQueue queue: the same Redis, database and credentials as the cache and QueueService.
        connection: redisConnectionOptions(config),
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      }),
    }),
    ThrottlerModule.forRootAsync({
      imports: [CacheModule],
      inject: [ConfigService, REDIS_CLIENT],
      useFactory: (config: ConfigService, redis: Redis) => ({
        storage: new ThrottlerRedisStorage(redis),
        throttlers: namedThrottlers(config),
      }),
    }),
    PrismaModule,
    SecurityEventsModule,
    DataRetentionModule,
    MailModule,
    MailInboxModule,
    WhatsAppBusinessModule,
    WhatsAppIntakeModule,
    BillingModule,
    PostalCodesModule,
    QueuesModule,
    QueueModule,
    UploadModule,
    ObservabilityModule,
    TenantConfigModule,
    ConfigAdminModule,
    MeConfigModule,
    // AppVersionGuard reads the phone app's minimum version from here.
    PlatformNotificationsModule,
    ExtensionsModule,
    FxModule,
    AuditModule,
    SecretVaultModule,
    ApiAccessModule,
    IntegrationsModule,
    ShopifyOrdersModule,
    WooCommerceOrdersModule,
    RazorpayPaymentsModule,
    GoogleSheetsModule,
    StockModule,
    AuthModule,
    WelcomeModule,
    ShopsModule,
    ProductsModule,
    PricingModule,
    CrmGroupsModule,
    CrmModule,
    CrmAiModule,
    PartyBookModule,
    GoodsReceiptsModule,
    GoodsIssuesModule,
    DamagedStockModule,
    StockTransfersModule,
    PurchaseOrdersModule,
    ReportsModule,
    DashboardModule,
    UsersModule,
    ExportModule,
    CompaniesModule,
    StorageLocationsModule,
    SuppliersModule,
    RfqsModule,
    QuotationsModule,
    ContractsModule,
    CustomersModule,
    EmployeesModule,
    EmployeeImportModule,
    HrDocumentsModule,
    HrJobModule,
    HrLeaveModule,
    HrMonthsModule,
    StaffLoginsModule,
    HrAppModule,
    HrRolesModule,
    HrSetupModule,
    HrSettingsModule,
    SetupListModule,
    HrHomeModule,
    AttendanceModule,
    HrNoticeModule,
    HrOwnerAlertsModule,
    HrMessagesModule,
    PayrollModule,
    PayslipsModule,
    SalesOrdersModule,
    SalesQuotationsModule,
    InvoicesModule,
    PaymentsModule,
    SupplierBillsModule,
    SupplierPaymentsModule,
    ReturnsModule,
    AlertsModule,
    SupplierPortalModule,
    QuotationPortalModule,
    NotificationsModule,
    WorkflowEngineModule,
    HrOfficeModule,
    DunningModule,
    DeviceRegistrationModule,
    ApprovalsModule,
    AccountingModule,
    LedgerPortModule,
    EwayBillsModule,
    HealthModule,
    BackupModule,
    JobHealthModule,
    ComplianceModule,
    FinanceOverviewModule,
    WarehouseModule,
    DocumentsModule,
    AgentPlatformModule,
    SupportChatModule,
    PlatformOverviewModule,
    PlatformLifecycleModule,
    PlatformUsersModule,
    PlatformAiModule,
    PlatformOpsModule,
    PlatformSecurityModule,
    PlatformIncidentsModule,
    PlatformModule,
    PlatformCouponsModule,
    PlatformLeadsModule,
    PlatformMarketingModule,
    StatementsModule,
    EmailActivityModule,
    StoreClosingModule,
    StocktakeModule,
    PosModule,
    UnitsModule,
    VariantsModule,
    MaterialRequestsModule,
    RecordCommentsModule,
    LandedCostModule,
    DispatchModule,
    SerialsModule,
    SupportAccessModule,
    EmailPreferencesModule,
    RegionalSettingsModule,
    OpeningBalancesModule,
    DataImportModule,
    OnboardingModule,
    SavesModule,
  ],
  providers: [
    // The throttler, recording each refusal (429) as a security event.
    { provide: APP_GUARD, useClass: SecurityThrottlerGuard },
    // Before auth: a phone app that is too old hears that it must update, also when its sign-in has ended.
    { provide: APP_GUARD, useClass: AppVersionGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Right after auth: a user who has not finished onboarding only reaches the routes for their stage.
    { provide: APP_GUARD, useClass: OnboardingAccessGuard },
    // Staff logins (role STAFF) reach only public routes and routes marked @AllowStaff.
    { provide: APP_GUARD, useClass: StaffAccessGuard },
    // Phone-app sessions confirm sensitive actions with a step-up pass (mobile A10); others pass through.
    { provide: APP_GUARD, useClass: StepUpGuard },
    { provide: APP_GUARD, useClass: TenantUsageGuard },
    { provide: APP_GUARD, useClass: SupportSessionGuard },
    // After support access is resolved: a workspace a platform admin suspended is closed to everyone else.
    { provide: APP_GUARD, useClass: CompanySuspensionGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // The HR pages, in a company with an HR role: two-step, the 30-minute lock and the fresh code.
    { provide: APP_GUARD, useClass: HrDoorGuard },
    // Runs after auth so req.user is known; expired plans become read-only.
    { provide: APP_GUARD, useClass: SubscriptionWriteGuard },
    // Then the plan tier: writes to plan-gated modules (registry planGate) need a plan that includes them.
    { provide: APP_GUARD, useClass: PlanFeatureGuard },
    // Runs after the plan check; refuses modules the company's config has disabled.
    { provide: APP_GUARD, useClass: ModuleEnabledGuard },
    // Records platform changes that failed or were refused inside the handler (release 8).
    { provide: APP_INTERCEPTOR, useClass: PlatformAuditOutcomeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TenantRlsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SupportSessionAuditInterceptor },
    // After TenantRlsInterceptor: applies company field config (mandatory/hidden) to opted-in controllers.
    { provide: APP_INTERCEPTOR, useClass: ModuleFieldsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: CustomFieldsInterceptor },
    // Warnings about what went through anyway (an expense over a budget set to warn) go back in the X-Warnings header.
    { provide: APP_INTERCEPTOR, useClass: WarningsHeaderInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Named wildcard: path-to-regexp v8 rejects a bare '*' (the braces keep it optional).
    consumer.apply(RequestIdMiddleware, MetricsMiddleware).forRoutes('{*path}');
  }
}
