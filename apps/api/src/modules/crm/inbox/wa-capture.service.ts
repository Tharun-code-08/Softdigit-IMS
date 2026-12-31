import { randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ChannelAccountStatus, ChatChannel, type CrmInbound, type Prisma } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantStorageService } from '../../../common/observability/tenant-storage.service';
import { toE164 } from '../../../common/otp/phone';
import { classifyFile, safeFileName } from '../../../common/record-comments/file-rules';
import { ClamavScannerService } from '../../../common/scanning/clamav-scanner.service';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntakeGraph } from '../../whatsapp-intake/intake-graph';
import { MetaGraphClient } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { CampaignSender } from '../campaigns/campaign-sender.service';
import { refusalOf } from '../campaigns/campaign-words';
import { CrmSetupService } from '../setup/crm-setup.service';
import { ArrivalService } from './arrival.service';
import { BRANCH_ROW, STATUSES_BEFORE, readMessage, reportedStatus, type ReportedStatus, type WaMessage } from './wa-payload';

/** The part of one `messages` change of Meta's webhook that concerns the inbox. */
export type CapturedChange = {
  messages?: WaMessage[];
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  statuses?: Array<{ id?: string; status?: string; errors?: Array<{ title?: string; message?: string; code?: number; error_data?: { details?: string } }> }>;
};

type Saved = { message?: WaMessage; profileName?: string | null; status?: NonNullable<CapturedChange['statuses']>[number] };
/** Minutes to wait after the message arrived, by how often it has failed: a fault of an hour loses nothing. */
const WAIT_MINUTES = [0, 1, 5, 15, 60, 240, 720, 1440];
const due = (now: Date): Prisma.CrmInboundWhereInput => ({
  processedAt: null,
  OR: WAIT_MINUTES.map((minutes, attempts) => ({ attempts, receivedAt: { lte: new Date(now.getTime() - minutes * 60_000) } })),
});
/** A report that matches nothing is given up after this many tries. */
const REPORT_TRIES = 3;
/** Files of one person fetched at once on arrival; more wait until somebody opens them. */
const MOST_FILES_A_DAY = 20;
const MOST_MEDIA_BYTES = 16 * 1024 * 1024;
// The database refuses a nul character, and a delivery that cannot be saved would be sent again for ever.
const json = (value: Saved) => JSON.parse(JSON.stringify(value, (_key, one: unknown) => (typeof one === 'string' ? one.replaceAll('\u0000', '') : one))) as Prisma.InputJsonValue;

/**
 * Takes the messages of a company's own WhatsApp number into its inbox (#1092). First they are only saved, so that
 * nothing is lost when a later step fails; then they are worked on, at once and again by the sweep.
 */
@Injectable()
export class WaCaptureService {
  private readonly logger = new Logger(WaCaptureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly modules: ModuleAccessService,
    private readonly setups: CrmSetupService,
    private readonly arrivals: ArrivalService,
    private readonly storage: AttachmentStorage,
    private readonly accounting: TenantStorageService,
    private readonly scanner: ClamavScannerService,
    private readonly campaigns: CampaignSender,
  ) {}

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  /** The company whose inbox takes what arrives on this number: its own active number, CRM and inbox on. */
  async inboxOf(phoneNumberId: string): Promise<string | null> {
    if (!phoneNumberId || this.business.isSharedNumber(phoneNumberId) || this.business.platformSender()?.phoneNumberId === phoneNumberId) return null;
    const account = await TenantContext.runWithSystemAccess(async () =>
      await this.prisma.channelAccount.findUnique({ where: { channel_phoneNumberId: { channel: ChatChannel.WHATSAPP, phoneNumberId } }, select: { companyId: true, status: true, company: { select: { isActive: true } } } }),
    );
    if (!account?.companyId || account.status !== ChannelAccountStatus.ACTIVE || !account.company?.isActive) return null;
    const companyId = account.companyId;
    if (!(await this.modules.isEnabled(companyId, null, 'crm'))) return null;
    const { document } = await this.in(companyId, () => this.setups.live(companyId));
    return document.features.inbox ? companyId : null;
  }

  /** Keeps the raw messages. Throws when that fails, so that Meta sends them again. */
  async save(phoneNumberId: string, change: CapturedChange): Promise<string | null> {
    const companyId = await this.inboxOf(phoneNumberId);
    if (!companyId) return null;
    const names = new Map((change.contacts ?? []).map((one) => [one.wa_id, one.profile?.name ?? null]));
    const rows = (change.messages ?? []).flatMap((message) => (message.id && message.from ? [{ externalId: message.id, payload: json({ message, profileName: names.get(message.from) ?? null }) }] : []));
    await this.in(companyId, async () => {
      if (rows.length > 0) await this.prisma.crmInbound.createMany({ data: rows.map((row) => ({ ...row, companyId, account: phoneNumberId })), skipDuplicates: true });
      for (const status of change.statuses ?? []) {
        // A report can be faster than our own note of the message's id: it then waits with the messages. Only while
        // a message is on its way: documents and questions report here too, and match nothing.
        if (!(await this.report(companyId, status)) && status.id && reportedStatus(status.status) && (await this.onItsWay(companyId))) {
          await this.prisma.crmInbound.createMany({ data: [{ companyId, account: phoneNumberId, externalId: `status:${status.id}:${status.status}`, payload: json({ status }) }], skipDuplicates: true });
        }
      }
    });
    return companyId;
  }

