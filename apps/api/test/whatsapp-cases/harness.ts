import { randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MessageDirection, type AgentTask, type Conversation, type UserChannelLink } from '@prisma/client';
import type { RequestUser } from '../../src/common/types/request-user';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { AiOrchestratorService } from '../../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider, AiToolCall, AiToolResult } from '../../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { ToolRegistry, type AgentToolContext } from '../../src/modules/agent-platform/ai/tools/tool-registry';
import { ConversationService } from '../../src/modules/agent-platform/conversation/conversation.service';
import { LinkService } from '../../src/modules/agent-platform/link/link.service';
import { IntakeChannelsService } from '../../src/modules/whatsapp-intake/intake-channels.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp } from '../helpers/e2e-bootstrap';
import { authed, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from '../helpers/workflow-fixture';
import type { ShopProduct } from './cases';

export const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Dispatch = (ctx: AgentToolContext, call: AiToolCall, offered: ReadonlySet<string>) => Promise<AiToolResult>;
export type ToolOutcome = { told: string; isError: boolean; task: AgentTask | null };
export type ShopSetup = { products: ShopProduct[]; suppliers: string[]; customers: string[] };

/** Any text, printed in full when the check beside it fails: what the person or the model was told is the first thing to look at. */
export const anyText = (): string => {
  let seen = '';
  return {
    $$typeof: Symbol.for('jest.asymmetricMatcher'),
    asymmetricMatch: (value: unknown) => {
      seen = String(value);
      return typeof value === 'string';
    },
    toString: () => 'Said',
    getExpectedType: () => 'string',
    toAsymmetricMatcher: () => `said: ${seen.slice(0, 400)}`,
  } as unknown as string;
};

/** A made-up shop on a real database, with one person linked on WhatsApp. */
export class WhatsAppShop {
  app!: INestApplication;
  prisma!: PrismaService;
  ctx!: WorkflowContext;
  user!: RequestUser;
  link!: UserChannelLink;
  conversation!: Conversation;
  realProvider!: AiProvider;
  secondShopId = '';
  /** What bill and receipt photos were answered with. */
  readonly billReplies: string[] = [];
  /** What could be tapped under each of them. */
  readonly billChoices: Array<Array<{ id: string; title: string; description?: string }>> = [];
  /** What the model was asked, newest last. */
  readonly asked: AiConversationRequest[] = [];
  private readonly ids = new Map<string, string>();
  private sent = 0;

  constructor(private readonly setup: ShopSetup) {}

  id(code: string): string {
    const found = this.ids.get(code);
    if (!found) throw new Error(`No product ${code} in the test shop`);
    return found;
  }
  nameOf(code: string): string {
    return this.setup.products.find((x) => x.code === code)!.name;
  }
  orchestrator() {
    return this.app.get(AiOrchestratorService) as unknown as { provider: AiProvider; dispatchTool: Dispatch };
  }
  holds(task: AgentTask | null, code: string): boolean {
    return Boolean(task && JSON.stringify(task.payload).includes(this.id(code)));
  }
  /** Whether the draft would really use the product: on a line, not only offered as a choice for it. */
  takes(task: AgentTask | null, code: string): boolean {
    const p = (task?.payload ?? {}) as Record<string, unknown>;
    const lines = [p, ...[p.items, p.lines].flatMap((l) => (Array.isArray(l) ? (l as Array<Record<string, unknown>>) : []))];
    return lines.some((l) => l.productId === this.id(code));
  }
  /** The product codes a text shows, by code or by the name on file; the words the person sent are not counted. */
  shown(text: string, said: string): string[] {
    const rest = text.split(`"${said}"`).join(' ').split(JSON.stringify(said).slice(1, -1)).join(' ');
    return this.setup.products.filter((x) => rest.includes(x.code) || rest.includes(x.name) || rest.includes(this.id(x.code))).map((x) => x.code);
  }

  /** The model's stand-in: `answer` says what it does with a message (by default it only says "Okay, noted."). */
  useModel(answer?: (request: AiConversationRequest) => Promise<string> | string): void {
    const result = (text: string, model: string): AiConversationResult => ({ text, usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model });
    this.orchestrator().provider = {
      name: 'anthropic',
      isConfigured: () => true,
      supportsAttachments: false,
      runConversation: async (request) => {
        this.asked.push(request);
        return result(answer ? await answer(request) : 'Okay, noted.', request.model);
      },
    };
  }

  /** Calls a tool as the assistant does: same person, same permissions, same store names, same error words. */
  async call(tool: string, input: Record<string, unknown>): Promise<ToolOutcome> {
    const registry = this.app.get(ToolRegistry);
    const where = { companyId: this.ctx.companyId };
    const last = await asSystem(() => this.prisma.agentTask.findFirst({ where, orderBy: { taskNumber: 'desc' }, select: { taskNumber: true } }));
    const out = await TenantContext.run({ companyId: this.ctx.companyId, inRLSTx: false, systemAccess: false }, () =>
      this.orchestrator().dispatchTool(
        { user: this.user, companyId: this.ctx.companyId, conversationId: this.conversation.id, linkId: this.link.id, turnId: undefined },
        { id: 'call-1', name: tool, input },
        new Set(registry.listFor(this.user, {}).map((t) => t.name)),
      ),
    );
    const task = await asSystem(() => this.prisma.agentTask.findFirst({ where: { ...where, status: 'WAITING_APPROVAL', taskNumber: { gt: last?.taskNumber ?? 0 } }, orderBy: { taskNumber: 'desc' } }));
    return { told: out.content, isError: Boolean(out.isError), task };
  }

  replies() {
    return asSystem(() => this.prisma.message.findMany({ where: { conversation: { userChannelLinkId: this.link.id }, direction: MessageDirection.OUT }, orderBy: { createdAt: 'asc' }, select: { body: true, payload: true } }));
  }
  /** Sends a message as Meta's webhook does, without waiting for the answer. */
  send(text: string): Promise<void> {
    this.sent += 1;
    return asSystem(() => this.app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${this.link.phoneNumber}.${this.sent}`, from: this.link.phoneNumber, text, timestamp: new Date() }));
  }
  /** Sends a WhatsApp message and returns the reply. */
  async say(text: string, waitMs = 20_000): Promise<string> {
    const before = (await this.replies()).length;
    await this.send(text);
    for (let waited = 0; waited < waitMs; waited += 50) {
      const all = await this.replies();
      if (all.length > before) {
        await this.followChat();
        return all.at(-1)!.body ?? '';
      }
      await sleep(50);
    }
    throw new Error(`No reply to "${text}"`);
  }
  /** The chat the next message lands in: starting again opens a new one. */
  private async followChat(): Promise<void> {
    const current = await asSystem(() => this.prisma.conversation.findFirst({ where: { userChannelLinkId: this.link.id, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' } }));
    if (current) this.conversation = current;
  }
  waiting(): Promise<AgentTask | null> {
    return asSystem(() => this.prisma.agentTask.findFirst({ where: { conversation: { userChannelLinkId: this.link.id }, status: 'WAITING_APPROVAL' }, orderBy: { taskNumber: 'desc' } }));
  }
  /** A new chat with nothing waiting, so one case cannot help or spoil the next. */
  async freshChat(): Promise<void> {
    await asSystem(async () => {
      await this.prisma.agentTask.updateMany({ where: { companyId: this.ctx.companyId, status: 'WAITING_APPROVAL' }, data: { status: 'CANCELLED' } });
      await this.prisma.conversation.updateMany({ where: { companyId: this.ctx.companyId }, data: { status: 'CLOSED' } });
      this.conversation = await this.prisma.conversation.create({ data: { companyId: this.ctx.companyId, userChannelLinkId: this.link.id, lastMessageAt: new Date() } });
    });
  }
  async post(path: string, body: Record<string, unknown>): Promise<{ id: string }> {
    const res = await authed(this.app, this.ctx.token).post(`/api/v1/${path}`).send(body);
    if (res.status >= 300) throw new Error(`Could not set up ${path} ${JSON.stringify(body).slice(0, 200)}: ${res.status} ${JSON.stringify(res.body).slice(0, 600)}`);
    return unwrap<{ id: string }>(res.body);
  }

  async open(): Promise<void> {
    this.app = await createE2eApp();
    this.prisma = this.app.get(PrismaService);
    this.ctx = await seedWorkflowMasterData(this.app);
    const { ctx, prisma } = this;
    const tag = ctx.companyId.slice(0, 8);
    const second = await asSystem(async () => {
      await prisma.shop.update({ where: { id: ctx.shopId }, data: { shopName: 'Main Store' } });
      return prisma.shop.create({ data: { shopNumber: `S2-${tag}`, shopName: 'Second Store', address: '3 Side Road', contactPerson: 'Lead', mobile: '+919876500000', email: `second-${tag}@e2e.local`, companyId: ctx.companyId, isActive: true } });
    });
    this.secondShopId = second.id;
    const secondLocation = await this.post('storage-locations', { shopId: second.id, code: 'SHELF', name: 'Shelf' });
    for (const product of this.setup.products) {
      const inSecond = product.store === 'second';
      const made = await this.post('products', {
        productCode: product.code,
        description: product.name,
        uom: product.uom,
        category: product.category,
        purchasePrice: product.buy,
        sellingPrice: product.sell,
        gstRate: 0,
        plants: [{ shopId: inSecond ? second.id : ctx.shopId, storageLocationId: inSecond ? secondLocation.id : ctx.storageLocationId, openingStock: 0, minStockLevel: 5 }],
      });
      this.ids.set(product.code, made.id);
      await asSystem(async () => {
        if (product.barcode) await prisma.productBarcode.create({ data: { productId: made.id, companyId: ctx.companyId, barcode: product.barcode, barcodeType: 'EAN13', isPrimary: true } });
        if (product.inactive) await prisma.product.update({ where: { id: made.id }, data: { isActive: false } });
      });
    }
    for (const [i, supplierName] of this.setup.suppliers.entries()) await this.post('suppliers', { supplierCode: `WS${i}-${tag}`, supplierName, phone: `+9198765432${10 + i}` });
    for (const [i, customerName] of this.setup.customers.entries()) await this.post('customers', { customerCode: `WC${i}-${tag}`, customerName, phone: `+9198765433${10 + i}`, shopId: ctx.shopId });

    const phoneNumber = `9199${randomInt(1e8).toString().padStart(8, '0')}`;
    await asSystem(async () => {
      this.link = await prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber, status: 'ACTIVE', verifiedAt: new Date() } });
      this.conversation = await prisma.conversation.create({ data: { companyId: ctx.companyId, userChannelLinkId: this.link.id, lastMessageAt: new Date() } });
      const built = await this.app.get(LinkService).buildRequestUser(this.link);
      if (!built) throw new Error('The test owner has no WhatsApp user');
      this.user = built;
    });
    this.realProvider = this.orchestrator().provider;
    jest.spyOn(this.app.get(IntakeChannelsService), 'send').mockImplementation(async (_company, _channel, _to, message) => {
      const choices = 'buttons' in message ? message.buttons : 'list' in message ? message.list.rows : [];
      this.billChoices.push(choices);
      this.billReplies.push(`${message.text}${choices.length ? ` [${choices.map((c) => c.title).join('] [')}]` : ''}`);
      return true;
    });
    this.useModel();
  }

  async close(): Promise<void> {
    jest.restoreAllMocks();
    await this.app?.close();
  }
}
