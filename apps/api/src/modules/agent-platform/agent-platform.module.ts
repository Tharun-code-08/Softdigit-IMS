import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingModule } from '../accounting/accounting.module';
import { BarcodesModule } from '../barcodes/barcodes.module';
import { CrmModule } from '../crm/crm.module';
import { CustomersModule } from '../customers/customers.module';
import { DamagedStockModule } from '../damaged-stock/damaged-stock.module';
import { GoodsIssuesModule } from '../goods-issues/goods-issues.module';
import { GoodsReceiptsModule } from '../goods-receipts/goods-receipts.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { ProductsModule } from '../products/products.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { ReportsModule } from '../reports/reports.module';
import { SalesOrdersModule } from '../sales-orders/sales-orders.module';
import { SalesQuotationsModule } from '../sales-quotations/sales-quotations.module';
import { StocktakeModule } from '../stocktake/stocktake.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { ReturnsModule } from '../returns/returns.module';
import { NoteDocumentsService } from './reading/note-documents.service';
import { ReadingProgressService } from './reading/reading-progress.service';
import { TenantConfigModule } from '@/common/config/config.module';
import { ShopsModule } from '../shops/shops.module';
import { StorageLocationsModule } from '../storage-locations/storage-locations.module';
import { StockTransfersModule } from '../stock-transfers/stock-transfers.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { AiOrchestratorService } from './ai/ai-orchestrator.service';
import type { AiProvider } from './ai/provider/ai-provider.interface';
import { selectAiProvider, selectVisionProvider, type VisionAi } from './ai/provider/ai-provider.factory';
import { AI_PROVIDER, AI_VISION } from './ai/provider/ai-provider.token';
import { BedrockProvider } from './ai/provider/bedrock.provider';
import { BedrockConverseProvider } from './ai/provider/bedrock-converse.provider';
import { DeepSeekProvider } from './ai/provider/deepseek.provider';
import { StorageModule } from '@/common/storage/storage.module';
import { AnthropicProvider } from './ai/provider/anthropic.provider';
import { ReadToolsService } from './ai/tools/read/read-tools.service';
import { RecordFinderService } from './ai/tools/read/record-finder.service';
import { RecordReadToolsService } from './ai/tools/read/record-read-tools.service';
import { RecordSourcesService } from './ai/tools/read/record-sources.service';
import { ShopRefService } from './ai/tools/shop-ref.service';
import { CrmReadToolsService } from './ai/tools/read/crm-read-tools.service';
import { ReportReadToolsService } from './ai/tools/read/report-read-tools.service';
import { CatalogWriteToolsService } from './ai/tools/write/catalog-write-tools.service';
import { GoodsReceiptWriteToolsService } from './ai/tools/write/goods-receipt-write-tools.service';
import { GoodsIssueWriteToolsService } from './ai/tools/write/goods-issue-write-tools.service';
import { InventoryWriteToolsService } from './ai/tools/write/inventory-write-tools.service';
import { InvoiceWriteToolsService } from './ai/tools/write/invoice-write-tools.service';
import { PartnerWriteToolsService } from './ai/tools/write/partner-write-tools.service';
import { PartnerUpdateToolsService } from './ai/tools/write/partner-update-tools.service';
import { CollectionsWriteToolsService } from './ai/tools/write/collections-write-tools.service';
import { PaymentWriteToolsService } from './ai/tools/write/payment-write-tools.service';
import { PaymentsModule } from '../payments/payments.module';
import { SupplierPaymentsModule } from '../supplier-payments/supplier-payments.module';
import { SupplierBillsModule } from '../supplier-bills/supplier-bills.module';
import { BillingModule } from '../billing/billing.module';
import { PurchaseWriteToolsService } from './ai/tools/write/purchase-write-tools.service';
import { StockTransferWriteToolsService } from './ai/tools/write/stock-transfer-write-tools.service';
import { NotificationProcessor } from './notifications/notification.processor';
import { NotificationSchedulerService } from './notifications/notification-scheduler.service';
import { PlatformHealthService } from './ai/platform-health.service';
import { AiGuardrailsService } from './ai/usage/ai-guardrails.service';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { SalesWriteToolsService } from './ai/tools/write/sales-write-tools.service';
import { ToolRegistry } from './ai/tools/tool-registry';
import { AgentTaskService } from './tasks/agent-task.service';
import { TaskExecutorService } from './tasks/task-executor.service';
import { TaskFlowService } from './tasks/task-flow.service';
import { UsageLimitService } from './ai/usage/usage-limit.service';
import { UsageCommandService } from './ai/usage/usage-command.service';
import { ReadingService } from './reading/reading.service';
import { ReadingMatchService } from './reading/reading-match.service';
import { ReadingStoreService } from './reading/reading-store.service';
import { ReadingTurnService } from './reading/reading-turn.service';
import { ReadingDraftService } from './reading/reading-draft.service';
import { TypedReadingService } from './reading/typed-reading.service';
import { SpeechToTextService } from './voice/speech-to-text.service';
import { VoiceNoteService } from './voice/voice-note.service';
import { TextToSpeechService } from './voice/text-to-speech.service';
import { VoiceReplyService } from './voice/voice-reply.service';
import { VoiceQuestionService } from './voice/voice-question.service';
import { WhatsAppWebMessageService } from './assistant/whatsapp-web-message.service';
import { ListDraftChatService } from './reading/list-draft-chat.service';
import { DraftChoiceService } from './choices/draft-choice.service';
import { UserAllowanceService } from './ai/usage/user-allowance.service';
import { PlatformAiAllowanceController } from './ai/usage/platform-ai-allowance.controller';
import { PlatformAiAllowanceService } from './ai/usage/platform-ai-allowance.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { WhatsAppWebhookController } from './channels/whatsapp/whatsapp-webhook.controller';
import { FlowEndpointController } from './flows/endpoint/flow-endpoint.controller';
import { FlowEndpointService } from './flows/endpoint/flow-endpoint.service';
import { PurchaseOrderV2AnswerHandler } from './flows/purchase-order-v2/purchase-order-v2.answer';
import { PurchaseOrderV2FormService } from './flows/purchase-order-v2/purchase-order-v2.form.service';
import { PurchaseOrderFlowEndpoint } from './flows/purchase-order-v2/purchase-order-v2.endpoint';
import { SupplierReturnV2AnswerHandler } from './flows/supplier-return-v2/supplier-return-v2.answer';
import { SupplierReturnFlowEndpoint } from './flows/supplier-return-v2/supplier-return-v2.endpoint';
import { SupplierReturnV2FormService } from './flows/supplier-return-v2/supplier-return-v2.form.service';
import { GoodsIssueV2AnswerHandler } from './flows/goods-issue-v2/goods-issue-v2.answer';
import { GoodsIssueFlowEndpoint } from './flows/goods-issue-v2/goods-issue-v2.endpoint';
import { GoodsIssueV2FormService } from './flows/goods-issue-v2/goods-issue-v2.form.service';
import { AiSettingsController } from './settings/ai-settings.controller';
import { AssistantController } from './assistant/assistant.controller';
import { AssistantGuardService } from './assistant/assistant-guard';
import { AssistantFilesService } from './assistant/assistant-files.service';
import { InAppDraftsService } from './assistant/in-app-drafts.service';
import { DocumentAnswersService } from './assistant/document-answers.service';
import { DraftFieldRulesService } from './assistant/draft-field-rules.service';
import { AssistantFeedbackController, PlatformAssistantFeedbackController } from './assistant/assistant-feedback.controller';
import { AssistantFeedbackService } from './assistant/assistant-feedback.service';
import { ClamavScannerService } from '@/common/scanning/clamav-scanner.service';
import { AssistantChatsController } from './assistant/assistant-chats.controller';
import { AssistantChatsService } from './assistant/assistant-chats.service';
import { AssistantTurnService } from './assistant/assistant-turn.service';
import { AssistantNoticesService } from './assistant/assistant-notices.service';
import { KeptPapersService } from './assistant/kept-papers.service';
import { PaperPagesService } from './assistant/paper-pages.service';
import { PaperReadingService } from './assistant/paper-reading.service';
import { TurnRecoveryService } from './assistant/turn-recovery.service';
import { TurnStopService } from './assistant/turn-stop.service';
import { DataImportModule } from '../data-import/data-import.module';
import { CommonPdfModule } from '../../common/pdf/common-pdf.module';
import { WhatsAppAdapter } from './channels/whatsapp/whatsapp.adapter';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConversationProcessor } from './conversation/conversation.processor';
import { DeliveryReconcileController } from './ops/delivery-reconcile.controller';
import { DeliveryReconcileService } from './ops/delivery-reconcile.service';
import { ConversationService } from './conversation/conversation.service';
import { WhatsAppOutboxService } from './conversation/whatsapp-outbox.service';
import { READING_QUEUE, WhatsAppPhotoService } from './conversation/whatsapp-photos.service';
import { WhatsAppPhotoProcessor } from './conversation/whatsapp-photos.processor';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { IntentService } from './intent/intent.service';
import { DataShortcutsService } from './free-answers/data-shortcuts.service';
import { FreeAnswerLogService } from './free-answers/free-answer-log.service';
import { FreeAnswerService } from './free-answers/free-answer.service';
import { AnswerCacheService } from './free-answers/answer-cache.service';
import { EmbeddingService } from './free-answers/embedding.service';
import { AnswerPromotionService } from './free-answers/answer-promotion.service';
import { FreeAnswerControlsService } from './free-answers/free-answer-controls.service';
import { LinkController } from './link/link.controller';
import { LinkService } from './link/link.service';
import { AddProductFormService } from './flows/add-product-form.service';
import { AddProductAnswerHandler } from './flows/add-product-answer.handler';
import { EditProductAnswerHandler } from './flows/edit-product-answer.handler';
import { EditProductFormService } from './flows/edit-product-form.service';
import { FlowAnswerService } from './flows/flow-answer.service';
import { FlowFormRegistry } from './flows/flow-form';
import { CustomerReturnAnswerHandler, StockCountAnswerHandler, SupplierReturnAnswerHandler } from './flows/list-document-handlers';
import { ListDocumentFormService } from './flows/list-document-form.service';
import { StockTransferAnswerHandler } from './flows/stock-transfer-answer.handler';
import { StockTransferFormService } from './flows/stock-transfer-form.service';
import { WriteOffAnswerHandler } from './flows/write-off-answer.handler';
import { WriteOffFormService } from './flows/write-off-form.service';
import { FillDraftAnswerHandler } from './flows/fill-draft-answer.handler';
import { FillDraftFormService } from './flows/fill-draft-form.service';
import { InvoiceAnswerHandler } from './flows/invoice-answer.handler';
import { InvoiceFormService } from './flows/invoice-form.service';
import { PurchaseOrderAnswerHandler } from './flows/purchase-order-answer.handler';
import { ReceiveGoodsAnswerHandler } from './flows/receive-goods-answer.handler';
import { ReceiveGoodsFormService } from './flows/receive-goods-form.service';
import { PurchaseOrderFormService } from './flows/purchase-order-form.service';
import { SalesOrderAnswerHandler } from './flows/sales-order-answer.handler';
import { SalesOrderFormService } from './flows/sales-order-form.service';
import { FlowSessionCleanupService, FlowSessionService } from './flows/flow-session.service';
import { DocumentFinderService } from './menu/document-finder.service';
import { WhatsAppActivityService } from './insights/whatsapp-activity.service';
import { MenuService } from './menu/menu.service';
import { SalesMenuService } from './menu/sales-menu.service';
import { LinkTokenCleanupService } from './link/link-token-cleanup.service';
import { CacheModule } from '@/common/cache/cache.module';
import { AiSettingsService } from './settings/ai-settings.service';
import { NotificationPrefsService } from './notifications/notification-prefs.service';
import { NotificationCommandService } from './notifications/notification-command.service';
import { SummarizationService } from './ai/summarization.service';
import { OwedBillsService } from './ai/tools/owed-bills.service';
import { PartyFinderService } from './ai/tools/party-finder.service';
import { ProductFinderService } from './ai/tools/product-finder.service';
import { PastedDocumentService } from './reading/pasted-document.service';
import { LearnedNamesService } from './reading/learned-names.service';

