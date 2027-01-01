import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConversationService } from '../agent-platform/conversation/conversation.service';
import {
  AuditAction,
  Prisma,
  WhatsAppIntakeDocType,
  WhatsAppIntakeSenderKind,
  WhatsAppIntakeStatus,
  type WhatsAppIntakeDocument,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { StorageService } from '../../common/storage/storage.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { IntakeApplyError, IntakeApplyService, type AppliedRefs } from './intake-apply.service';
import { IntakeChannelsService } from './intake-channels.service';
import { hasErrors, type IntakeIssue } from './intake-checks';
import { IntakeEvaluateService, type IntakeMatches, type ManualChoices } from './intake-evaluate.service';
import { IntakeExtractionService } from './intake-extraction.service';
import { IntakeMediaError } from './intake-graph';
import { IntakeSendersService, type IntakeSender } from './intake-senders.service';
import {
  AUTO_MATCH,
  CANCEL_WORDS,
  CUSTOMER_TYPES,
  DOC_TYPE_LABEL,
  DOC_TYPE_OPTIONS,
  MAX_IMAGE_BYTES,
  MAX_PDF_BYTES,
  MEDIA_EXT,
  PLATFORM_CHANNEL,
  READ_OPTIONS,
  READ_WORDS,
  TYPE_READS,
  isReadAction,
  RATE_LIMIT,
  RATE_WINDOW_MS,
  PHOTO_WORDS_WINDOW_MS,
  START_WORDS,
  SUPPORTED_TYPES,
  photoIntent,
  WHATSAPP_INTAKE_QUEUE,
  parseChoice,
  readChoiceId,
  typeChoiceId,
  type ReadAction,
  type IntakeApplyJob,
  type IntakeExtractJob,
  type IntakeInboundJob,
  type IntakeJob,
} from './intake.constants';
import type { ExtractedData, PaymentReceiptData, PurchaseBillData } from './intake.schemas';
import { needsRecords, nextFix, parseFix, withFix, type FixAnswer } from './intake-questions';

/** A message as Meta's webhook delivers it (only the fields the engine reads). */
export type IntakeWebhookMessage = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
};

/** Statuses a document can be applied from. APPLYING only by a retry of the same job, or once it has gone stale. */
const APPLICABLE: WhatsAppIntakeStatus[] = [
  WhatsAppIntakeStatus.AWAITING_CONFIRMATION,
  WhatsAppIntakeStatus.NEEDS_REVIEW,
  WhatsAppIntakeStatus.FAILED,
];
/** An apply that saved nothing for this long has died (a worker crash): another may take it over. */
const STALE_APPLY_MS = 10 * 60_000;
/** Statuses that are finished: nothing more happens to them. */
const FINISHED: WhatsAppIntakeStatus[] = [WhatsAppIntakeStatus.APPLIED, WhatsAppIntakeStatus.REJECTED];

const json = (value: unknown) => (value === undefined || value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue));

/** BullMQ job ids cannot contain ':'. */
const jobId = (prefix: string, id: string) => `${prefix}-${id}`.replace(/[^A-Za-z0-9_.=-]/g, '_').slice(0, 200);

/**
 * The WhatsApp Document Engine. The webhook only hands messages over (claim: a quick dedupe and rate check, then a
 * queued job), and the worker does the rest: downloads and stores the file, asks what it is, reads it, matches and
 * checks it, asks the sender to confirm, and applies it. Every status change is saved as an event.
 */