  private async onItsWay(companyId: string): Promise<boolean> {
    if ((await this.prisma.crmMessage.count({ where: { companyId, direction: 'OUT', status: 'SENDING', externalId: null } })) > 0) return true;
    return (await this.prisma.crmCampaignRecipient.count({ where: { companyId, state: 'SENDING' } })) > 0;
  }

  /** The same for a message of a campaign, which is in no chat until somebody answers it. */
  private async reportCampaign(companyId: string, externalId: string, status: ReportedStatus, code: number | undefined, reason: string): Promise<boolean> {
    const row = await this.prisma.crmCampaignRecipient.findUnique({ where: { companyId_externalId: { companyId, externalId } } });
    if (!row) return false;
    const now = new Date();
    if (status === 'FAILED') {
      // Meta takes a message first and says later that it did not reach the person. It is not sent again.
      if (row.state === 'SENT' && !row.deliveredAt) await this.prisma.crmCampaignRecipient.update({ where: { id: row.id }, data: { state: 'FAILED', sentAt: null, note: reason } });
      if (refusalOf(code) === 'stopped' && !row.stoppedAt) await this.campaigns.stopped(row);
    } else if (status !== 'SENT') {
      await this.prisma.crmCampaignRecipient.update({ where: { id: row.id }, data: { deliveredAt: row.deliveredAt ?? now, ...(status === 'READ' ? { readAt: row.readAt ?? now } : {}) } });
    }
    return true;
  }

  /** Moves a message of ours to what Meta reports. False when no message has this id. */
  private async report(companyId: string, event: NonNullable<CapturedChange['statuses']>[number]): Promise<boolean> {
    const status = reportedStatus(event.status);
    if (!status || !event.id) return false;
    const error = event.errors?.[0];
    const reason = (error?.error_data?.details || error?.message || error?.title || 'WhatsApp could not deliver it').slice(0, 300);
    const inCampaign = await this.reportCampaign(companyId, event.id, status, error?.code, reason);
    await this.prisma.crmMessage.updateMany({
      where: { companyId, externalId: event.id, direction: 'OUT', status: { in: [...STATUSES_BEFORE[status]] } },
      data: { status, ...(status === 'FAILED' ? { error: reason } : {}) },
    });
    return inCampaign || (await this.prisma.crmMessage.count({ where: { companyId, externalId: event.id } })) > 0;
  }

  /** What the document engine took (a bill photo, a tap on its buttons) is not part of any chat. */
  async skip(companyId: string, ids: ReadonlySet<string>): Promise<void> {
    if (ids.size === 0) return;
    await this.in(companyId, () => this.prisma.crmInbound.updateMany({ where: { companyId, externalId: { in: [...ids] }, processedAt: null }, data: { processedAt: new Date() } }));
  }