/**
 * Agent Platform — conversational AI over messaging channels.
 * Phase 1: WhatsApp (Meta Cloud API) webhook + outbound queue, secure OTP
 * number linking, persisted conversations.
 * Phase 2: read-only AI assistant — intent rules, provider-agnostic AI layer
 * (DeepSeek first; the AI_PROVIDER env value picks the implementation behind
 * the DI token, so adding a provider = new class + one factory case),
 * declarative tool registry over existing ERP services, per-tenant
 * settings/flags/quotas, usage metering.
 * Phase 3: business automation — write tools draft an AgentTask (never
 * execute); the user's "approve" runs it through the ERP service with
 * idempotency, atomic state transitions, and audit (purchase orders, sales
 * orders, goods receipts, invoices, stock transfers). Scheduled notifications
 * (daily summary, low-stock alert, overdue-payment reminder) are opt-in via
 * AGENT_NOTIFICATIONS_ENABLED=true; cron times are configurable per env. The
 * schedules are registered at start; a company created while the app runs gets
 * its own within NOTIFICATION_SCHEDULE_SWEEP_MS (ten minutes by default).
 */
@Module({
  imports: [
    WorkflowEngineModule,
    PlatformNotificationsModule,
    BullModule.registerQueue({ name: 'whatsapp' }),
    BullModule.registerQueue({ name: READING_QUEUE }),
    BullModule.registerQueue({ name: 'agent-notifications' }),
    CacheModule,
    StorageModule,
    NotificationsModule,
    ReportsModule,
    ProductsModule,
    BarcodesModule,
    ShopsModule,
    PurchaseOrdersModule,
    SalesOrdersModule,
    SalesQuotationsModule,
    StocktakeModule,
    DispatchModule,
    ReturnsModule,
    TenantConfigModule,
    WhatsAppBusinessModule,
    CustomersModule,
    CrmModule,
    GoodsReceiptsModule,
    StorageLocationsModule,
    InvoicesModule,
    StockTransfersModule,
    SuppliersModule,
    DataImportModule,
    PaymentsModule,
    AccountingModule,
    SupplierPaymentsModule,
    SupplierBillsModule,
    BillingModule,
    DamagedStockModule,
    GoodsIssuesModule,
    CommonPdfModule,
  ],
  controllers: [
    WhatsAppWebhookController,
    FlowEndpointController,
    LinkController,
    AiSettingsController,
    AssistantController,
    AssistantChatsController,
    AssistantFeedbackController,
    PlatformAssistantFeedbackController,
    PlatformAiAllowanceController,
    DeliveryReconcileController,
  ],
  providers: [
    AssistantFeedbackService,
    ClamavScannerService,
    WhatsAppAdapter,
    ConversationService,
    DeliveryReconcileService,
    ConversationProcessor,
    WhatsAppOutboxService,
    WhatsAppPhotoService,
    WhatsAppPhotoProcessor,
    LinkService,
    LinkTokenCleanupService,
    IntentService,
    ToolRegistry,
    ReadToolsService,
    RecordFinderService,
    RecordReadToolsService,
    RecordSourcesService,
    ShopRefService,
    ProductFinderService,
    PartyFinderService,
    ReportReadToolsService,
    CrmReadToolsService,
    AgentTaskService,
    TaskExecutorService,
    TaskFlowService,
    PurchaseWriteToolsService,
    SalesWriteToolsService,
    GoodsReceiptWriteToolsService,
    GoodsIssueWriteToolsService,
    InvoiceWriteToolsService,
    StockTransferWriteToolsService,
    InventoryWriteToolsService,
    CatalogWriteToolsService,
    PartnerWriteToolsService,
    PartnerUpdateToolsService,
    OwedBillsService,
    PaymentWriteToolsService,
    CollectionsWriteToolsService,
    NotificationSchedulerService,
    NotificationProcessor,
    PlatformHealthService,
    DeepSeekProvider,
    AnthropicProvider,
    {
      provide: AI_PROVIDER,
      inject: [ConfigService, DeepSeekProvider, AnthropicProvider, AiGuardrailsService],
      // AI_PROVIDER picks the main provider, AI_FALLBACK_PROVIDER an optional backup: see selectAiProvider. An admin can
      // send turns to the backup first during an outage (AI Command Center, "prefer backup").
      useFactory: (config: ConfigService, deepseek: DeepSeekProvider, anthropic: AnthropicProvider, guardrails: AiGuardrailsService): AiProvider =>
        selectAiProvider(config, deepseek, anthropic, () => guardrails.preferBackup()),
    },
    BedrockProvider,
    BedrockConverseProvider,
    {
      provide: AI_VISION,
      inject: [ConfigService, AnthropicProvider, BedrockProvider, BedrockConverseProvider],
      // AI_VISION_PROVIDER: who reads photos and PDFs (kimi, nova or bedrock in production, anthropic locally); unset = off.
      useFactory: (config: ConfigService, anthropic: AnthropicProvider, bedrock: BedrockProvider, converse: BedrockConverseProvider): VisionAi | null =>
        selectVisionProvider(config, anthropic, bedrock, converse),
    },
    AiSettingsService,
    UsageLimitService,
    AiGuardrailsService,
    UserAllowanceService,
    UsageCommandService,
    DataShortcutsService,
    FreeAnswerLogService,
    FreeAnswerService,
    AnswerCacheService,
    EmbeddingService,
    FreeAnswerControlsService,
    AnswerPromotionService,
    ReadingService,
    ReadingMatchService,
    ReadingStoreService,
    ReadingTurnService,
    ReadingDraftService,
    TypedReadingService,
    PastedDocumentService,
    LearnedNamesService,
    SpeechToTextService,
    VoiceNoteService,
    TextToSpeechService,
    VoiceReplyService,
    VoiceQuestionService,
    WhatsAppWebMessageService,
    ReadingProgressService,
    NoteDocumentsService,
    ListDraftChatService,
    DraftChoiceService,
    MenuService,
    SalesMenuService,
    WhatsAppActivityService,
    DocumentFinderService,
    FlowSessionService,
    FlowEndpointService,
    PurchaseOrderFlowEndpoint,
    PurchaseOrderV2AnswerHandler,
    PurchaseOrderV2FormService,
    GoodsIssueFlowEndpoint,
    GoodsIssueV2AnswerHandler,
    GoodsIssueV2FormService,
    SupplierReturnFlowEndpoint,
    SupplierReturnV2AnswerHandler,
    SupplierReturnV2FormService,
    FlowSessionCleanupService,
    AddProductFormService,
    AddProductAnswerHandler,
    EditProductFormService,
    EditProductAnswerHandler,
    PurchaseOrderFormService,
    PurchaseOrderAnswerHandler,
    StockTransferFormService,
    StockTransferAnswerHandler,
    WriteOffFormService,
    WriteOffAnswerHandler,
    ListDocumentFormService,
    StockCountAnswerHandler,
    CustomerReturnAnswerHandler,
    SupplierReturnAnswerHandler,
    FillDraftFormService,
    FillDraftAnswerHandler,
    InvoiceFormService,
    InvoiceAnswerHandler,
    SalesOrderFormService,
    SalesOrderAnswerHandler,
    ReceiveGoodsFormService,
    ReceiveGoodsAnswerHandler,
    FlowFormRegistry,
    FlowAnswerService,
    PlatformAiAllowanceService,
    PlatformAuditService,
    AiOrchestratorService,
    AssistantGuardService,
    InAppDraftsService,
    DocumentAnswersService,
    DraftFieldRulesService,
    AssistantFilesService,
    AssistantChatsService,
    AssistantTurnService,
    AssistantNoticesService,
    KeptPapersService,
    PaperPagesService,
    PaperReadingService,
    TurnRecoveryService,
    TurnStopService,
    NotificationPrefsService,
    NotificationCommandService,
    SummarizationService,
  ],
  exports: [ConversationService, AI_PROVIDER, AI_VISION, AiSettingsService, UsageLimitService, UserAllowanceService, PlatformHealthService, AiGuardrailsService, AnswerCacheService, FreeAnswerControlsService, EmbeddingService],
})
export class AgentPlatformModule {}
