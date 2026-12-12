import { InjectQueue } from '@nestjs/bullmq';
import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  ChannelLinkStatus,
  ChatChannel,
  ChatMessageStatus,
  ConversationStatus,
  MessageDirection,
  type Conversation,
  type UserChannelLink,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { AiOrchestratorService, REPLIES } from '../ai/ai-orchestrator.service';
import { SummarizationService } from '../ai/summarization.service';
import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';
import { IntentService } from '../intent/intent.service';
import { LinkService } from '../link/link.service';
import { NotificationCommandService } from '../notifications/notification-command.service';
import { UsageCommandService } from '../ai/usage/usage-command.service';
import { AgentTaskService } from '../tasks/agent-task.service';
import { TaskFlowService } from '../tasks/task-flow.service';
import { AssistantFilesService, type FileReply } from '../assistant/assistant-files.service';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES, READ_DOCUMENT, inspectDocument, isSpreadsheet } from '../assistant/attachment-inspection';
import { MediaError, WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { IMPORT_UPLOAD_HARD_LIMIT } from '@/modules/data-import/import-multer.options';

export type InboundText = {
  waMessageId: string;
  from: string;
  text: string;
  timestamp?: Date;
};

export type InboundMedia = {
  waMessageId: string;
  from: string;
  mediaType: string;
  timestamp?: Date;
};

/** A photo or file sent on WhatsApp (AI-5). */
export type InboundFile = {
  waMessageId: string;
  from: string;
  kind: 'image' | 'document';
  mediaId: string;
  mimeType: string;
  filename?: string;
  caption?: string;
  timestamp?: Date;
};

export type WhatsAppSendJob = { messageId: string };

const SPREADSHEET_TYPES = new Set(['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
const DOCUMENT_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const SPREADSHEET_EXT: Record<string, string> = { 'text/csv': 'csv', 'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' };
/** A spreadsheet still being checked is asked about again this many times (each waits up to 15 s). */
const CHECK_ROUNDS = 8;
const FILE_TYPES_REPLY = 'I can read Excel or CSV files, photos (JPG, PNG) and PDFs. Send one of those, or type what you need.';

const LINKED_REPLY =
  '✅ WhatsApp linked successfully.\n\nWelcome! ' +
  'Ask me about stock, sales, low stock, top sellers, or what to reorder — in plain language.';

const MEDIA_REPLY =
  "🤖 I can't use voice notes, videos or stickers yet. Type your question, or send an Excel or CSV file, a photo or a PDF.";

const LINK_COMMAND_REGEX = /^LINK\s+((?:V1-)?[A-Z0-9]{6,12})$/i;
/** Anything that starts with "LINK": someone trying to link, so a failed try gets help instead of silence. */
const LINK_ATTEMPT_REGEX = /^LINK\b/i;

/**
 * A link try that did not work. The same words for every reason (wrong, used or expired code,
 * a number on another account, too many numbers), so the reply tells a stranger nothing.
 */
export const LINK_FAILED_REPLY =
  '❌ That link code didn’t work.\n\n' +
  'It may be mistyped, already used, or older than 10 minutes.\n\n' +
  'Make a new code in Softdigit: Settings › WhatsApp › Link WhatsApp, then send it here as "LINK" and the code, for example LINK V1-ABCD2345.\n\n' +
  'Still not working? This number may be linked to another account, or your account may already have 5 linked numbers. Remove one in Settings and try again.';

// ── Context-aware button sets ──────────────────────────────────────────────

const SNAPSHOT_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'snapshot', title: '📊 Get latest' },
  { id: 'low_stock', title: '📦 Low stock' },
  { id: 'revenue', title: '💰 Revenue' },
];

const STOCK_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'low_stock', title: '📦 Low stock' },
  { id: 'create_po', title: '🛒 Create PO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const INVOICE_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'overdue', title: '⚠️ Overdue' },
  { id: 'create_so', title: '📝 Create SO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const SALES_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'revenue', title: '💰 Revenue' },
  { id: 'create_so', title: '📝 Create SO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const TASK_BUTTONS: [QuickReply, QuickReply] = [
  { id: 'approve', title: '✅ Approve' },
  { id: 'cancel', title: '❌ Cancel' },
];

/** Buttons bound to one task, so a stale tap can't decide a newer draft. */
function taskButtons(taskNumber?: number): [QuickReply, QuickReply] {
  if (taskNumber == null) return TASK_BUTTONS;
  return [
    { id: `approve #${taskNumber}`, title: '✅ Approve' },
    { id: `cancel #${taskNumber}`, title: '❌ Cancel' },
  ];
}

// ── Reply topic detection ──────────────────────────────────────────────────

const SNAPSHOT_RE =
  /(?:📊|business\s+snapshot|(?:orders?|revenue|low[\s-]?stock|overdue)(?:.{0,80})(?:orders?|revenue|low[\s-]?stock|overdue))/is;
const STOCK_RE =
  /\b(stock|inventory|units?|qty|quantity|reorder|minimum\s+stock|out\s+of\s+stock)\b/i;
const INVOICE_RE =
  /\b(invoice|invoiced|overdue|payment|billing|receivable|outstanding\s+amount)\b/i;
const SALES_RE =
  /\b(sales?\s+order|revenue|customer|selling|sold|top\s+sell)\b/i;
const DRAFT_RE =
  /\b(draft|pending|approval|approve|confirm|cancel)\b/i;

@Injectable()
export class ConversationService {
  private readonly logger = new Logger(ConversationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinkService,
    private readonly intents: IntentService,
    private readonly orchestrator: AiOrchestratorService,
    private readonly tasks: AgentTaskService,
    private readonly taskFlow: TaskFlowService,
    private readonly notifCommands: NotificationCommandService,
    private readonly summarization: SummarizationService,
    @InjectQueue('whatsapp') private readonly whatsappQueue: Queue<WhatsAppSendJob>,
    private readonly adapter: WhatsAppAdapter,
    private readonly files: AssistantFilesService,
    private readonly usageCommand: UsageCommandService,
  ) {}

  async handleInboundText(inbound: InboundText): Promise<void> {
    if (inbound.waMessageId) {
      const seen = await this.prisma.message.findUnique({
        where: { waMessageId: inbound.waMessageId },
        select: { id: true },
      });
      if (seen) return;
    }

    const link = await this.prisma.userChannelLink.findUnique({
      where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } },
    });

    if (!link || link.status !== ChannelLinkStatus.ACTIVE) {
      await this.handleUnlinkedNumber(inbound);
      return;
    }

    const conversation = await this.getOrCreateActiveConversation(link);
    const inboundMessage = await this.persistInbound(conversation, inbound);

    void this.links
      .touchLastSeen(link)
      // The webhook runs with system access to find the sender's company. The turn itself runs inside that company
      // with row-level security on, as the file path does, so an answer or an approval can only touch its own data.
      .then(() => TenantContext.run({ companyId: link.companyId, inRLSTx: false, systemAccess: false }, () => this.buildReply(link, conversation, inbound.text, inboundMessage.id)))
      .then((reply) => this.queueReply(conversation, reply))
      .then(() => this.summarization.maybeSummarize(conversation.id, link.companyId))
      .catch((err: Error) =>
        this.logger.error(`Conversation turn failed for link ${link.id}: ${err.message}`),
      );
  }

  /**
   * A photo or file sent on WhatsApp (AI-5). Spreadsheets go through Data import and become a draft; photos and
   * PDFs are read by the document reader, which drafts what they show. Drafts land in this WhatsApp conversation,
   * so its Approve / Cancel buttons decide them, with the same checks as in the app (money drafts still need the app).
   */
  async handleInboundFile(inbound: InboundFile): Promise<void> {
    if (inbound.waMessageId) {
      const seen = await this.prisma.message.findUnique({ where: { waMessageId: inbound.waMessageId }, select: { id: true } });
      if (seen) return;
    }
    const link = await this.prisma.userChannelLink.findUnique({
      where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } },
    });
    if (!link || link.status !== ChannelLinkStatus.ACTIVE) return;

    const conversation = await this.getOrCreateActiveConversation(link);
    const label = inbound.kind === 'image' ? '[photo]' : `[file: ${(inbound.filename ?? 'file').slice(0, 80)}]`;
    const inboundMessage = await this.persistInbound(conversation, {
      waMessageId: inbound.waMessageId,
      from: inbound.from,
      text: inbound.caption ? `${label} ${inbound.caption}` : label,
      timestamp: inbound.timestamp,
    });

    void this.links
      .touchLastSeen(link)
      // The webhook runs with system access to find the sender's company; the file itself is handled inside that
      // company (row-level security applies), so an import or a draft can only touch the sender's own data.
      .then(() => TenantContext.run({ companyId: link.companyId, inRLSTx: false, systemAccess: false }, () => this.fileReply(link, conversation, inbound, inboundMessage.id)))
      .then((reply) => this.queueReply(conversation, reply))
      .catch((err: Error) => this.logger.error(`File turn failed for link ${link.id}: ${err.message}`));
  }

  private async fileReply(link: UserChannelLink, conversation: Conversation, inbound: InboundFile, inboundMessageId: string): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: REPLIES.accountInactive };

    const mime = inbound.mimeType.split(';')[0].trim().toLowerCase();
    const named = inbound.filename?.trim();
    const spreadsheet = (named && isSpreadsheet(named)) || SPREADSHEET_TYPES.has(mime);
    const documentExt = DOCUMENT_TYPES[mime];
    if (!spreadsheet && !documentExt) return { body: FILE_TYPES_REPLY };

    const limit = spreadsheet ? IMPORT_UPLOAD_HARD_LIMIT : mime === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
    let buffer: Buffer;
    try {
      buffer = (await this.adapter.downloadMedia(inbound.mediaId, limit)).buffer;
    } catch (err) {
      if (err instanceof MediaError && err.reason === 'too_large') {
        return { body: `That file is too large. ${spreadsheet ? 'Split the sheet into smaller files.' : 'Photos can be up to 5 MB and PDFs up to 10 MB.'}` };
      }
      this.logger.warn(`Could not download WhatsApp media for link ${link.id}: ${(err as Error).message}`);
      return { body: 'I couldn’t download that file from WhatsApp. Please send it again.' };
    }
    const fallbackName = spreadsheet ? `sheet.${SPREADSHEET_EXT[mime] ?? 'xlsx'}` : `${inbound.kind === 'image' ? 'photo' : 'document'}.${documentExt}`;
    const originalname = named && (spreadsheet ? isSpreadsheet(named) : true) ? named : fallbackName;
    const file = { originalname, buffer, mimetype: mime, size: buffer.length } as Express.Multer.File;
    const caption = inbound.caption?.trim().slice(0, 500) || undefined;

    if (spreadsheet) {
      // Meta's ids ("wamid.HBgM…=") have characters an idempotency key may not: use a stable hash of the id instead.
      const key = `wa-${createHash('sha256').update(inbound.waMessageId || inboundMessageId).digest('hex').slice(0, 48)}`;
      let result = await this.files.receive(user, file, caption, key, conversation.id);
      for (let i = 0; result.status === 'checking' && result.importId && i < CHECK_ROUNDS; i += 1) {
        result = await this.files.progress(user, result.importId, conversation.id);
      }
      return this.importReply(result);
    }

    let attachment;
    try {
      attachment = inspectDocument(file);
    } catch (err) {
      return { body: err instanceof Error ? err.message : 'That file could not be read.' };
    }
    const aiText = await this.orchestrator.respond(link, conversation, caption ?? READ_DOCUMENT, inboundMessageId, undefined, [attachment]);
    const drafted = await this.tasks.findPending(conversation.id);
    return drafted && DRAFT_RE.test(aiText) ? { body: aiText, buttons: taskButtons(drafted.taskNumber) } : { body: aiText };
  }

  /** A spreadsheet's outcome in WhatsApp words: the draft with its buttons, or why there is none. */
  private importReply(result: FileReply): OutboundReply {
    if (result.status === 'draft' && result.draft) {
      return { body: `📄 *Ready to add*\n${result.reply}\n\nTap *Approve* to add it, or *Cancel*.`, buttons: taskButtons(result.draft.taskNumber) };
    }
    if (result.status === 'checking') return { body: `${result.reply}\nIt’s taking a while: you can follow it in Data import in the SoftdigitIMS app.` };
    return { body: result.link ? `${result.reply}\n\nOpen Data import in the SoftdigitIMS app to see every row.` : result.reply };
  }

  /** Handle non-text messages (voice, image, document, etc.) with a friendly reply. */
  async handleInboundMedia(inbound: InboundMedia): Promise<void> {
    const link = await this.prisma.userChannelLink.findUnique({
      where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } },
    });
    if (!link || link.status !== ChannelLinkStatus.ACTIVE) return;

    const conversation = await this.getOrCreateActiveConversation(link);
    await this.persistInbound(conversation, {
      waMessageId: inbound.waMessageId,
      from: inbound.from,
      text: `[${inbound.mediaType}]`,
      timestamp: inbound.timestamp,
    });
    await this.queueOutboundText(conversation, MEDIA_REPLY);
  }

  private async buildReply(
    link: UserChannelLink,
    conversation: Conversation,
    rawText: string,
    inboundMessageId: string,
  ): Promise<OutboundReply> {
    // 1. Notification preference commands — must execute before intent/AI.
    const notifCommand = this.notifCommands.detect(rawText);
    if (notifCommand) return this.notifCommands.execute(link, notifCommand);
    // 1b. "usage" / "limit": what is left of the month's AI allowance. No AI call, so it answers even at 100%.
    if (this.usageCommand.detect(rawText)) return this.usageCommand.reply(link);

    // 2. Task pending — approve/cancel takes priority.
    const pending = await this.tasks.findPending(conversation.id);
    if (pending) {
      const decision = await this.taskFlow.handleDecision(link, pending, rawText);
      if (decision) return { body: decision };
      // Only route to AI when the message looks like a modification ("change qty to 5",
      // "use supplier X instead"). Greetings, thanks, and unrelated messages get the
      // task reminder so approve/cancel buttons always appear on meaningful context —
      // never on a generic "Hello again!" that confuses the user into accidental approval.
      if (this.looksLikeTaskModification(rawText)) {
        const reply = await this.orchestrator.respond(link, conversation, rawText, inboundMessageId, pending);
        const body = reply === REPLIES.notConfigured ? this.taskFlow.pendingReminder(pending) : reply;
        return { body, buttons: taskButtons(pending.taskNumber) };
      }
      return { body: this.taskFlow.pendingReminder(pending), buttons: taskButtons(pending.taskNumber) };
    }

    // 3. Translate button IDs to natural-language queries before intent/AI routing.
    const text = this.intents.resolveButtonId(rawText);

    // 4. Intent tier (free, instant, no AI call).
    const intentReply = this.intents.match(text);
    if (intentReply) return intentReply;

    // 5. AI tier with context-aware button post-processing.
    const aiText = await this.orchestrator.respond(link, conversation, text, inboundMessageId);
    const drafted = DRAFT_RE.test(aiText) ? await this.tasks.findPending(conversation.id) : null;
    return this.postProcessAiReply(aiText, drafted?.taskNumber);
  }

  /** True when the message is clearly asking to modify a pending draft (not a greeting). */
  private looksLikeTaskModification(text: string): boolean {
    return /\b(change|update|modify|edit|make\s+it|set|use|instead|different|wrong|correct|fix|replace|add|remove|with|for|quantity|qty|supplier|customer|price|date|item|product)\b/i.test(
      text,
    );
  }

  /**
   * Attach context-aware quick-reply buttons to an AI response based on the
   * topic of the reply, so the user can naturally continue the conversation.
   */
  private postProcessAiReply(text: string, taskNumber?: number): OutboundReply {
    if (SNAPSHOT_RE.test(text)) return { body: text, buttons: SNAPSHOT_BUTTONS };
    if (DRAFT_RE.test(text))    return { body: text, buttons: taskButtons(taskNumber) };
    if (INVOICE_RE.test(text))  return { body: text, buttons: INVOICE_BUTTONS };
    if (SALES_RE.test(text))    return { body: text, buttons: SALES_BUTTONS };
    if (STOCK_RE.test(text))    return { body: text, buttons: STOCK_BUTTONS };
    return { body: text };
  }

  async queueReply(conversation: Conversation, reply: OutboundReply): Promise<void> {
    if (reply.buttons?.length) {
      await this.queueOutboundInteractive(conversation, reply.body, reply.buttons);
    } else {
      await this.queueOutboundText(conversation, reply.body);
    }
  }

  /** @deprecated Use queueReply */
  async queueOutbound(conversation: Conversation, _to: string, body: string): Promise<void> {
    await this.queueOutboundText(conversation, body);
  }

  private async queueOutboundText(conversation: Conversation, body: string): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'text',
        body,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.whatsappQueue.add('send-text', { messageId: message.id });
  }

  private async queueOutboundInteractive(
    conversation: Conversation,
    body: string,
    buttons: [QuickReply, ...QuickReply[]],
  ): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'interactive',
        body,
        payload: { buttons } as object,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.whatsappQueue.add('send-interactive', { messageId: message.id });
  }

  private async handleUnlinkedNumber(inbound: InboundText): Promise<void> {
    const text = inbound.text.trim();
    const match = LINK_COMMAND_REGEX.exec(text);
    if (!match) {
      if (LINK_ATTEMPT_REGEX.test(text)) await this.replyToUnlinked(inbound.from, LINK_FAILED_REPLY);
      else this.logger.debug(`Ignoring message from unlinked number ending ${inbound.from.slice(-4)}`);
      return;
    }
    const result = await this.links.redeemLinkToken(inbound.from, match[1]);
    if (!result) {
      this.logger.debug(`Rejected LINK attempt from number ending ${inbound.from.slice(-4)}`);
      await this.replyToUnlinked(inbound.from, LINK_FAILED_REPLY);
      return;
    }
    const conversation = await this.getOrCreateActiveConversation(result.link);
    await this.persistInbound(conversation, inbound);
    await this.queueOutboundText(conversation, LINKED_REPLY);
  }

  /** A reply to a number with no account (inside Meta's 24-hour window, so plain text works); never fails the webhook. */
  private async replyToUnlinked(to: string, body: string): Promise<void> {
    if (!this.adapter.isConfigured()) return;
    await this.adapter.sendText({ to, body }).catch((err: Error) =>
      this.logger.warn(`Reply to unlinked number ending ${to.slice(-4)} failed: ${err.message}`),
    );
  }

  private async getOrCreateActiveConversation(link: UserChannelLink): Promise<Conversation> {
    const existing = await this.prisma.conversation.findFirst({
      where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) return existing;
    return this.prisma.conversation.create({
      data: { companyId: link.companyId, userChannelLinkId: link.id },
    });
  }

  private async persistInbound(conversation: Conversation, inbound: InboundText) {
    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: MessageDirection.IN,
          waMessageId: inbound.waMessageId || null,
          body: inbound.text,
          status: ChatMessageStatus.RECEIVED,
        },
      }),
      this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: inbound.timestamp ?? new Date() },
      }),
    ]);
    return message;
  }
}
