import { InjectQueue } from '@nestjs/bullmq';
import { createHash } from 'crypto';
import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelLinkStatus, ChatMessageStatus, MessageDirection, type Conversation, type Message, type Prisma, type UserChannelLink } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { StorageService } from '@/common/storage/storage.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { AiOrchestratorService, type PhotoReply } from '../ai/ai-orchestrator.service';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES, inspectPhotos } from '../assistant/attachment-inspection';
import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';
import { MediaError, WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { LinkService } from '../link/link.service';
import { ReadingTurnService } from '../reading/reading-turn.service';
import { DraftChoiceService } from '../choices/draft-choice.service';
import { PHOTO_CHOICES, choiceId } from '../reading/photo-intent';
import { WhatsAppOutboxService } from './whatsapp-outbox.service';
import { isDuplicateMessageError } from './message-errors';

export const READING_QUEUE = 'ai-reading';
export type PhotoJob = { messageId: string; /** When it was first put off because the person had another question open. */ waitingSince?: number };

/** What a photo or PDF sent on WhatsApp is called in `messages.type` while it waits to be read. Text typed with them is `note`. */
const PHOTO_TYPES = ['image', 'document'];
const NOTE_TYPE = 'note';
const DEFAULT_WINDOW_MS = 4_000;
/** A photo still waiting after this long is stuck, not part of an album: texts are no longer held as its note. */
const NOTE_HOLD_MS = 90_000;

export type InboundPhoto = {
  waMessageId: string;
  from: string;
  kind: 'image' | 'document';
  /** Meta's id for the file, to download it; or `storageKey` when it is already stored (handed over by the document menu). */
  mediaId?: string;
  storageKey?: string;
  mimeType: string;
  filename?: string;
  caption?: string;
  timestamp?: Date;
};

type StoredPhoto = { mediaId?: string; storageKey?: string; mimeType?: string; filename?: string; caption?: string };

/** The same job always gets the same turn id, so a retry finds the reading its first attempt made. */
export function turnIdFor(messageId: string): string {
  const h = createHash('sha1').update(`wa-photo-turn:${messageId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Approve / Edit / Cancel bound to one task (an old tap cannot decide a newer draft). */
export function draftButtons(taskNumber: number, blocked: boolean): [QuickReply, ...QuickReply[]] {
  const edit = { id: `edit #${taskNumber}`, title: '✏️ Edit' };
  const cancel = { id: `cancel #${taskNumber}`, title: '❌ Cancel' };
  // A draft that cannot be approved yet offers to fill in just what it is missing, in a form (or as words to type).
  return blocked ? [{ id: `fill #${taskNumber}`, title: '📝 Fill in' }, edit, cancel] : [{ id: `approve #${taskNumber}`, title: '✅ Approve' }, edit, cancel];
}

/** A photo turn's result as the WhatsApp message: its text, the buttons that go with it, and the readings kept with it. */
export function photoReplyToOutbound(reply: PhotoReply, extra = ''): OutboundReply {
  const body = extra ? `${reply.body}\n\n${extra}` : reply.body;
  const payload = reply.readings.length ? { readings: reply.readings } : undefined;
  const action = reply.action;
  if (action.kind === 'draft') {
    return { body, buttons: draftButtons(action.taskNumber, action.blocked), prompt: action.blocked ? `Task #${action.taskNumber} needs a fix first. What next?` : `Task #${action.taskNumber}: approve it?`, ...(payload ? { payload } : {}) };
  }
  if (action.kind === 'choose') {
    // Every paper a photo can become, in one list (buttons stop at three); what the paper looks like is first.
    const first = (c: (typeof PHOTO_CHOICES)[number]) => action.suggested.indexOf(c.action);
    const ordered = [...PHOTO_CHOICES].sort((a, b) => (first(a) === -1 ? 99 : first(a)) - (first(b) === -1 ? 99 : first(b)));
    const rows = ordered.map((c) => ({ id: choiceId(action.reading, c.action), title: c.title, description: c.description }));
    return { body, list: { buttonText: 'Choose', rows, sectionTitle: 'What is this paper?', prompt: 'What is this paper?' }, ...(payload ? { payload } : {}) };
  }
  return { body, ...(payload ? { payload } : {}) };
}

/**
 * Photos and PDFs sent on WhatsApp. Each one is saved the moment it arrives (so it is never lost to a restart) and a
 * delayed job is queued for it. When the job fires it reads everything the person sent together, as one note: an
 * album is several photos in a few seconds, and whatever they typed with them ("make a PO") is that note's caption.
 * One reading, one charge, one reply. The job retries on failure; a retry reuses the reading its first attempt made.
 */
@Injectable()
export class WhatsAppPhotoService {
  private readonly logger = new Logger(WhatsAppPhotoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly adapter: WhatsAppAdapter,
    private readonly orchestrator: AiOrchestratorService,
    private readonly reading: ReadingTurnService,
    private readonly outbox: WhatsAppOutboxService,
    private readonly links: LinkService,
    @InjectQueue(READING_QUEUE) private readonly queue: Queue<PhotoJob>,
    private readonly storage: StorageService,
    @Optional() @Inject(DraftChoiceService) private readonly choices: DraftChoiceService | null = null,
  ) {}

  /** How long to wait for more photos of the same note (WHATSAPP_ALBUM_WINDOW_MS, default 4 s). */
  windowMs(): number {
    const raw = Number(this.config.get<string | number>('WHATSAPP_ALBUM_WINDOW_MS'));
    return Number.isFinite(raw) && raw >= 0 ? Math.min(raw, 30_000) : DEFAULT_WINDOW_MS;
  }

  /** Where this chat opens on the web, to edit and approve its draft there; empty when the web address is not set. */
  webLink(conversationId: string): string {
    const base = String(this.config.get<string>('PUBLIC_WEB_URL') ?? '').trim().replace(/\/+$/, '');
    return base ? `Edit it on the web: ${base}/?assistant=${conversationId}` : '';
  }

  /** Saves a photo the person sent and queues its reading. */
  async receive(link: UserChannelLink, conversation: Conversation, inbound: InboundPhoto): Promise<void> {
    const label = inbound.kind === 'image' ? '[photo]' : `[file: ${(inbound.filename ?? 'file').slice(0, 80)}]`;
    const caption = inbound.caption?.trim().slice(0, 500) || undefined;
    const stored: StoredPhoto = { mediaId: inbound.mediaId, storageKey: inbound.storageKey, mimeType: inbound.mimeType, filename: inbound.filename, caption };
    let message: Message;
    try {
      [message] = await this.prisma.$transaction([
        this.prisma.message.create({
          data: {
            conversationId: conversation.id,
            direction: MessageDirection.IN,
            waMessageId: inbound.waMessageId || null,
            type: inbound.kind,
            body: caption ? `${label} ${caption}` : label,
            payload: stored as Prisma.InputJsonValue,
            status: ChatMessageStatus.RECEIVED,
          },
        }),
        this.prisma.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: inbound.timestamp ?? new Date() } }),
      ]);
    } catch (err) {
      // The same photo arrived twice: the first copy already has its reading job.
      if (isDuplicateMessageError(err)) return;
      throw err;
    }
    void this.links.touchLastSeen(link).catch(() => undefined);
    // The double tick and "typing…" tell the person it arrived and is being worked on, long before the reply.
    if (inbound.waMessageId) void this.adapter.markRead(inbound.waMessageId, { typing: true });
    await this.queue.add('collect', { messageId: message.id }, { delay: this.windowMs(), jobId: `photo-${message.id}`, attempts: 3, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: 200, removeOnFail: 500 });
  }

  /** True while photos the person just sent are waiting to be read: what they type now belongs with them. */
  async hasWaitingPhotos(conversationId: string): Promise<boolean> {
    const count = await this.prisma.message.count({
      where: { conversationId, direction: MessageDirection.IN, type: { in: PHOTO_TYPES }, status: ChatMessageStatus.RECEIVED, createdAt: { gte: new Date(Date.now() - NOTE_HOLD_MS) } },
    });
    return count > 0;
  }

  /** Marks a text message as the caption of the photos that are waiting. */
  async markAsNote(messageId: string): Promise<void> {
    await this.prisma.message.update({ where: { id: messageId }, data: { type: NOTE_TYPE } });
  }

  /** The company a queued job belongs to (looked up before any company context exists). */
  async companyOf(messageId: string): Promise<string | null> {
    const row = await TenantContext.runWithSystemAccess(() => this.prisma.message.findUnique({ where: { id: messageId }, select: { conversation: { select: { companyId: true } } } }));
    return row?.conversation.companyId ?? null;
  }

  /** Whether another question of the person who sent this photo is open. Call it with system access. */
  async waitsStill(messageId: string): Promise<boolean> {
    const row = await this.prisma.message.findUnique({ where: { id: messageId }, select: { conversation: { select: { userChannelLink: { select: { userId: true } } } } } });
    return row !== null && (await this.orchestrator.busy(row.conversation.userChannelLink.userId, turnIdFor(messageId)));
  }

  /**
   * The job: read the photos of one note and answer. Throws to be retried (a download that failed, a database error,
   * a provider crash); answers the person and returns for anything a retry cannot fix. True when the job has to run again in
   * a moment: with `mayWait` the photos are read after another question of the person that is still open. They are taken
   * together before that, so that photos sent meanwhile are a note of their own, and nothing is downloaded yet.
   */
  async collect(messageId: string, { mayWait = false }: { mayWait?: boolean } = {}): Promise<boolean> {
    const first = await this.prisma.message.findUnique({ where: { id: messageId }, include: { conversation: { include: { userChannelLink: true } } } });
    if (!first) return false;
    const conversation = first.conversation;
    const link = conversation.userChannelLink;
    const turnId = turnIdFor(messageId);
    const photoWhere = { conversationId: conversation.id, direction: MessageDirection.IN, type: { in: PHOTO_TYPES } };

    let batch = await this.prisma.message.findMany({ where: { ...photoWhere, turnId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!batch.length) {
      // A newer photo is waiting: its own job reads everything together.
      const newer = await this.prisma.message.count({ where: { ...photoWhere, status: ChatMessageStatus.RECEIVED, createdAt: { gt: first.createdAt } } });
      if (newer > 0) return false;
      const waiting = await this.prisma.message.findMany({ where: { ...photoWhere, status: ChatMessageStatus.RECEIVED, createdAt: { lte: first.createdAt } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      if (!waiting.length) return false;
      const max = this.reading.maxPhotos();
      const take = waiting.slice(0, max);
      const claimed = await this.prisma.message.updateMany({ where: { id: { in: take.map((m) => m.id) }, status: ChatMessageStatus.RECEIVED }, data: { status: ChatMessageStatus.QUEUED, turnId } });
      if (claimed.count === 0) return false;
      const extra = waiting.slice(max);
      if (extra.length) await this.prisma.message.updateMany({ where: { id: { in: extra.map((m) => m.id) } }, data: { status: ChatMessageStatus.READ, turnId } });
      await this.prisma.message.updateMany({
        where: { conversationId: conversation.id, direction: MessageDirection.IN, type: NOTE_TYPE, status: ChatMessageStatus.RECEIVED, createdAt: { gte: take[0]!.createdAt } },
        data: { status: ChatMessageStatus.QUEUED, turnId },
      });
      batch = await this.prisma.message.findMany({ where: { ...photoWhere, turnId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    }
    // Already answered (a job that ran again after it finished).
    if (batch.every((m) => m.status === ChatMessageStatus.READ)) return false;
    // The photos beyond what one paper may have count as read from the start, so that a later run still knows how many there were.
    const leftOut = batch.filter((m) => m.status === ChatMessageStatus.READ).length;
    batch = batch.filter((m) => m.status !== ChatMessageStatus.READ);

    if (link.status !== ChannelLinkStatus.ACTIVE) {
      await this.finish(conversation.id, turnId, ChatMessageStatus.FAILED);
      return false;
    }
    if (mayWait && (await this.orchestrator.busy(link.userId, turnId))) return true;
    const notes = await this.prisma.message.findMany({ where: { conversationId: conversation.id, direction: MessageDirection.IN, type: NOTE_TYPE, turnId }, orderBy: { createdAt: 'asc' } });
    const caption = [...batch.map((m) => (m.payload as StoredPhoto | null)?.caption), ...notes.map((n) => n.body)]
      .filter((t): t is string => Boolean(t?.trim()))
      .join('\n')
      .slice(0, 500);

    const last = batch[batch.length - 1]!;
    if (last.waMessageId) void this.adapter.markRead(last.waMessageId, { typing: true });

    const prepared = await this.download(conversation, batch);
    if (!prepared) {
      await this.finish(conversation.id, turnId, ChatMessageStatus.FAILED);
      return false;
    }
    const reply = await this.orchestrator.respondToPhotos(link, conversation, {
      attachments: prepared,
      caption,
      turnId,
      excludeMessageId: last.id,
      sourceMessageIds: batch.map((message) => message.id),
    });
    if (reply.busy) {
      // Another question got in first. After a long wait it counts as a try that failed, and in the end the person is told.
      if (mayWait) return true;
      throw new Error('The photos were not read: another question of the person is still open');
    }
    const extra = leftOut ? `I read the first ${batch.length} photos. ${leftOut} more ${leftOut === 1 ? 'was' : 'were'} left out: send ${leftOut === 1 ? 'it' : 'them'} again in a new message.` : '';
    const webLink = reply.action.kind === 'draft' ? this.webLink(conversation.id) : '';
    const out = photoReplyToOutbound(reply, [extra, webLink].filter(Boolean).join('\n\n'));
    // A draft still missing something (a warehouse, where to store it) asks for it here, to tap.
    await this.outbox.queueReply(conversation, this.choices ? await this.choices.offer(conversation.id, out) : out);
    await this.finish(conversation.id, turnId, ChatMessageStatus.READ);
    return false;
  }

  /** The job failed on its last try: tell the person plainly, and free their photos to be sent again. */
  async giveUp(messageId: string): Promise<void> {
    const first = await this.prisma.message.findUnique({ where: { id: messageId }, include: { conversation: { include: { userChannelLink: true } } } });
    if (!first) return;
    const turnId = turnIdFor(messageId);
    const batch = await this.prisma.message.count({ where: { conversationId: first.conversationId, turnId, direction: MessageDirection.IN, type: { in: PHOTO_TYPES } } });
    if (!batch) return; // another job took these photos
    await this.finish(first.conversationId, turnId, ChatMessageStatus.FAILED);
    if (first.conversation.userChannelLink.status === ChannelLinkStatus.ACTIVE) {
      await this.outbox.queueText(first.conversation, 'I could not read your photo just now. Nothing was created. Please send it again in a few minutes.').catch((err: Error) => this.logger.warn(`Could not tell a person their photo failed: ${err.message}`));
    }
  }

  /** The photos downloaded and checked, or null when the person was told why not. Throws for what a retry may fix. */
  private async download(conversation: Conversation, batch: Message[]): Promise<AiAttachment[] | null> {
    const files: Array<{ originalname: string; buffer: Buffer; size: number }> = [];
    for (const [index, message] of batch.entries()) {
      const stored = (message.payload ?? {}) as StoredPhoto;
      if (!stored.mediaId && !stored.storageKey) continue;
      const mime = (stored.mimeType ?? '').split(';')[0]!.trim().toLowerCase();
      const limit = mime === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
      try {
        const buffer = stored.storageKey ? await this.storage.readBuffer(stored.storageKey) : (await this.adapter.downloadMedia(stored.mediaId!, limit)).buffer;
        const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
        files.push({ originalname: stored.filename?.trim() || `${message.type === 'document' ? 'document' : 'photo'}-${index + 1}.${ext}`, buffer, size: buffer.length });
      } catch (err) {
        if (err instanceof MediaError) {
          await this.outbox.queueText(conversation, err.reason === 'too_large' ? 'That file is too large. Photos can be up to 5 MB and PDFs up to 10 MB.' : 'I couldn’t download that file from WhatsApp. Please send it again.');
          return null;
        }
        throw err;
      }
    }
    try {
      return inspectPhotos(files);
    } catch (err) {
      // Only the refusals the inspector wrote for people may go out; anything else is a general line.
      await this.outbox.queueText(
        conversation,
        err instanceof BadRequestException ? err.message : 'That file could not be read. Please send it again as a clear photo (JPG, PNG) or a PDF.',
      );
      return null;
    }
  }

  private async finish(conversationId: string, turnId: string, status: ChatMessageStatus): Promise<void> {
    await this.prisma.message.updateMany({ where: { conversationId, turnId, direction: MessageDirection.IN, type: { in: [...PHOTO_TYPES, NOTE_TYPE] } }, data: { status } });
  }
}