@Injectable()
export class IntakeService {
  private readonly logger = new Logger(IntakeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly senders: IntakeSendersService,
    private readonly channels: IntakeChannelsService,
    private readonly extraction: IntakeExtractionService,
    private readonly evaluator: IntakeEvaluateService,
    private readonly applier: IntakeApplyService,
    private readonly audit: AuditService,
    @InjectQueue(WHATSAPP_INTAKE_QUEUE) private readonly queue: Queue<IntakeJob>,
    @Optional() private readonly assistant?: ConversationService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Webhook side: fast, no downloads, no AI.
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Takes the message if it is for the engine; true when it did (the caller then leaves it alone). A message Meta
   * sends again (a webhook retry) is taken and dropped. `companyId` is known for a workspace's own number.
   */
  async claim(channelKey: string, companyId: string | null, message: IntakeWebhookMessage): Promise<boolean> {
    const from = message.from?.replace(/\D/g, '');
    const waMessageId = message.id?.trim();
    if (!from || !waMessageId) return false;
    let job = this.inboundShape(message);
    // Other words are the assistant's, unless they say what a photo still waiting for its type is (checked below).
    const looseText = !job && message.type === 'text' && photoIntent(message.text?.body) ? message.text!.body!.trim().slice(0, 200) : null;
    if (!job && !looseText) return false;
    const ours = job?.type === 'choice';

    const sender = await this.senders.identify(channelKey, from, companyId);
    // Unknown numbers are never processed. A tap on one of our own buttons from them is simply dropped.
    if (!sender) return ours;
    const settings = await TenantContext.runWithSystemAccess(() =>
      this.prisma.whatsAppIntakeSettings.findUnique({ where: { companyId: sender.companyId }, select: { enabled: true } }),
    );
    if (!settings?.enabled) return ours;
    if (looseText) {
      // "Products need to add" just after a photo the menu asked about: it answers that question.
      if (sender.kind !== WhatsAppIntakeSenderKind.STAFF) return false;
      const session = await TenantContext.runWithSystemAccess(() =>
        this.prisma.whatsAppIntakeSession.findUnique({ where: { channelKey_phoneNumber: { channelKey, phoneNumber: from } } }),
      );
      if (!session?.pendingDocumentId || session.updatedAt.getTime() < Date.now() - PHOTO_WORDS_WINDOW_MS) return false;
      job = { kind: 'inbound', type: 'text', text: looseText };
    }
    if (!job) return false;
    if (job.type === 'text' && CANCEL_WORDS.test(job.text ?? '')) {
      // "cancel" is the engine's only while it is waiting on this person.
      const session = await TenantContext.runWithSystemAccess(() =>
        this.prisma.whatsAppIntakeSession.findUnique({ where: { channelKey_phoneNumber: { channelKey, phoneNumber: from } } }),
      );
      if (!session?.pendingDocType && !session?.pendingDocumentId && !session?.pendingReadAction) return false;
    }

    return TenantContext.run({ companyId: sender.companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        await this.prisma.whatsAppIntakeMessage.create({ data: { companyId: sender.companyId, waMessageId, channelKey, phoneNumber: from, type: job.type } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return true; // Meta sent it again.
        throw err;
      }
      const recent = await this.prisma.whatsAppIntakeMessage.count({
        where: { companyId: sender.companyId, phoneNumber: from, createdAt: { gte: new Date(Date.now() - RATE_WINDOW_MS) } },
      });
      if (recent > RATE_LIMIT) {
        this.logger.warn(`WhatsApp documents: number ending ${from.slice(-4)} of company ${sender.companyId} is over the rate limit; message dropped`);
        return true;
      }
      const data: IntakeInboundJob = { ...job, companyId: sender.companyId, channelKey, waMessageId, from };
      await this.queue.add('inbound', data, { jobId: jobId('in', waMessageId) });
      return true;
    });
  }

  /** What kind of engine message this is, or null when it is not one (it then goes where it went before). */
  private inboundShape(message: IntakeWebhookMessage): Omit<IntakeInboundJob, 'kind' | 'companyId' | 'channelKey' | 'waMessageId' | 'from'> & { kind: 'inbound' } | null {
    if (message.type === 'image' || message.type === 'document') {
      const media = message.type === 'image' ? message.image : message.document;
      const mime = (media?.mime_type ?? '').split(';')[0].trim().toLowerCase();
      if (!media?.id || !MEDIA_EXT[mime]) return null; // Spreadsheets and the like stay with the assistant.
      return { kind: 'inbound', type: message.type, mediaId: media.id, mimeType: mime, filename: message.document?.filename, caption: media.caption?.slice(0, 500) };
    }
    if (message.type === 'interactive') {
      const id = message.interactive?.list_reply?.id ?? message.interactive?.button_reply?.id;
      return parseChoice(id) || parseFix(id ?? '') ? { kind: 'inbound', type: 'choice', choiceId: id } : null;
    }
    if (message.type === 'button') return null;
    if (message.type === 'text' && message.text?.body) {
      const text = message.text.body.trim();
      if (START_WORDS.test(text) || CANCEL_WORDS.test(text)) return { kind: 'inbound', type: 'text', text: text.slice(0, 50) };
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Worker side.
  // ---------------------------------------------------------------------------------------------------------------

  async handleInbound(job: IntakeInboundJob): Promise<void> {
    const sender = await this.senders.identify(job.channelKey, job.from, job.channelKey === PLATFORM_CHANNEL ? null : job.companyId);
    if (!sender || sender.companyId !== job.companyId) return; // Unmapped since the message came in.
    const session = await this.prisma.whatsAppIntakeSession.upsert({
      where: { channelKey_phoneNumber: { channelKey: job.channelKey, phoneNumber: job.from } },
      create: { companyId: job.companyId, channelKey: job.channelKey, phoneNumber: job.from, lastInboundAt: new Date() },
      update: { companyId: job.companyId, lastInboundAt: new Date() },
    });
    if (job.type === 'text') return this.onText(job, sender, session);
    if (job.type === 'choice') return this.onChoice(job, sender, session);
    return this.onMedia(job, sender, session);
  }

  private allowedTypes(sender: IntakeSender): readonly WhatsAppIntakeDocType[] {
    return sender.kind === WhatsAppIntakeSenderKind.CUSTOMER ? CUSTOMER_TYPES : DOC_TYPE_OPTIONS.map((o) => o.type);
  }

  private reply(job: { companyId: string; channelKey: string; from: string }, text: string) {
    return this.channels.send(job.companyId, job.channelKey, job.from, { text });
  }

  private askType(job: IntakeInboundJob, sender: IntakeSender, body: string) {
    const allowed = this.allowedTypes(sender);
    const rows = DOC_TYPE_OPTIONS.filter((o) => allowed.includes(o.type)).map((o) => ({
      id: typeChoiceId(o.type),
      title: o.title,
      description: SUPPORTED_TYPES.includes(o.type) || this.assistantRead(sender, o.type) ? o.description : `${o.description} (coming soon)`,
    }));
    // Staff can also have a list read by the assistant (a purchase order, or new products) instead of the document engine.
    if (sender.kind === WhatsAppIntakeSenderKind.STAFF && this.assistant) {
      for (const o of READ_OPTIONS) rows.push({ id: readChoiceId(o.action), title: o.title, description: o.description });
    }
    return this.channels.send(job.companyId, job.channelKey, job.from, { text: body, list: { button: 'Choose type', rows } });
  }

  /** The assistant's reading for a type the document engine cannot read, when this sender can have it. */
  private assistantRead(sender: IntakeSender, type: WhatsAppIntakeDocType): ReadAction | undefined {
    return sender.kind === WhatsAppIntakeSenderKind.STAFF && this.assistant ? TYPE_READS[type] : undefined;
  }

  private async onText(job: IntakeInboundJob, sender: IntakeSender, session: { id: string; pendingDocumentId: string | null }): Promise<void> {
    if (CANCEL_WORDS.test(job.text ?? '')) {
      if (session.pendingDocumentId) {
        await this.transition(session.pendingDocumentId, WhatsAppIntakeStatus.REJECTED, { note: 'Cancelled on WhatsApp', from: [WhatsAppIntakeStatus.RECEIVED], patch: { rejectedReason: 'Cancelled by the sender' } });
      }
      await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocType: null, pendingDocumentId: null, pendingReadAction: null } });
      await this.reply(job, 'Cancelled. Send a photo of a document any time.');
      return;
    }
    if (session.pendingDocumentId && (await this.answerWithWords(job, sender, session, job.text, true))) return;
    await this.askType(job, sender, 'What will you send? Choose the type, then send the photo or PDF.');
  }

  private async onChoice(job: IntakeInboundJob, sender: IntakeSender, session: { id: string; pendingDocumentId: string | null }): Promise<void> {
    const fix = parseFix(job.choiceId ?? '');
    if (fix) return this.onFix(job, sender, fix.documentId, fix.answer);
    const choice = parseChoice(job.choiceId);
    if (!choice) return;
    if (choice.action === 'read') return this.onReadChoice(job, sender, session, choice.read);
    if (choice.action === 'type') {
      if (!this.allowedTypes(sender).includes(choice.type)) {
        await this.reply(job, 'You can send only payment receipts on this number.');
        return;
      }
      const read = this.assistantRead(sender, choice.type);
      if (read) return this.onReadChoice(job, sender, session, read);
      if (!SUPPORTED_TYPES.includes(choice.type)) {
        await this.reply(job, `${DOC_TYPE_LABEL[choice.type]} can't be read on WhatsApp yet; it's coming soon. Enter it on the website for now.`);
        return;
      }
      if (session.pendingDocumentId) {
        const doc = await this.prisma.whatsAppIntakeDocument.findFirst({
          where: { id: session.pendingDocumentId, companyId: job.companyId, phoneNumber: job.from, status: WhatsAppIntakeStatus.RECEIVED },
        });
        await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocumentId: null, pendingDocType: null } });
        if (doc) {
          await this.classify(doc.id, choice.type, job.from);
          await this.reply(job, `Reading your ${DOC_TYPE_LABEL[choice.type].toLowerCase()}…`);
          return;
        }
      }
      await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocType: choice.type } });
      await this.reply(job, `OK. Now send the photo or PDF of the ${DOC_TYPE_LABEL[choice.type].toLowerCase()}.`);
      return;
    }

    const doc = await this.prisma.whatsAppIntakeDocument.findFirst({ where: { id: choice.documentId, companyId: job.companyId, phoneNumber: job.from } });
    if (!doc) return;
    // Cancel also stands under a question, while the document still needs a check.
    const cancellable = choice.action === 'no' && doc.status === WhatsAppIntakeStatus.NEEDS_REVIEW;
    if (doc.status !== WhatsAppIntakeStatus.AWAITING_CONFIRMATION && !cancellable) {
      await this.reply(job, `That document is already ${statusWords(doc.status)}.`);
      return;
    }
    if (choice.action === 'no') {
      await this.transition(doc.id, WhatsAppIntakeStatus.REJECTED, { note: 'Cancelled on WhatsApp', actorUserId: sender.userId, from: [WhatsAppIntakeStatus.AWAITING_CONFIRMATION, WhatsAppIntakeStatus.NEEDS_REVIEW], patch: { rejectedReason: 'Cancelled by the sender' } });
      await this.reply(job, 'Cancelled: nothing was changed.');
      return;
    }
    if (choice.action === 'edit') {
      await this.transition(doc.id, WhatsAppIntakeStatus.NEEDS_REVIEW, { note: 'Sent to the WhatsApp Inbox to edit', actorUserId: sender.userId, from: [WhatsAppIntakeStatus.AWAITING_CONFIRMATION] });
      await this.reply(job, `Correct it in the WhatsApp Inbox, then approve it there: ${this.channels.webUrl(`/whatsapp-inbox?doc=${doc.id}`)}`);
      return;
    }
    // Confirm: only staff apply documents (a customer's always goes through the Inbox).
    if (sender.kind !== WhatsAppIntakeSenderKind.STAFF || !sender.userId) return;
    await this.enqueueApply({ kind: 'apply', companyId: job.companyId, documentId: doc.id, actorUserId: sender.userId, via: 'WHATSAPP' });
  }

  /** An answer to a question about a document that needs a check: kept as the Inbox keeps it, then the next question or Confirm. */
  private async onFix(job: IntakeInboundJob, sender: IntakeSender, documentId: string, answer: FixAnswer): Promise<void> {
    if (sender.kind !== WhatsAppIntakeSenderKind.STAFF) return;
    const doc = await this.prisma.whatsAppIntakeDocument.findFirst({ where: { id: documentId, companyId: job.companyId, phoneNumber: job.from } });
    if (!doc) return;
    if (doc.status !== WhatsAppIntakeStatus.NEEDS_REVIEW) {
      await this.reply(job, `That document is already ${statusWords(doc.status)}.`);
      return;
    }
    const manual = (doc.matches as { manual?: ManualChoices } | null)?.manual ?? {};
    const data = (doc.corrected ?? doc.extracted) as { lines?: unknown[] } | null;
    await this.check(doc.id, withFix(manual, answer, data?.lines?.length ?? 0));
    const again = await this.transition(doc.id, WhatsAppIntakeStatus.VALIDATED, { from: [WhatsAppIntakeStatus.NEEDS_REVIEW], note: 'Answered on WhatsApp', actorUserId: sender.userId });
    if (again) await this.evaluateAndAsk(doc.id, true);
  }

  private async onMedia(job: IntakeInboundJob, sender: IntakeSender, session: { id: string; pendingDocType: WhatsAppIntakeDocType | null; pendingDocumentId: string | null; pendingReadAction?: string | null }): Promise<void> {
    let doc: WhatsAppIntakeDocument;
    try {
      doc = await this.prisma.whatsAppIntakeDocument.create({
        data: {
          companyId: job.companyId,
          waMessageId: job.waMessageId,
          channelKey: job.channelKey,
          phoneNumber: job.from,
          senderKind: sender.kind,
          senderUserId: sender.userId,
          senderCustomerId: sender.customerId,
          mediaKey: '',
          mediaMime: job.mimeType ?? '',
          mediaBytes: 0,
          caption: job.caption ?? null,
          events: { create: { companyId: job.companyId, toStatus: WhatsAppIntakeStatus.RECEIVED, actorUserId: sender.userId, note: 'Received on WhatsApp' } },
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return; // Already taken in.
      throw err;
    }

    // Meta's media links last minutes: fetch and store the file now, privately, under the workspace's own prefix.
    try {
      const graph = await this.channels.graphFor(job.companyId, job.channelKey);
      if (!graph) throw new Error('No WhatsApp credentials for this number');
      const max = job.mimeType === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
      const media = await graph.downloadMedia(job.mediaId!, max);
      const mime = MEDIA_EXT[media.mimeType] ? media.mimeType : job.mimeType!;
      const key = `tenant-${job.companyId}/whatsapp-intake/${doc.id}/source.${MEDIA_EXT[mime]}`;
      await this.storage.writeBuffer(key, media.buffer, { companyId: job.companyId, contentType: mime });
      doc = await this.prisma.whatsAppIntakeDocument.update({ where: { id: doc.id }, data: { mediaKey: key, mediaMime: mime, mediaBytes: media.buffer.length } });
    } catch (err) {
      const message = err instanceof IntakeMediaError && err.reason === 'too_large' ? 'The file is too large (photos up to 5 MB, PDFs up to 10 MB).' : 'The file could not be downloaded from WhatsApp.';
      await this.transition(doc.id, WhatsAppIntakeStatus.FAILED, { note: message, patch: { error: `${message} ${(err as Error).message}`.slice(0, 1000) } });
      await this.reply(job, `${message} Please send it again.`);
      return;
    }

    const allowed = this.allowedTypes(sender);
    // The person already said "read this as a list": hand the stored photo to the assistant.
    if (isReadAction(session.pendingReadAction)) {
      await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingReadAction: null, pendingDocType: null, pendingDocumentId: null } });
      await this.handOver(job, sender, doc.id, session.pendingReadAction);
      return;
    }
    const known = session.pendingDocType ?? (allowed.length === 1 ? allowed[0] : null);
    if (known) {
      await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocType: null, pendingDocumentId: null } });
      await this.classify(doc.id, known, job.from);
      await this.reply(job, `Got it. Reading your ${DOC_TYPE_LABEL[known].toLowerCase()}…`);
      return;
    }
    // An earlier photo still waiting for its type is left in the Inbox; the newest one is asked about.
    await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocumentId: doc.id } });
    // Words sent with the photo may already say what it is.
    if (await this.answerWithWords(job, sender, { id: session.id, pendingDocumentId: doc.id }, job.caption)) return;
    await this.askType(job, sender, 'What is this document?');
  }

  /** Words that say what the waiting photo is: taken as the menu choice they match. False when they say nothing. */
  private async answerWithWords(job: IntakeInboundJob, sender: IntakeSender, session: { id: string; pendingDocumentId: string | null }, words: string | null | undefined, typed = false): Promise<boolean> {
    const intent = photoIntent(words);
    if (!intent) return false;
    if ('read' in intent) {
      if (sender.kind !== WhatsAppIntakeSenderKind.STAFF || !this.assistant) return false;
      // Typed words go with the photo ("for Ravi"); a caption is already on it.
      await this.onReadChoice(job, sender, session, intent.read, typed ? words ?? undefined : undefined);
      return true;
    }
    if (!this.allowedTypes(sender).includes(intent.type) || !SUPPORTED_TYPES.includes(intent.type)) return false;
    await this.onChoice({ ...job, type: 'choice', choiceId: typeChoiceId(intent.type) }, sender, session);
    return true;
  }

  /** "Read this as a list": for the photo already waiting, or (when none) for the next one sent. */
  private async onReadChoice(job: IntakeInboundJob, sender: IntakeSender, session: { id: string; pendingDocumentId: string | null }, read: ReadAction, words?: string): Promise<void> {
    if (sender.kind !== WhatsAppIntakeSenderKind.STAFF || !sender.userId || !this.assistant) {
      await this.reply(job, 'Only staff can have a list read this way.');
      return;
    }
    const label = READ_WORDS[read].label;
    if (session.pendingDocumentId) {
      const doc = await this.prisma.whatsAppIntakeDocument.findFirst({
        where: { id: session.pendingDocumentId, companyId: job.companyId, phoneNumber: job.from, status: WhatsAppIntakeStatus.RECEIVED },
      });
      await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingDocumentId: null, pendingDocType: null, pendingReadAction: null } });
      if (doc) {
        await this.handOver(job, sender, doc.id, read, words);
        return;
      }
    }
    await this.prisma.whatsAppIntakeSession.update({ where: { id: session.id }, data: { pendingReadAction: read, pendingDocType: null } });
    await this.reply(job, `OK. Now send the photo of the ${label}.`);
  }

  /** Gives a stored photo to the assistant's list reading; the document leaves the engine's queue. */
  private async handOver(job: IntakeInboundJob, sender: IntakeSender, documentId: string, read: ReadAction, words?: string): Promise<void> {
    const doc = await this.prisma.whatsAppIntakeDocument.findFirst({ where: { id: documentId, companyId: job.companyId } });
    const option = READ_WORDS[read];
    if (!doc || !doc.mediaKey || !sender.userId || !this.assistant) {
      await this.reply(job, 'I could not take that photo. Please send it again.');
      return;
    }
    const caption = [option.caption, doc.caption, words?.trim()].filter(Boolean).join('. ').slice(0, 500);
    const taken = await this.assistant.handOffPhoto({ companyId: job.companyId, from: job.from, waMessageId: doc.waMessageId, storageKey: doc.mediaKey, mimeType: doc.mediaMime, caption });
    if (!taken) {
      await this.reply(job, 'Link this number to the SoftdigitIMS assistant first, then send the photo again. It reads lists in your chat.');
      return;
    }
    await this.transition(doc.id, WhatsAppIntakeStatus.REJECTED, { note: 'Read as a list by the assistant', actorUserId: sender.userId, from: [WhatsAppIntakeStatus.RECEIVED], patch: { rejectedReason: 'Read as a list by the assistant' } });
  }

  private async classify(documentId: string, type: WhatsAppIntakeDocType, _from: string): Promise<void> {
    const doc = await this.transition(documentId, WhatsAppIntakeStatus.CLASSIFIED, { note: DOC_TYPE_LABEL[type], from: [WhatsAppIntakeStatus.RECEIVED], patch: { docType: type } });
    if (doc) await this.queue.add('extract', { kind: 'extract', companyId: doc.companyId, documentId } satisfies IntakeExtractJob, { jobId: jobId('ex', documentId) });
  }

  async handleExtract(job: IntakeExtractJob): Promise<void> {
    const doc = await this.prisma.whatsAppIntakeDocument.findFirst({ where: { id: job.documentId, companyId: job.companyId } });
    if (!doc?.docType) return;
    // A retry after the reading was saved but before it was checked: check it now, without reading (and paying) again.
    if ((doc.status === WhatsAppIntakeStatus.EXTRACTED || doc.status === WhatsAppIntakeStatus.VALIDATED) && doc.extracted) {
      await this.evaluateAndAsk(doc.id, true);
      return;
    }
    if (doc.status !== WhatsAppIntakeStatus.CLASSIFIED) return; // Done already, or moved on.
    const result = await this.extraction.extract({ ...doc, docType: doc.docType });
    const cost = {
      aiModel: result.model,
      aiInputTokens: { increment: result.usage.inputTokens },
      aiOutputTokens: { increment: result.usage.outputTokens },
      aiCostMicros: { increment: BigInt(result.usage.costMicros) },
    };
    if (!result.ok) {
      await this.transition(doc.id, WhatsAppIntakeStatus.FAILED, { note: result.message, from: [WhatsAppIntakeStatus.CLASSIFIED], patch: { error: result.message, ...cost } });
      await this.reply(
        doc_(doc),
        result.reason === 'unreadable'
          ? 'Sorry, the document could not be read clearly. Please send a sharper, straight photo in good light.'
          : (result.reply ?? 'Reading documents is not available right now. The photo is saved in the WhatsApp Inbox on the website.'),
      );
      return;
    }
    await this.transition(doc.id, WhatsAppIntakeStatus.EXTRACTED, { from: [WhatsAppIntakeStatus.CLASSIFIED], patch: { extracted: json(result.data), ...cost } });
    await this.evaluateAndAsk(doc.id, true);
  }

  /**
   * Matches and checks a document and saves the result, without changing its status (so it can run while the document
   * is being applied, and nothing else can take it meanwhile). `review`: a person must look at it first.
   */
  async check(documentId: string, manual?: ManualChoices): Promise<{ doc: WhatsAppIntakeDocument; issues: IntakeIssue[]; errors: boolean; review: boolean; summary: string } | null> {
    const doc = await this.prisma.whatsAppIntakeDocument.findUnique({ where: { id: documentId } });
    if (!doc?.docType || !doc.extracted) return null;
    const data = (doc.corrected ?? doc.extracted) as unknown as ExtractedData;
    const choices = manual ?? ((doc.matches as { manual?: ManualChoices } | null)?.manual ?? {});
    const shopId = await this.senderShop(doc);
    const evaluation = await this.evaluator.evaluate(doc.docType, data, { companyId: doc.companyId, shopId, senderCustomerId: doc.senderCustomerId }, choices);
    evaluation.issues.push(...(await this.duplicateIntake(doc, data)));
    const updated = await this.prisma.whatsAppIntakeDocument.update({
      where: { id: doc.id },
      data: { matches: json(evaluation.matches), validation: json(evaluation.issues), confidence: new Prisma.Decimal(evaluation.confidence.toFixed(4)), summary: evaluation.summary.slice(0, 1000) },
    });
    const errors = hasErrors(evaluation.issues);
    const review = doc.senderKind === WhatsAppIntakeSenderKind.CUSTOMER || errors || evaluation.confidence < AUTO_MATCH;
    return { doc: updated, issues: evaluation.issues, errors, review, summary: evaluation.summary };
  }

  /** After reading: checks the document, then asks the sender to confirm, sends it for review, or applies it. */
  async evaluateAndAsk(documentId: string, notify: boolean): Promise<WhatsAppIntakeDocument | null> {
    const checked = await this.check(documentId);
    if (!checked) return null;
    const { doc, issues, errors, review, summary } = checked;
    // Only from where the pipeline left it: a person may have corrected or rejected it in the Inbox meanwhile.
    const validated = await this.transition(doc.id, WhatsAppIntakeStatus.VALIDATED, {
      from: [WhatsAppIntakeStatus.EXTRACTED, WhatsAppIntakeStatus.VALIDATED],
      data: { issues: issues.length, confidence: Number(doc.confidence) },
    });
    if (!validated) return null;
    const docType = doc.docType!;
    if (review) {
      const updated = await this.transition(doc.id, WhatsAppIntakeStatus.NEEDS_REVIEW, { from: [WhatsAppIntakeStatus.VALIDATED], note: errors ? 'Needs a check' : doc.senderKind === WhatsAppIntakeSenderKind.CUSTOMER ? 'Sent by a customer' : 'Low confidence' });
      if (updated && notify) {
        const reasons = issues.filter((i) => i.severity === 'error').slice(0, 3).map((i) => `• ${i.message}`);
        const question = doc.senderKind === WhatsAppIntakeSenderKind.STAFF ? await this.question(doc, issues) : null;
        if (question) {
          const text = `${summary}\n\n👉 ${question.text}`;
          const cancel = { id: `wi:no:${doc.id}`, title: 'Cancel' };
          const short = question.options.length <= 2 && question.options.every((o) => o.title.length <= 20);
          await this.channels.send(doc.companyId, doc.channelKey, doc.phoneNumber, short ? { text, buttons: [...question.options, cancel] } : { text, list: { button: 'Choose', rows: [...question.options.slice(0, 9), cancel] } });
          return updated;
        }
        await this.reply(
          doc_(doc),
          doc.senderKind === WhatsAppIntakeSenderKind.CUSTOMER
            ? `Thank you. We have your ${DOC_TYPE_LABEL[docType].toLowerCase()} and will check it shortly.`
            : `${summary}\n\nThis needs a check before it is applied:\n${reasons.join('\n') || '• Some details could not be matched with confidence.'}\n\nOpen it: ${this.channels.webUrl(`/whatsapp-inbox?doc=${doc.id}`)}`,
        );
      }
      return updated;
    }

    const settings = await this.prisma.whatsAppIntakeSettings.findUnique({ where: { companyId: doc.companyId }, select: { autoConfirmTypes: true } });
    const auto = settings?.autoConfirmTypes.includes(docType) && doc.senderUserId && !issues.length;
    const updated = await this.transition(doc.id, WhatsAppIntakeStatus.AWAITING_CONFIRMATION, { from: [WhatsAppIntakeStatus.VALIDATED], note: auto ? 'Auto-confirm is on for this type' : undefined });
    if (!updated) return null;
    if (auto) {
      await this.enqueueApply({ kind: 'apply', companyId: doc.companyId, documentId: doc.id, actorUserId: doc.senderUserId!, via: 'AUTO' });
      return updated;
    }
    if (notify) {
      const warnings = issues.slice(0, 3).map((i) => `• ${i.message}`);
      await this.channels.send(doc.companyId, doc.channelKey, doc.phoneNumber, {
        text: `${summary}${warnings.length ? `\n\nNote:\n${warnings.join('\n')}` : ''}\n\nConfirm?`,
        buttons: [
          { id: `wi:ok:${doc.id}`, title: 'Confirm' },
          { id: `wi:edit:${doc.id}`, title: 'Edit' },
          { id: `wi:no:${doc.id}`, title: 'Cancel' },
        ],
      });
    }
    return updated;
  }

  /** The next thing a tap can settle on a document that needs a check. */
  private async question(doc: WhatsAppIntakeDocument, issues: IntakeIssue[]) {
    const matches = doc.matches as unknown as IntakeMatches | null;
    if (!matches) return null;
    const list = needsRecords(doc.docType, issues);
    const [suppliers, customers] = await Promise.all([
      list === 'suppliers' ? this.prisma.supplier.findMany({ where: { companyId: doc.companyId, isActive: true }, select: { id: true, supplierName: true }, orderBy: { updatedAt: 'desc' }, take: 8 }) : [],
      // Who owes money is who may have paid.
      list === 'customers'
        ? this.prisma.customer.findMany({ where: { shop: { companyId: doc.companyId }, isActive: true, invoices: { some: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } } }, select: { id: true, customerName: true }, orderBy: { updatedAt: 'desc' }, take: 9 })
        : [],
    ]);
    return nextFix(doc.id, (doc.corrected ?? doc.extracted) as unknown as ExtractedData, matches, issues, { suppliers: suppliers.map((s) => ({ id: s.id, name: s.supplierName })), customers: customers.map((c) => ({ id: c.id, name: c.customerName })) });
  }

  /**
   * The same bill (or payment reference) already sent in another WhatsApp message that is not finished or dropped. A
   * payment whose receipt was reversed since may be sent again.
   */
  private async duplicateIntake(doc: WhatsAppIntakeDocument, data: ExtractedData): Promise<IntakeIssue[]> {
    let path: string[] | null = null;
    let value: string | null = null;
    if (doc.docType === WhatsAppIntakeDocType.PURCHASE_BILL) {
      path = ['invoiceNumber'];
      value = (data as PurchaseBillData).invoiceNumber;
    } else if (doc.docType === WhatsAppIntakeDocType.PAYMENT_RECEIPT) {
      path = ['reference'];
      value = (data as PaymentReceiptData).reference;
    }
    if (!path || !value) return [];
    const others = await this.prisma.whatsAppIntakeDocument.findMany({
      where: {
        companyId: doc.companyId,
        docType: doc.docType,
        id: { not: doc.id },
        status: { notIn: [WhatsAppIntakeStatus.REJECTED, WhatsAppIntakeStatus.FAILED] },
        OR: [{ extracted: { path, equals: value } }, { corrected: { path, equals: value } }],
      },
      select: { id: true, status: true, appliedRefs: true },
      take: 20,
    });
    const receiptOf = (other: (typeof others)[number]) => (other.appliedRefs as AppliedRefs | null)?.paymentId;
    const receiptIds = others.flatMap((other) => receiptOf(other) ?? []);
    const reversed = receiptIds.length ? await this.prisma.paymentReceipt.findMany({ where: { id: { in: receiptIds }, reversedAt: { not: null } }, select: { id: true } }) : [];
    const standing = others.find((other) => !reversed.some((receipt) => receipt.id === receiptOf(other)));
    return standing
      ? [{ code: 'duplicate_document', severity: 'error', message: `This looks like a document already sent on WhatsApp (${value}, ${statusWords(standing.status)}).` }]
      : [];
  }

  /** The store a document lands in: the staff sender's own store, else the workspace's first. */
  private async senderShop(doc: WhatsAppIntakeDocument): Promise<string | null> {
    if (doc.senderUserId) {
      const user = await this.senders.requestUser(doc.senderUserId, doc.companyId);
      const shop = user?.shopId ?? user?.homeShopId ?? user?.accessibleShopIds?.[0] ?? null;
      if (shop) return shop;
    }
    const first = await this.prisma.shop.findFirst({ where: { companyId: doc.companyId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    return first?.id ?? null;
  }

  async enqueueApply(job: IntakeApplyJob): Promise<void> {
    // One apply job per document at a time; a finished one is not repeated (the document is APPLIED by then).
    await this.queue.add('apply', job, { jobId: jobId('ap', `${job.documentId}-${Date.now()}`) });
  }

  /**
   * Applies a document. Safe to run again: a finished document is left alone, and a half-applied one carries on from
   * its last saved step. `finalAttempt`: no retry follows, so a failure is final. `retry`: the queue running this same
   * job again after a failure, which may carry on a document it left APPLYING.
   */
  async handleApply(job: IntakeApplyJob, finalAttempt = true, retry = false): Promise<void> {
    const before = await this.prisma.whatsAppIntakeDocument.findUnique({ where: { id: job.documentId }, select: { status: true } });
    // Taking the document is one conditional update: of two applies at once, only one gets it.
    const claimed = await this.prisma.whatsAppIntakeDocument.updateMany({
      where: {
        id: job.documentId,
        companyId: job.companyId,
        OR: [
          { status: { in: APPLICABLE } },
          { status: WhatsAppIntakeStatus.APPLYING, ...(retry ? {} : { updatedAt: { lt: new Date(Date.now() - STALE_APPLY_MS) } }) },
        ],
      },
      data: { status: WhatsAppIntakeStatus.APPLYING },
    });
    if (!claimed.count) return; // Already applied or rejected: nothing to do (and nothing applied twice).
    const doc = (await this.prisma.whatsAppIntakeDocument.findUnique({ where: { id: job.documentId } }))!;
    await this.event(doc, before?.status ?? WhatsAppIntakeStatus.APPLYING, WhatsAppIntakeStatus.APPLYING, { actorUserId: job.actorUserId, note: `Applying (${job.via.toLowerCase()})` });

    const user = await this.senders.requestUser(job.actorUserId, job.companyId);
    const fail = async (message: string) => {
      await this.transition(doc.id, WhatsAppIntakeStatus.FAILED, { note: message, actorUserId: job.actorUserId, patch: { error: message.slice(0, 1000) } });
      if (job.via !== 'WEB') await this.reply(doc_(doc), `Could not apply it: ${message}\nOpen it: ${this.channels.webUrl(`/whatsapp-inbox?doc=${doc.id}`)}`);
    };
    if (!user) return fail('The person confirming no longer has access to this workspace.');

    let refs = (doc.appliedRefs ?? {}) as AppliedRefs;
    if (!Object.keys(refs).length) {
      // Nothing applied yet: check again, as stock, bills and balances may have changed since it was read. The
      // document stays APPLYING meanwhile, so no other apply can take it.
      const checked = await this.check(doc.id);
      // A person who approved it in the Inbox has looked at it: only errors stop it, not low confidence.
      const stop = !checked || checked.errors || (checked.review && job.via !== 'WEB');
      if (stop) {
        await this.transition(doc.id, WhatsAppIntakeStatus.NEEDS_REVIEW, { note: checked?.errors ? 'Still has problems to fix' : 'Needs a check first', actorUserId: job.actorUserId });
        if (job.via !== 'WEB') await this.reply(doc_(doc), `It needs a check before it can be applied: ${this.channels.webUrl(`/whatsapp-inbox?doc=${doc.id}`)}`);
        return;
      }
    }
    const fresh = (await this.prisma.whatsAppIntakeDocument.findUnique({ where: { id: doc.id } }))!;
    try {
      refs = await this.applier.apply(
        user,
        {
          id: fresh.id,
          companyId: fresh.companyId,
          docType: fresh.docType!,
          data: fresh.corrected ?? fresh.extracted,
          matches: fresh.matches as unknown as IntakeMatches,
          appliedRefs: refs,
          createdAt: fresh.createdAt,
        },
        async (stepRefs, note) => {
          await this.prisma.whatsAppIntakeDocument.update({ where: { id: fresh.id }, data: { appliedRefs: json(stepRefs) } });
          await this.event(fresh, WhatsAppIntakeStatus.APPLYING, WhatsAppIntakeStatus.APPLYING, { note, actorUserId: job.actorUserId, data: stepRefs });
        },
      );
    } catch (err) {
      const business = err instanceof IntakeApplyError || (err instanceof HttpException && err.getStatus() < 500);
      const message = err instanceof HttpException ? httpMessage(err) : (err as Error).message;
      if (business || finalAttempt) return fail(message);
      throw err; // A passing fault (database, network): the queue tries again and the steps carry on.
    }

    await this.transition(fresh.id, WhatsAppIntakeStatus.APPLIED, {
      note: 'Applied',
      actorUserId: job.actorUserId,
      patch: { appliedRefs: json(refs), confirmedById: job.actorUserId, confirmedVia: job.via, confirmedAt: new Date(), error: null },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.APPROVE,
      entityType: 'WHATSAPP_DOCUMENT',
      entityId: fresh.id,
      metadata: { docType: fresh.docType, via: job.via, refs } as Prisma.InputJsonValue,
    });
    if (job.via !== 'WEB' || fresh.senderKind === WhatsAppIntakeSenderKind.STAFF) await this.reply(doc_(fresh), this.doneText(fresh.docType!, refs));
  }

  private doneText(type: WhatsAppIntakeDocType, refs: AppliedRefs): string {
    if (type === WhatsAppIntakeDocType.PURCHASE_BILL) {
      return `Done. Stock received on goods receipt ${refs.goodsReceiptNumber ?? ''} and bill ${refs.supplierBillNumber ?? ''} entered${refs.supplierCreated ? ' (new supplier added)' : ''}.${refs.productCodes?.length ? ` New products: ${refs.productCodes.join(', ')}; their selling price is the cost until you change it.` : ''}\n${this.channels.webUrl(`/supplier-bills/${refs.supplierBillId}`)}`;
    }
    if (type === WhatsAppIntakeDocType.PAYMENT_RECEIPT) {
      return `Done. Payment ${refs.receiptNumber ?? ''} recorded.\n${this.channels.webUrl(`/payments/${refs.paymentId}`)}`;
    }
    return refs.customerCreated ? 'Done. New customer added.' : refs.customerUpdatedFields?.length ? `Done. Customer updated: ${refs.customerUpdatedFields.join(', ')}.` : 'This customer already has these details.';
  }

  /**
   * Moves a document to a status and records the event, in one transaction. With `from`, only from those statuses
   * (null when the document had moved on: a repeat does nothing).
   */
  async transition(
    documentId: string,
    to: WhatsAppIntakeStatus,
    options: { from?: WhatsAppIntakeStatus[]; note?: string; actorUserId?: string | null; data?: unknown; patch?: Prisma.WhatsAppIntakeDocumentUncheckedUpdateInput } = {},
  ): Promise<WhatsAppIntakeDocument | null> {
    const current = await this.prisma.whatsAppIntakeDocument.findUnique({ where: { id: documentId }, select: { id: true, status: true, companyId: true } });
    if (!current) return null;
    if (options.from && !options.from.includes(current.status)) return null;
    if (FINISHED.includes(current.status) && to !== current.status) return null;
    const [updated] = await this.prisma.$transaction([
      this.prisma.whatsAppIntakeDocument.update({ where: { id: documentId }, data: { ...(options.patch ?? {}), status: to } }),
      this.prisma.whatsAppIntakeEvent.create({
        data: { companyId: current.companyId, documentId, fromStatus: current.status, toStatus: to, actorUserId: options.actorUserId ?? null, note: options.note?.slice(0, 500) ?? null, data: json(options.data) },
      }),
    ]);
    return updated;
  }

  private async event(doc: { id: string; companyId: string }, from: WhatsAppIntakeStatus, to: WhatsAppIntakeStatus, options: { note?: string; actorUserId?: string | null; data?: unknown }) {
    await this.prisma.whatsAppIntakeEvent.create({
      data: { companyId: doc.companyId, documentId: doc.id, fromStatus: from, toStatus: to, actorUserId: options.actorUserId ?? null, note: options.note?.slice(0, 500) ?? null, data: json(options.data) },
    });
  }
}

/** Where to reply about a document: the number and channel it came from. */
function doc_(doc: { companyId: string; channelKey: string; phoneNumber: string }) {
  return { companyId: doc.companyId, channelKey: doc.channelKey, from: doc.phoneNumber };
}

export function statusWords(status: WhatsAppIntakeStatus): string {
  const words: Record<WhatsAppIntakeStatus, string> = {
    RECEIVED: 'received',
    CLASSIFIED: 'being read',
    EXTRACTED: 'read',
    VALIDATED: 'checked',
    AWAITING_CONFIRMATION: 'waiting for confirmation',
    NEEDS_REVIEW: 'waiting for a check in the WhatsApp Inbox',
    APPLYING: 'being applied',
    APPLIED: 'applied',
    REJECTED: 'cancelled',
    FAILED: 'failed',
  };
  return words[status];
}

function httpMessage(err: HttpException): string {
  const body = err.getResponse();
  if (typeof body === 'string') return body;
  const message = (body as { message?: unknown }).message;
  return Array.isArray(message) ? message.join('; ') : typeof message === 'string' ? message : err.message;
}