  /** Works on what was saved and is due. Never throws. */
  async process(companyId: string, now = new Date()): Promise<void> {
    try {
      await this.in(companyId, async () => {
        const rows = (status: boolean) => this.prisma.crmInbound.findMany({ where: { companyId, AND: [due(now), status ? { externalId: { startsWith: 'status:' } } : { NOT: { externalId: { startsWith: 'status:' } } }] }, orderBy: [{ receivedAt: 'asc' }, { externalId: 'asc' }], take: 200 });
        // In the order they were said: a stop and a start in one delivery must not change places.
        const said = (row: CrmInbound) => Number((row.payload as unknown as Saved).message?.timestamp) || 0;
        for (const row of (await rows(false)).sort((a, b) => said(a) - said(b))) await this.one(row);
        for (const row of await rows(true)) await this.one(row);
      });
    } catch (error) {
      this.logger.warn(`The WhatsApp inbox of company ${companyId} was not worked through: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async one(row: CrmInbound): Promise<void> {
    const saved = row.payload as unknown as Saved;
    try {
      if (saved.status) {
        const done = await this.report(row.companyId, saved.status);
        await this.prisma.crmInbound.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, ...(done || row.attempts + 1 >= REPORT_TRIES ? { processedAt: new Date() } : {}) } });
        return;
      }
      const message = saved.message!;
      // Meta names numbers without the plus.
      const from = toE164(`+${message.from}`);
      const { document: setup } = await this.setups.live(row.companyId);
      const seconds = Number(message.timestamp);
      const taken = from
        ? await this.prisma.$transaction(async (tx) => {
          // Two workers at once: the first one does it.
          const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_inbound WHERE id = ${row.id}::uuid AND processed_at IS NULL FOR UPDATE SKIP LOCKED`;
          if (free.length === 0) return null;
          const result = await this.arrivals.receive(tx, setup, { companyId: row.companyId, account: row.account, externalId: row.externalId, from, profileName: saved.profileName ?? null, at: seconds > 0 ? new Date(seconds * 1000) : row.receivedAt, message: readMessage(message) });
          await tx.crmInbound.update({ where: { id: row.id }, data: { processedAt: new Date() } });
          return result;
        }, { timeout: 30_000 })
        : null;
      if (!from) await this.prisma.crmInbound.update({ where: { id: row.id }, data: { processedAt: new Date(), error: 'Not a number we can read' } });
      // Not waited for: Meta wants its answer soon, and a file can take long.
      if (taken) void this.fetchMedia(row.companyId, taken.id, true);
      if (taken?.askBranch) await this.askBranch(row.companyId, row.account, from!);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`WhatsApp message ${row.externalId} of company ${row.companyId} was not taken in: ${reason}`);
      await this.prisma.crmInbound.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, error: reason.slice(0, 500) } });
    }
  }

  /** "Which branch?", as a list the person taps. It goes out inside the 24 hours their message opened. */
  private async askBranch(companyId: string, phoneNumberId: string, to: string): Promise<void> {
    try {
      const account = await this.business.senderAccount(phoneNumberId);
      if (!account || account.ownerCompanyId !== companyId) return;
      const shops = await this.prisma.shop.findMany({ where: { companyId, isActive: true }, orderBy: { shopName: 'asc' }, take: 10, select: { id: true, shopName: true } });
      await this.graph.sendList(account.phoneNumberId, account.accessToken(), to.replace(/\D/g, ''), 'Which branch are you asking?', 'Choose a branch', shops.map((shop) => ({ id: `${BRANCH_ROW}${shop.id}`, title: shop.shopName.slice(0, 24) })));
    } catch (error) {
      this.logger.warn(`The branch of a chat of company ${companyId} was not asked: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * The file of a message, fetched into private storage. Meta keeps it for some weeks: a failure is tried again on
   * opening. It comes from a stranger: the same rules as for files of comments, and a program is not kept at all.
   */
  async fetchMedia(companyId: string, messageId: string, onArrival = false): Promise<void> {
    const message = await this.prisma.crmMessage.findFirst({ where: { id: messageId, companyId, mediaId: { not: null }, storageKey: null }, include: { conversation: { select: { account: true } } } });
    if (!message || !this.storage.configured()) return;
    if (onArrival && (await this.prisma.crmMessage.count({ where: { companyId, conversationId: message.conversationId, mediaType: { not: null }, direction: 'IN', createdAt: { gte: new Date(Date.now() - 86_400_000) } } })) > MOST_FILES_A_DAY) return;
    try {
      const account = await this.business.senderAccount(message.conversation.account);
      if (!account || account.ownerCompanyId !== companyId) return;
      const graph = new IntakeGraph({ apiUrl: this.graph.baseUrl(), phoneNumberId: account.phoneNumberId, accessToken: account.accessToken() });
      const file = await graph.downloadMedia(message.mediaId!, MOST_MEDIA_BYTES);
      const name = safeFileName(message.fileName ?? `${message.kind}.${file.mimeType.split('/')[1]?.split(';')[0] ?? 'bin'}`);
      let contentType: string;
      try {
        contentType = classifyFile(file.buffer, name).contentType;
        await this.scanner.scan(file.buffer, `CRM chat file ${message.id}`);
      } catch (refusal) {
        if (!(refusal instanceof HttpException) || refusal.getStatus() >= 500) throw refusal;
        await this.prisma.crmMessage.update({ where: { id: message.id }, data: { mediaId: null, error: 'This file was not kept: it is not a kind that is safe to open' } });
        return;
      }
      await this.keep(companyId, message.id, file.buffer, contentType === 'application/octet-stream' ? file.mimeType : contentType);
    } catch (error) {
      this.logger.warn(`The file of message ${message.id} was not fetched: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Stores a file of a message under its own prefix, counted like every stored file. */
  async keep(companyId: string, messageId: string, content: Buffer, contentType: string): Promise<void> {
    // A new key each time: the accounting refuses to write an unfinished one again.
    const key = `tenant-${companyId}/crm-chat/${messageId}/${randomUUID()}`;
    await this.accounting.store(companyId, this.storage.kind(), key, content, () => this.storage.put(key, content, contentType), () => this.storage.remove(key));
    await this.prisma.crmMessage.update({ where: { id: messageId }, data: { storageKey: key, sizeBytes: content.length, mediaType: contentType } });
  }

  /** What failed or was cut off is taken up again. Called for every company with something waiting. */
  async sweep(now = new Date()): Promise<void> {
    const waiting = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmInbound.groupBy({ by: ['companyId'], where: due(now) }));
    for (const { companyId } of waiting) await this.process(companyId, now);
    // Done ones are kept a week, for looking into a fault.
    await TenantContext.runWithSystemAccess(async () => await this.prisma.crmInbound.deleteMany({ where: { processedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } }));
  }
}
