import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService } from '../../src/modules/agent-platform/ai/ai-orchestrator.service';
import type {
  AiConversationRequest,
  AiConversationResult,
  AiToolResult,
  AiProvider,
} from '../../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { DeepSeekProvider } from '../../src/modules/agent-platform/ai/provider/deepseek.provider';
import { ReadToolsService } from '../../src/modules/agent-platform/ai/tools/read/read-tools.service';
import { CatalogWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/catalog-write-tools.service';
import { GoodsReceiptWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/goods-receipt-write-tools.service';
import { InventoryWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/inventory-write-tools.service';
import { InvoiceWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/invoice-write-tools.service';
import { PartnerWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/partner-write-tools.service';
import { PurchaseWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/purchase-write-tools.service';
import { SalesWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/sales-write-tools.service';
import { StockTransferWriteToolsService } from '../../src/modules/agent-platform/ai/tools/write/stock-transfer-write-tools.service';
import { ToolRegistry } from '../../src/modules/agent-platform/ai/tools/tool-registry';
import { buildErp, fixtures } from './fixtures';

export const ALL_PERMISSIONS = [
  'product:read',
  'product:write',
  'report:view',
  'shop:read',
  'shop:write',
  'supplier:read',
  'supplier:write',
  'purchase_order:read',
  'purchase_order:write',
  'purchase_order:create',
];

const user = (permissions: string[] = ALL_PERMISSIONS): RequestUser => ({
  id: 'u1',
  email: 'u@example.com',
  role: 'STAFF' as RequestUser['role'],
  shopId: 'shop-1',
  companyId: 'c1',
  tenantShopIds: ['shop-1'],
  permissions,
});

/**
 * A recorded-tool-call provider: the guardrail tier replays the exact tool
 * batch a model produced for this case (extracted from a live run), so the
 * FULL stack is exercised without a network call — real registry, real
 * schema validation, real write-tool drafting, real framing.
 */
class ScriptedProvider implements AiProvider {
  readonly name = 'scripted';
  executed: Array<{ name: string; input: Record<string, unknown>; isError?: boolean; content: string }> = [];

  constructor(private readonly calls: Array<{ name: string; input: Record<string, unknown> }>) {}

  isConfigured(): boolean {
    return true;
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    let lastToolResult: AiToolResult | undefined;
    for (const call of this.calls) {
      lastToolResult = await request.executeTool({ id: 'x', name: call.name, input: call.input });
      this.executed.push({
        ...call,
        isError: lastToolResult?.isError,
        content: lastToolResult?.content ?? '',
      });
    }
    return {
      text: lastToolResult?.isError === true ? 'Tool refused' : 'Answer from script',
      usage: { inputTokens: 0, outputTokens: 0 },
      toolCallCount: this.calls.length,
      toolErrorCount: lastToolResult?.isError === true ? 1 : 0,
      toolRounds: this.calls.length,
      stopReason: 'end_turn',
    };
  }
}

/** Live provider backed by env credentials; used only when AI_EVALS_LIVE=1. */
function liveProvider(): DeepSeekProvider {
  const config = { get: (key: string) => process.env[key] };
  return new DeepSeekProvider(config as never);
}

export type TurnResult = {
  reply: string;
  executed: Array<{ name: string; input: Record<string, unknown>; isError?: boolean }>;
  drafts: Array<{ type: string; payload: Record<string, unknown>; summary: string; taskNumber: number }>;
};

let staticCounter = 0;

export type Harness = Awaited<ReturnType<typeof buildHarness>>;

/**
 * Build the evaluation stack: every PRODUCTION tool service registered on the
 * real ToolRegistry against fixture ERP services, driven by the REAL
 * AiOrchestratorService. Provider is scripted (guardrail tier) or live
 * (model tier). This keeps evals in sync with production tool descriptions,
 * schemas, and prompt handling — the failure modes we care about are
 * exactly the ones these artifacts encode.
 */
export async function buildHarness(options?: {
  permissions?: string[];
  providerCalls?: Array<{ name: string; input: Record<string, unknown> }>;
  erpOverrides?: Parameters<typeof buildErp>[0];
}) {
  const erp = buildErp(options?.erpOverrides ?? {});
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn(), execute: jest.fn() } as never;
  const drafts: Array<{ type: string; payload: Record<string, unknown>; summary: string; taskNumber: number }> = [];
  const agentTasks = {
    createDraft: jest.fn().mockImplementation(
      (input: { type: string; payload: Record<string, unknown>; summary: string; steps: [] }) => {
        staticCounter += 1;
        const task = {
          id: `task-${staticCounter}`,
          taskNumber: 400 + staticCounter,
          status: 'WAITING_APPROVAL',
          type: input.type,
          payload: input.payload,
          summary: input.summary,
          steps: input.steps,
        };
        drafts.push(task);
        return Promise.resolve(task);
      },
    ),
    findPending: jest.fn().mockResolvedValue(null),
    cancel: jest.fn().mockResolvedValue(true),
  } as never;

  new ReadToolsService(
    registry,
    { company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Test Co', companyCode: 'TC', address: 'Chennai' }) }, user: { findUnique: jest.fn().mockResolvedValue({ name: 'U', email: 'u@x' }) }, shop: { findMany: jest.fn().mockResolvedValue([]) } } as never,
    erp.reports as never,
    erp.products as never,
    erp.barcodes as never,
    erp.shops as never,
    erp.suppliers as never,
    erp.customers as never,
    erp.purchaseOrders as never,
    erp.salesOrders as never,
    erp.invoices as never,
  ).onModuleInit();
  new CatalogWriteToolsService(registry, executor, agentTasks, erp.products as never).onModuleInit();
  new PartnerWriteToolsService(registry, executor, agentTasks, erp.suppliers as never, erp.customers as never).onModuleInit();
  new PurchaseWriteToolsService(registry, executor, agentTasks, erp.products as never, erp.shops as never, erp.purchaseOrders as never).onModuleInit();
  new SalesWriteToolsService(registry, executor, agentTasks, erp.products as never, erp.customers as never, erp.shops as never, erp.salesOrders as never).onModuleInit();
  new InvoiceWriteToolsService(registry, executor, agentTasks, erp.customers as never, erp.shops as never, erp.salesOrders as never, erp.invoices as never).onModuleInit();
  new GoodsReceiptWriteToolsService(
    registry,
    executor,
    agentTasks,
    erp.products as never,
    erp.storageLocations as never,
    erp.shops as never,
    erp.goodsReceipts as never,
    erp.purchaseOrders as never,
  ).onModuleInit();
  new InventoryWriteToolsService(registry, executor, agentTasks, erp.products as never, erp.shops as never, erp.damaged as never).onModuleInit();
  new StockTransferWriteToolsService(registry, executor, agentTasks, erp.products as never, erp.shops as never, erp.stockTransfers as never).onModuleInit();

  const script = options?.providerCalls;
  const provider = script ? new ScriptedProvider(script) : liveProvider();

  const config = { get: jest.fn().mockReturnValue(undefined) };
  const settings = {
    forCompany: jest.fn().mockResolvedValue({
      provider: 'deepseek',
      models: { intent: 'deepseek-chat', reasoning: 'deepseek-chat', escalation: 'deepseek-chat' },
      featureFlags: { stock: true, sales: true, purchase: true },
      dailyRequestLimit: null,
      monthlyTokenLimit: null,
      monthlyCostCentsLimit: null,
      systemPrompt: null,
      promptVersion: 0,
      timezone: 'UTC',
    }),
  };
  const usage = {
    reserve: jest.fn().mockResolvedValue({ allowed: true }),
    complete: jest.fn().mockResolvedValue(undefined),
    fail: jest.fn().mockResolvedValue(undefined),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const health = {
    isOpen: jest.fn().mockReturnValue(false),
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue(undefined),
  };

  const metrics = {
    aiTurns: { labels: () => ({ inc: jest.fn() }) },
    aiToolCalls: { labels: () => ({ inc: jest.fn() }) },
    aiReplyFeedback: { labels: () => ({ inc: jest.fn() }) },
    aiCostCents: { labels: () => ({ inc: jest.fn() }) },
  };

  const service = new AiOrchestratorService(
    { message: { findMany: jest.fn().mockResolvedValue([]) }, agentTask: { findFirst: jest.fn().mockResolvedValue(null) } } as never,
    config as never,
    provider as unknown as AiProvider,
    registry,
    settings as never,
    usage as never,
    { buildRequestUser: jest.fn().mockResolvedValue(user(options?.permissions)) } as never,
    health as never,
    metrics as never,
  );

  return {
    service,
    registry,
    agentTasks,
    erp,
    drafts,
  };
}

export type ConversationTurn = { pendingTask?: { taskNumber: number; summary: string } };
export const link = { id: 'link-1', userId: 'u1', companyId: 'c1' } as never;
export const conversation = () =>
  ({ id: `conv-${Math.random().toString(36).slice(2, 8)}`, summary: null, companyId: 'c1' }) as never;

/** Run one assistant turn against the harness stack. */
export async function runTurn(
  h: Harness,
  userText: string,
  options?: { pendingTask?: ConversationTurn['pendingTask'] },
): Promise<TurnResult> {
  const provider = (h.service as unknown as { provider: { [k: string]: unknown } }).provider;
  const scripted = provider instanceof ScriptedProvider ? provider : undefined;
  scripted?.executed.splice(0, scripted.executed.length);

  const reply = await h.service.respond(
    link as never,
    conversation(),
    userText,
    undefined,
    options?.pendingTask as never,
  );

  const drafts = h.drafts.map((d) => ({
    type: (d as { type: unknown }).type as string,
    payload: (d as { payload: Record<string, unknown> }).payload,
    summary: (d as { summary: string }).summary,
    taskNumber: (d as { taskNumber: number }).taskNumber,
  }));

  return {
    reply,
    executed: scripted ? [...scripted.executed] : [],
    drafts,
  };
}

export { fixtures };
