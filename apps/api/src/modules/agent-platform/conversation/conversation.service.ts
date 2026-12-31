import { createHash } from 'crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  ChannelLinkStatus,
  ChatChannel,
  ChatMessageStatus,
  ConversationStatus,
  MessageDirection,
  type Conversation,
  type UserChannelLink,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { AiOrchestratorService, IN_APP_PROMPT_VERSION, REPLIES } from '../ai/ai-orchestrator.service';
import { SummarizationService } from '../ai/summarization.service';
import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';
import { IntentService, MAIN_BUTTONS } from '../intent/intent.service';
import { FreeAnswerService } from '../free-answers/free-answer.service';
import { matchRule } from '../free-answers/rules';
import { matchShortcut } from '../free-answers/data-shortcuts.service';
import { parseTextShortcut } from '../free-answers/text-shortcuts';
import { MenuService } from '../menu/menu.service';
import { FlowAnswerService, SESSION_PROBLEM_REPLY } from '../flows/flow-answer.service';
import { FlowSessionService } from '../flows/flow-session.service';
import { parseFlowResponse } from '../flows/flow-response';
import { LinkService } from '../link/link.service';
import { NotificationCommandService } from '../notifications/notification-command.service';
import { UsageCommandService } from '../ai/usage/usage-command.service';
import { AgentTaskService } from '../tasks/agent-task.service';
import { TaskFlowService } from '../tasks/task-flow.service';
import { AssistantFilesService, type FileReply } from '../assistant/assistant-files.service';
import { isSpreadsheet } from '../assistant/attachment-inspection';
import { MediaError, WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { IMPORT_UPLOAD_HARD_LIMIT } from '@/modules/data-import/import-multer.options';
import { parseDecision, parseSpokenDecision, decisionTaskNumber } from '../tasks/approval';
import { DraftChoiceService } from '../choices/draft-choice.service';
import { nextChoice, parseTap } from '../choices/draft-choices';
import { APPROVAL_WORDS, NOTHING_WAITING, asksForApproval, lastTaskNote } from '../ai/reply-guard';
import { businessToday } from '../ai/tools/business-date';
import { shortReply } from './short-reply';
import { documentOfTask, followUpOfTask } from '../tasks/task-documents';
import { parseChoice } from '../reading/photo-intent';
import { ListDraftChatService } from '../reading/list-draft-chat.service';
import { draftBlockers, type ReadingDraft } from '../reading/reading-draft';
import { isReadingDraft } from '../reading/reading-draft.service';
import { WhatsAppOutboxService, type WhatsAppSendJob } from './whatsapp-outbox.service';
import { draftButtons, WhatsAppPhotoService } from './whatsapp-photos.service';
import { isDuplicateMessageError } from './message-errors';
import { PastedDocumentService } from '../reading/pasted-document.service';

export type { WhatsAppSendJob };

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

/** A finished WhatsApp form: the `nfm_reply` message's `response_json`, as Meta sent it. */
export type InboundFlow = {
  waMessageId: string;
  from: string;
  responseJson: string;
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

/** Whether a message shows the draft or asks for its approval; not one that answers something else and only adds that it waits. */
const aboutDraft = (body: string, taskNumber: number): boolean =>
  !/is still waiting for you\.\s*$/.test(body) && (body.includes(`#${taskNumber}`) || /reply \*approve\*|before approving/i.test(body) || asksForApproval(body));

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

/**
 * Buttons bound to one waiting draft, so a stale tap can't decide a newer one. There is no number-less version: an
 * Approve button with nothing behind it is how "Approve what? I haven't drafted anything yet" happened.
 */
/** The buttons under a waiting task: a list draft gets its own (Fill in while something is missing, Approve once nothing is). */
function pendingButtons(pending: { taskNumber: number; payload: unknown }): [QuickReply, ...QuickReply[]] {
  if (isReadingDraft(pending.payload)) return draftButtons(pending.taskNumber, draftBlockers(pending.payload as unknown as ReadingDraft).length > 0);
  return taskButtons(pending.taskNumber);
}

function taskButtons(taskNumber: number): [QuickReply, QuickReply] {
  return [
    { id: `approve #${taskNumber}`, title: `✅ Approve #${taskNumber}`.slice(0, 20) },
    { id: `cancel #${taskNumber}`, title: '❌ Cancel' },
  ];
}

/** How long a message waits for the person's earlier question to be answered, and how often it looks. */
const BUSY_WAIT_MS = 90_000;
const BUSY_POLL_MS = 2_000;

/** "Start up fresh", "new chat", "clear everything": the person wants the chat to forget what went before. */
const FRESH_START_RE = /^(?:(?:please|pls|ok|let['’]?s)\s+)*(?:start\s*-?\s*(?:up\s*)?(?:fresh|again|over|anew)|fresh\s+start|(?:new|clear|reset)\s+(?:the\s+|this\s+)?(?:chat|conversation)|clear\s+(?:it\s+)?(?:everything|all)(?:\s+up)?|reset|restart)(?:\s+(?:please|pls|now|again))*\s*[.!]*$/i;

/** "approve", "cancel", or a stale button's "approve #12" with nothing waiting. "yes" is left to the AI: it may answer its own question. */
const BARE_DECISION_RE = /^\s*(approve|cancel)(\s*#\s*\d+)?\s*[.!]*\s*$/i;

// ── Reply topic detection ──────────────────────────────────────────────────

const SNAPSHOT_RE =
  /(?:📊|business\s+snapshot|(?:orders?|revenue|low[\s-]?stock|overdue)(?:.{0,80})(?:orders?|revenue|low[\s-]?stock|overdue))/is;
const STOCK_RE =
  /\b(stock|inventory|units?|qty|quantity|reorder|minimum\s+stock|out\s+of\s+stock)\b/i;
const INVOICE_RE =
  /\b(invoice|invoiced|overdue|payment|billing|receivable|outstanding\s+amount)\b/i;
const SALES_RE =
  /\b(sales?\s+order|revenue|customer|selling|sold|top\s+sell)\b/i;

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
    private readonly adapter: WhatsAppAdapter,
    private readonly files: AssistantFilesService,
    private readonly usageCommand: UsageCommandService,
    private readonly outbox: WhatsAppOutboxService,
    private readonly photos: WhatsAppPhotoService,
    private readonly listDrafts: ListDraftChatService,
    @Optional() @Inject(FreeAnswerService) private readonly freeAnswers: FreeAnswerService | null = null,
    @Optional() @Inject(MenuService) private readonly menus: MenuService | null = null,
    @Optional() @Inject(FlowSessionService) private readonly flowSessions: FlowSessionService | null = null,
    @Optional() @Inject(FlowAnswerService) private readonly flowAnswers: FlowAnswerService | null = null,
    @Optional() @Inject(DraftChoiceService) private readonly choices: DraftChoiceService | null = null,
    @Optional() @Inject(PastedDocumentService) private readonly pasted: PastedDocumentService | null = null,
  ) {}

  /** One person's messages are taken in as they arrive: "ok" sent right behind a change must not overtake it on the way in. */
  handleInboundText(inbound: InboundText): Promise<void> {
    const mine = (this.arrivals.get(inbound.from) ?? Promise.resolve()).then(() => this.receiveText(inbound));
    const settled = mine.catch(() => undefined);
    this.arrivals.set(inbound.from, settled);
    void settled.then(() => {
      if (this.arrivals.get(inbound.from) === settled) this.arrivals.delete(inbound.from);
    });
    return mine;
  }
  private readonly arrivals = new Map<string, Promise<void>>();

  private async receiveText(inbound: InboundText): Promise<void> {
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
    // Meta delivered this one twice: the first copy is already being answered.
    if (!inboundMessage) return;

    // Words typed just after photos ("make a PO") belong to those photos: they are read together, with one reply.
    if (this.isNoteText(inbound.text) && (await this.photos.hasWaitingPhotos(conversation.id))) {
      await this.photos.markAsNote(inboundMessage.id);
      void this.links.touchLastSeen(link).catch(() => undefined);
      return;
    }

    let answered = false;
    let chat = conversation;
    // When the person sent it, by Meta's clock, if that is earlier than when it reached us.
    const sentAt = inbound.timestamp && inbound.timestamp < inboundMessage.createdAt ? inbound.timestamp : inboundMessage.createdAt;
    void this.inTurn(link.userId, () => this.links
      .touchLastSeen(link)
      // A tap or a message sent while the last question is still being answered waits for it, rather than being told
      // to try again.
      .then(() => this.waitForEarlierTurn(link.userId))
      // The webhook runs with system access to find the sender's company. The turn itself runs inside that company
      // with row-level security on, as the file path does, so an answer or an approval can only touch its own data.
      .then(async () => {
        // The turn before this one may have closed the chat ("start fresh"): this message then belongs to the new one.
        chat = await this.movedOn(link, conversation, inboundMessage.id);
      })
      .then(() => TenantContext.run({ companyId: link.companyId, inRLSTx: false, systemAccess: false }, () => this.buildReply(link, chat, inbound.text, inboundMessage.id, sentAt).then((reply) => this.withChoices(chat.id, reply))))
      .then(async (reply) => {
        await this.queueReply(chat, reply);
        answered = true;
      })
      .then(() => this.summarization.maybeSummarize(chat.id, link.companyId))
      .catch((err: Error) => this.turnFailed(chat, link.id, err, answered)));
  }

  /** The person's open chat, with the message moved into it when the one it was saved in has been closed since. */
  private async movedOn(link: UserChannelLink, conversation: Conversation, messageId: string): Promise<Conversation> {
    const current = await this.getOrCreateActiveConversation(link);
    if (current.id !== conversation.id) await this.prisma.message.update({ where: { id: messageId }, data: { conversationId: current.id } });
    return current;
  }

  /**
   * A turn that failed before its reply was queued must not look like the assistant simply ignored the
   * person: one plain line goes out (through the outbox, so the window and send rules still apply).
   * A reply already queued gets nothing extra, even if a later step (the summary) failed.
   */
  private turnFailed(conversation: Conversation, linkId: string, err: Error, answered: boolean): void {
    this.logger.error(`Conversation turn failed for link ${linkId}: ${err.message}`);
    if (answered) return;
    void this.outbox.queueText(conversation, REPLIES.failure).catch(() => undefined);
  }

  /**
   * A form the person finished (a WhatsApp Flow). The session is found by the token inside the answer, must be open and meant
   * for this number, and is used up here, before anything else happens (so a repeated delivery does nothing twice). The answer
   * is then checked and turned into a draft inside the person's company, as a text turn is.
   */
  async handleInboundFlow(inbound: InboundFlow): Promise<void> {
    if (!this.flowSessions || !this.flowAnswers) return;
    if (inbound.waMessageId) {
      const seen = await this.prisma.message.findUnique({ where: { waMessageId: inbound.waMessageId }, select: { id: true } });
      if (seen) return;
    }
    const link = await this.prisma.userChannelLink.findUnique({ where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } } });
    if (!link || link.status !== ChannelLinkStatus.ACTIVE) return;

    const conversation = await this.getOrCreateActiveConversation(link);
    // Only that a form came in is kept in the chat, never what was in it.
    const saved = await this.persistInbound(conversation, { waMessageId: inbound.waMessageId, from: inbound.from, text: '[form answered]', timestamp: inbound.timestamp });
    if (!saved) return;

    const response = parseFlowResponse(inbound.responseJson);
    if (!response) {
      await this.queueReply(conversation, FlowAnswerService.unreadable());
      return;
    }
    const taken = await this.flowSessions.consume(response.token, inbound.from);
    if (!taken.ok) {
      const said = SESSION_PROBLEM_REPLY[taken.reason];
      if (said) await this.queueReply(conversation, { body: said });
      else this.logger.debug(`Form answer not taken (${taken.reason}) for link ${link.id}`);
      return;
    }

    const answers = this.flowAnswers;
    let answered = false;
    void this.links
      .touchLastSeen(link)
      .then(() => TenantContext.run({ companyId: link.companyId, inRLSTx: false, systemAccess: false }, () => answers.handle(link, conversation, taken.session, response.answer).then((reply) => this.withChoices(conversation.id, reply))))
      .then(async (reply) => {
        await this.queueReply(conversation, reply);
        answered = true;
      })
      .catch((err: Error) => this.turnFailed(conversation, link.id, err, answered));
  }

  /** A draft still missing something asks for it under the reply, to tap, instead of Approve. */
  private async withChoices(conversationId: string, reply: OutboundReply): Promise<OutboundReply> {
    return shortReply(this.choices ? await this.choices.offer(conversationId, reply) : reply, businessToday());
  }

  /** One person's messages are answered one after the other, in the order they came: two sent at once are both answered. */
  private inTurn(userId: string, turn: () => Promise<unknown>): Promise<void> {
    const mine = (this.turns.get(userId) ?? Promise.resolve()).then(turn, turn).then(() => undefined, () => undefined);
    this.turns.set(userId, mine);
    return mine.finally(() => {
      if (this.turns.get(userId) === mine) this.turns.delete(userId);
    });
  }
  private readonly turns = new Map<string, Promise<void>>();

  /** Waits (up to BUSY_WAIT_MS) while an earlier question of this person is being answered. */
  private async waitForEarlierTurn(userId: string): Promise<void> {
    const until = Date.now() + BUSY_WAIT_MS;
    while (Date.now() < until && (await this.orchestrator.busy(userId).catch(() => false))) {
      await new Promise((resolve) => setTimeout(resolve, BUSY_POLL_MS));
    }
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
    // Switched off: say so before anything is downloaded, stored or imported.
    if (await this.orchestrator.switchedOff(link.companyId)) {
      const saved = await this.persistInbound(conversation, { waMessageId: inbound.waMessageId, from: inbound.from, text: `[${inbound.kind}]`, timestamp: inbound.timestamp });
      if (saved) await this.queueOutboundText(conversation, REPLIES.switchedOff);
      return;
    }
    const mime = inbound.mimeType.split(';')[0].trim().toLowerCase();
    const named = inbound.filename?.trim();
    const spreadsheet = (named && isSpreadsheet(named)) || SPREADSHEET_TYPES.has(mime);
    // Photos and PDFs are saved now and read by a queued job (an album is read as one note; a restart loses nothing).
    if (!spreadsheet && DOCUMENT_TYPES[mime]) {
      await this.photos.receive(link, conversation, { ...inbound, kind: inbound.kind, mimeType: mime });
      return;
    }
    const label = inbound.kind === 'image' ? '[photo]' : `[file: ${(inbound.filename ?? 'file').slice(0, 80)}]`;
    const inboundMessage = await this.persistInbound(conversation, {
      waMessageId: inbound.waMessageId,
      from: inbound.from,
      text: inbound.caption ? `${label} ${inbound.caption}` : label,
      timestamp: inbound.timestamp,
    });
    if (!inboundMessage) return;

    let answered = false;
    void this.links
      .touchLastSeen(link)
      // The webhook runs with system access to find the sender's company; the file itself is handled inside that
      // company (row-level security applies), so an import or a draft can only touch the sender's own data.
      .then(() => TenantContext.run({ companyId: link.companyId, inRLSTx: false, systemAccess: false }, () => this.fileReply(link, conversation, inbound, inboundMessage.id)))
      .then(async (reply) => {
        await this.queueReply(conversation, reply);
        answered = true;
      })
      .catch((err: Error) => this.turnFailed(conversation, link.id, err, answered));
  }

  /**
   * A photo the WhatsApp document menu already stored, sent here to be read as a list (a purchase order, or new
   * products). Returns false when this number has no active assistant link in that company.
   */
  async handOffPhoto(input: { companyId: string; from: string; waMessageId: string; storageKey: string; mimeType: string; filename?: string; caption?: string }): Promise<boolean> {
    return TenantContext.runWithSystemAccess(async () => {
      const link = await this.prisma.userChannelLink.findUnique({ where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: input.from } } });
      if (!link || link.status !== ChannelLinkStatus.ACTIVE || link.companyId !== input.companyId) return false;
      const conversation = await this.getOrCreateActiveConversation(link);
      const kind = input.mimeType === 'application/pdf' ? 'document' : 'image';
      await this.photos.receive(link, conversation, { waMessageId: input.waMessageId, from: input.from, kind, storageKey: input.storageKey, mimeType: input.mimeType, filename: input.filename, caption: input.caption });
      return true;
    });
  }

  /** Spreadsheets go through Data import and become a draft (drafts land in this conversation: Approve / Cancel decide them). */
  private async fileReply(link: UserChannelLink, conversation: Conversation, inbound: InboundFile, inboundMessageId: string): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: REPLIES.accountInactive };

    const mime = inbound.mimeType.split(';')[0].trim().toLowerCase();
    const named = inbound.filename?.trim();
    const spreadsheet = (named && isSpreadsheet(named)) || SPREADSHEET_TYPES.has(mime);
    if (!spreadsheet) return { body: FILE_TYPES_REPLY };

    let buffer: Buffer;
    try {
      buffer = (await this.adapter.downloadMedia(inbound.mediaId, IMPORT_UPLOAD_HARD_LIMIT)).buffer;
    } catch (err) {
      if (err instanceof MediaError && err.reason === 'too_large') {
        return { body: 'That file is too large. Split the sheet into smaller files.' };
      }
      this.logger.warn(`Could not download WhatsApp media for link ${link.id}: ${(err as Error).message}`);
      return { body: 'I couldn’t download that file from WhatsApp. Please send it again.' };
    }
    const originalname = named && isSpreadsheet(named) ? named : `sheet.${SPREADSHEET_EXT[mime] ?? 'xlsx'}`;
    const file = { originalname, buffer, mimetype: mime, size: buffer.length } as Express.Multer.File;
    const caption = inbound.caption?.trim().slice(0, 500) || undefined;

    // Meta's ids ("wamid.HBgM…=") have characters an idempotency key may not: use a stable hash of the id instead.
    const key = `wa-${createHash('sha256').update(inbound.waMessageId || inboundMessageId).digest('hex').slice(0, 48)}`;
    let result = await this.files.receive(user, file, caption, key, conversation.id);
    for (let i = 0; result.status === 'checking' && result.importId && i < CHECK_ROUNDS; i += 1) {
      result = await this.files.progress(user, result.importId, conversation.id);
    }
    return this.importReply(result);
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
    const saved = await this.persistInbound(conversation, {
      waMessageId: inbound.waMessageId,
      from: inbound.from,
      text: `[${inbound.mediaType}]`,
      timestamp: inbound.timestamp,
    });
    if (saved) await this.queueOutboundText(conversation, MEDIA_REPLY);
  }

  private async buildReply(
    link: UserChannelLink,
    conversation: Conversation,
    typedText: string,
    inboundMessageId: string,
    sentAt?: Date,
  ): Promise<OutboundReply> {
    let rawText = typedText;
    // 1. Notification preference commands — must execute before intent/AI.
    const notifCommand = this.notifCommands.detect(rawText);
    if (notifCommand) return this.notifCommands.execute(link, notifCommand);
    // AI switched off for the workspace: nothing else is answered, not even the replies that need no AI call.
    if (await this.orchestrator.switchedOff(link.companyId)) return { body: REPLIES.switchedOff };
    // 1b. "usage" / "limit": what is left of the month's AI allowance. No AI call, so it answers even at 100%.
    if (this.usageCommand.detect(rawText)) return this.usageCommand.reply(link);

    // 1b2. Starting again: the draft goes, and so does everything the assistant would read back.
    if (FRESH_START_RE.test(rawText.trim())) return this.startFresh(conversation);

    // 1c. The menu and document retrieval, with no AI call: a tapped menu row or list pick, or "send invoice 42". A row that
    // is a report or a request to draft carries on below as if the person had typed it. Taps are answered even while a draft
    // is waiting, so the menu can always be used to get around.
    let menuTap = false;
    if (this.menus && MenuService.recognises(rawText)) {
      const outcome = await this.menus.handle(link, rawText, conversation.id);
      if (outcome && 'reply' in outcome) return outcome.reply;
      if (outcome && 'rewrite' in outcome) {
        rawText = outcome.rewrite;
        menuTap = true;
      }
    }
    // A read-only report tapped from the menu is not a reply to the waiting draft: it is answered, and the draft keeps waiting.
    // (Both the fixed report buttons and the typed ones, such as "sales this month" and "top selling this month".)
    const readOnlyTap = menuTap && (matchShortcut(rawText) !== null || parseTextShortcut(rawText) !== null);

    // 1d. A whole order, receipt or issue list pasted as text: drafted in code, whatever waits (a new document replaces it).
    const document = menuTap ? null : await this.pasted?.draft(link, conversation, rawText);
    if (document) return { body: `${document.note}\n\n📋 *Draft #${document.task.taskNumber}*\n${document.task.summary}`, buttons: pendingButtons(document.task) };

    // 2. Task pending — approve/cancel takes priority.
    const pending = readOnlyTap ? null : await this.tasks.findPending(conversation.id);
    if (pending) {
      const said = parseDecision(rawText);
      // Sent before the draft was as it is now ("80 kar do", then "ok" before the reply came): it approves nothing the person has not seen.
      if ((said ?? parseSpokenDecision(rawText)) === 'approve' && sentAt && sentAt < pending.updatedAt) {
        return { body: `This changed after you sent “${rawText.slice(0, 20)}”, so nothing is approved yet. Please check it:\n\n${this.taskFlow.pendingReminder(pending)}`, buttons: pendingButtons(pending) };
      }
      const words = await this.decisionWords(conversation.id, pending, rawText);
      if (words === null && said === 'approve') return { body: this.taskFlow.pendingReminder(pending), buttons: pendingButtons(pending) };
      const decision = words === null ? null : await this.taskFlow.decide(link, pending, words);
      if (decision) {
        // Refused because something is still missing: the buttons to fill it in come with the reason.
        if (parseDecision(rawText) === 'approve' && (nextChoice(pending) || (isReadingDraft(pending.payload) && draftBlockers(pending.payload as unknown as ReadingDraft).length > 0))) return { body: decision.reply, buttons: pendingButtons(pending) };
        // What an approval made may come with its document (a purchase order's PDF), sent after the confirmation.
        const made = decision.result === undefined ? null : documentOfTask(pending.type, decision.result);
        const attachment = made ? { attachment: { kind: made.kind, id: made.id, filename: made.filename, caption: made.caption } } : {};
        // A goods receipt saved as a draft comes with a button to post it to stock (its own approval, not this one).
        const next = made?.followUp ?? (decision.result === undefined ? null : followUpOfTask(pending.type, decision.result));
        if (next) return { body: decision.reply, buttons: [{ id: next.id, title: next.title }], prompt: next.prompt, ...attachment };
        return { body: decision.reply, ...attachment };
      }
    }
    // A choice tapped under a draft, or the number it asked for: filled in here, no AI call.
    const filled = await this.choices?.handle(link, conversation.id, rawText, pending);
    if (filled) return filled;
    // Choosing products or a PO for a reading, Edit, a correction in plain words, or "retry": answered here, no AI call.
    const listReply = await this.listDrafts.handle(link, conversation, rawText, pending);
    if (listReply) return listReply;
    if (pending) {
      // "approve all the items" is not a plain decision, and never the AI's to act on: the draft and its buttons again.
      if (APPROVAL_WORDS.test(rawText)) return { body: this.taskFlow.pendingReminder(pending), buttons: pendingButtons(pending) };
      // A greeting or thanks says nothing about the draft: it is shown again. Everything else is heard while the draft waits: a
      // question is answered from live data or by the AI, a change ("80 kar do", "also 5 rulers") goes to the AI with the draft.
      // Nor does a "create" row of the menu start a second draft over one that waits.
      if (menuTap || matchRule(rawText)) return { body: this.taskFlow.pendingReminder(pending), buttons: pendingButtons(pending) };
      const answered = await this.freeAnswer(link, conversation, rawText);
      if (answered) return { body: `${answered.body}\n\n⏳ Draft #${pending.taskNumber} is still waiting for you.`, buttons: pendingButtons(pending) };
      const reply = await this.orchestrator.respond(link, conversation, rawText, inboundMessageId, pending);
      const body = reply === REPLIES.notConfigured ? this.taskFlow.pendingReminder(pending) : reply;
      // The turn may have drafted again or changed this draft: the buttons are for what is waiting now.
      return { body, buttons: pendingButtons((await this.tasks.findPending(conversation.id)) ?? pending) };
    }

    // 2b. Nothing is waiting: an "approve", however worded, or a stale button's tap is answered here, not by the AI. A "yes"
    // counts too when the last message asked for an approval that no draft stands behind.
    if (BARE_DECISION_RE.test(rawText) || APPROVAL_WORDS.test(rawText) || (parseDecision(rawText) === 'approve' && asksForApproval((await this.lastReply(conversation.id)) ?? ''))) {
      if (/cancel/i.test(rawText)) return { body: 'There’s nothing waiting to cancel, so nothing was changed.', buttons: MAIN_BUTTONS };
      const last = await this.prisma.agentTask.findFirst({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, select: { taskNumber: true, status: true } });
      return { body: [NOTHING_WAITING, lastTaskNote(last), 'Tell me what to create and I’ll draft it.'].filter(Boolean).join(' '), buttons: MAIN_BUTTONS };
    }

    // 3. Free answers (no AI call): greetings and help, tapped questions filled from live data, how-to questions.
    const free = await this.freeAnswer(link, conversation, rawText);
    if (free) {
      // A greeting or "help" opens the menu: the same words above it, the eight sections to choose from.
      const rule = matchRule(rawText)?.name;
      if (this.menus && (rule === 'greeting' || rule === 'help')) {
        const menu = await this.menus.mainMenu(link, free.body);
        if (menu) return menu;
      }
      return 'live' in free && free.live ? this.postProcessAiReply(free.body) : free;
    }

    // 4. Translate button IDs to natural-language queries for the AI.
    const text = this.intents.resolveButtonId(rawText);

    // 5. AI tier with context-aware button post-processing.
    const aiText = await this.orchestrator.respond(link, conversation, text, inboundMessageId);
    // Approve / Cancel only for a draft that is really waiting (none was before this turn, so any is from it).
    const drafted = await this.tasks.findPending(conversation.id);
    return this.postProcessAiReply(aiText, drafted);
  }

  /** Cancels the waiting draft and closes this conversation: the next message opens a new one, with no history or summary to read. */
  private async startFresh(conversation: Conversation): Promise<OutboundReply> {
    const pending = await this.tasks.findPending(conversation.id);
    if (pending) await this.tasks.cancel(pending.id, 'The person started the chat again');
    await this.prisma.conversation.update({ where: { id: conversation.id }, data: { status: ConversationStatus.CLOSED } });
    return { body: `Done, we start fresh.${pending ? ` Draft #${pending.taskNumber} is cancelled.` : ''} Send me an order, a bill or a question.`, buttons: MAIN_BUTTONS };
  }

  private async lastReply(conversationId: string): Promise<string | null> {
    const last = await this.prisma.message.findFirst({
      where: { conversationId, direction: MessageDirection.OUT },
      orderBy: { createdAt: 'desc' },
      select: { body: true },
    });
    return last?.body ?? null;
  }

  /** An answer that needs no AI call: a greeting, a tapped or typed question filled from live data, a how-to. */
  private freeAnswer(link: UserChannelLink, conversation: Conversation, text: string) {
    if (!this.freeAnswers || !text.trim()) return Promise.resolve(this.intents.match(text));
    return this.lastReplyForThanks(conversation, text).then((lastReply) =>
      this.freeAnswers!.tryAnswer({
        channel: 'WHATSAPP',
        companyId: link.companyId,
        userId: link.userId,
        text,
        loadUser: () => this.links.buildRequestUser(link),
        promptVersion: IN_APP_PROMPT_VERSION,
        lastReply,
      }),
    );
  }

  private lastReplyForThanks(conversation: Conversation, text: string): Promise<string | null> {
    return matchRule(text)?.name === 'thanks' ? this.lastReply(conversation.id) : Promise.resolve(null);
  }

  /**
   * The decision a message makes about the waiting draft, as the words that decide it. "approve", "cancel" and a tapped button
   * (which names the draft) always do. "ok", "no", "haan", "super" do only as an answer to the draft itself: after "pen stock" was
   * answered, "ok" thanks for the answer, and must not post the goods issue that waits behind it. Null: not a decision.
   */
  private async decisionWords(conversationId: string, pending: { taskNumber: number; type: string; payload: unknown; updatedAt: Date }, text: string): Promise<string | null> {
    const plain = parseDecision(text);
    if (plain && (/^(?:approve|confirm|reject|cancel|discard|dismiss)/i.test(text.trim()) || decisionTaskNumber(text) !== null)) return text;
    const said = plain ?? parseSpokenDecision(text);
    if (!said) return text;
    if (!plain && said === 'approve' && (nextChoice(pending) || (isReadingDraft(pending.payload) && draftBlockers(pending.payload).length > 0))) return text;
    const last = await this.prisma.message.findFirst({ where: { conversationId, direction: MessageDirection.OUT }, orderBy: { createdAt: 'desc' }, select: { body: true, createdAt: true } });
    if (last && last.createdAt > pending.updatedAt && !aboutDraft(last.body ?? '', pending.taskNumber)) return plain ? null : text;
    return plain ? text : said === 'approve' ? 'approve' : 'cancel';
  }

  /**
   * Attach context-aware quick-reply buttons to an AI response based on the
   * topic of the reply, so the user can naturally continue the conversation.
   */
  private postProcessAiReply(text: string, drafted?: { taskNumber: number; payload: unknown } | null): OutboundReply {
    if (drafted)                return { body: text, buttons: pendingButtons(drafted) };
    // A question waits for its answer: "Revenue" and "Snapshot" under it are only in the way.
    if (/[?？]/.test(text))      return { body: text };
    if (SNAPSHOT_RE.test(text)) return { body: text, buttons: SNAPSHOT_BUTTONS };
    if (INVOICE_RE.test(text))  return { body: text, buttons: INVOICE_BUTTONS };
    if (SALES_RE.test(text))    return { body: text, buttons: SALES_BUTTONS };
    if (STOCK_RE.test(text))    return { body: text, buttons: STOCK_BUTTONS };
    return { body: text };
  }

  async queueReply(conversation: Conversation, reply: OutboundReply): Promise<void> {
    await this.outbox.queueReply(conversation, reply);
  }

  /** @deprecated Use queueReply */
  async queueOutbound(conversation: Conversation, _to: string, body: string): Promise<void> {
    await this.outbox.queueText(conversation, body);
  }

  private async queueOutboundText(conversation: Conversation, body: string): Promise<void> {
    await this.outbox.queueText(conversation, body);
  }

  /** Words that may be the caption of photos just sent: not an approval, a button, or a command with its own answer. */
  private isNoteText(text: string): boolean {
    const t = text.trim();
    if (!t || parseDecision(t) !== null || parseChoice(t) || parseTap(t) || MenuService.recognises(t)) return false;
    if (/^(edit|retry)\b/i.test(t)) return false;
    return !this.usageCommand.detect(t) && !this.notifCommands.detect(t);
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
    // A redelivered LINK message already got its welcome the first time.
    if (await this.persistInbound(conversation, inbound)) await this.queueOutboundText(conversation, LINKED_REPLY);
  }

  /** A reply to a number with no account (inside Meta's 24-hour window, so plain text works); never fails the webhook. */
  private async replyToUnlinked(to: string, body: string): Promise<void> {
    if (!this.adapter.isConfigured()) return;
    await this.adapter.sendText({ to, body }).catch((err: Error) =>
      this.logger.warn(`Reply to unlinked number ending ${to.slice(-4)} failed: ${err.message}`),
    );
  }

  private async getOrCreateActiveConversation(link: UserChannelLink): Promise<Conversation> {
    // Two messages can be the user's first at once (Meta redelivers, a web send races a message).
    // The lock, like createDraftOnce, makes both find — or both make — the same one, never two.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa-link:${link.id}`}))`;
      const existing = await tx.conversation.findFirst({
        where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) return existing;
      return tx.conversation.create({
        data: { companyId: link.companyId, userChannelLinkId: link.id },
      });
    });
  }

  /** Saves the inbound message; null when it was already saved (Meta's redelivery lost the unique-index race). */
  private async persistInbound(conversation: Conversation, inbound: InboundText) {
    try {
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
    } catch (err) {
      if (isDuplicateMessageError(err)) return null;
      throw err;
    }
  }
}
