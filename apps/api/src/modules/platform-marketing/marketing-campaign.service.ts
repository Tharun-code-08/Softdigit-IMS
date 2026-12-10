import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketingCampaignStatus, MarketingRecipientStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { SuppressedRecipientError } from '../../common/mail/mail-failure';
import { MailService } from '../../common/mail/mail.service';
import { renderCampaignEmail, type CampaignContent } from '../../common/mail/platform/marketing-campaign.template';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailPreferencesService } from '../email-preferences/email-preferences.service';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { runOnce } from '../platform/platform-once';
import { MarketingAudienceService } from './marketing-audience.service';
import type { CreateCampaignDto, UpdateCampaignDto } from './dto/marketing.dto';
import { MARKETING_MAIL_QUEUE, type MarketingSegment } from './marketing.constants';

const TERMINAL: MarketingCampaignStatus[] = [MarketingCampaignStatus.SENT, MarketingCampaignStatus.CANCELLED];
const ENQUEUE_BATCH = 500;

export type MarketingReadiness = {
  /** The kill switch (MARKETING_SEND_ENABLED). Off until the AWS setup is done. */
  sendingEnabled: boolean;
  /** What is missing before an email can go out at all (a test needs this empty). */
  setupProblems: string[];
  canTest: boolean;
  /** A real send needs the setup complete AND sending switched on. */
  canSend: boolean;
};

export type DeliverOutcome = 'sent' | 'failed' | 'skipped' | 'disabled' | 'not-queued' | 'campaign-not-sending' | 'claimed-elsewhere';

/** Campaigns written in the Control Center and sent to people who asked for news and offers (mail plan 3.1). */
@Injectable()
export class MarketingCampaignService {
  private readonly logger = new Logger(MarketingCampaignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly audience: MarketingAudienceService,
    private readonly preferences: EmailPreferencesService,
    @InjectQueue(MARKETING_MAIL_QUEUE) private readonly queue: Queue,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  private env(key: string): string | undefined {
    const value = this.config.get<string>(key) ?? process.env[key];
    return value && String(value).trim() ? String(value).trim() : undefined;
  }

  // ---- readiness and the kill switch -------------------------------------------------------

  /** Campaigns send only while MARKETING_SEND_ENABLED is exactly "true". Read at every send, so it works as a kill switch. */
  sendingEnabled(): boolean {
    return this.env('MARKETING_SEND_ENABLED')?.toLowerCase() === 'true';
  }

  postalAddress(): string | null {
    return this.env('MARKETING_POSTAL_ADDRESS') ?? null;
  }

  readiness(): MarketingReadiness {
    const setupProblems: string[] = [];
    if (!this.mail.isConfigured()) setupProblems.push('Outgoing mail is not configured.');
    if (!this.mail.marketingSettings()) setupProblems.push('MARKETING_FROM and MARKETING_SES_CONFIGURATION_SET are not both set.');
    if (!this.postalAddress()) setupProblems.push('MARKETING_POSTAL_ADDRESS is not set: commercial email must show a postal address.');
    const sendingEnabled = this.sendingEnabled();
    return { sendingEnabled, setupProblems, canTest: setupProblems.length === 0, canSend: setupProblems.length === 0 && sendingEnabled };
  }

  // ---- drafts ---------------------------------------------------------------------------------

  async list() {
    const campaigns = await this.sys(() => this.prisma.marketingCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }));
    const stats = await this.sys(() =>
      this.prisma.marketingCampaignRecipient.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: campaigns.map((c) => c.id) } }, _count: { _all: true } }),
    );
    return campaigns.map((c) => ({ ...this.present(c), counts: countsOf(stats.filter((s) => s.campaignId === c.id).map((s) => [s.status, s._count._all] as const)) }));
  }

  async get(id: string) {
    const campaign = await this.load(id);
    return { ...this.present(campaign), ...(await this.statistics(id)) };
  }

  async create(dto: CreateCampaignDto, adminEmail: string) {
    const campaign = await this.sys(() =>
      this.prisma.marketingCampaign.create({
        data: {
          name: dto.name,
          subject: dto.subject,
          preheader: dto.preheader ?? null,
          segment: dto.segment,
          content: contentOf(dto.content) as unknown as Prisma.InputJsonValue,
          createdByEmail: adminEmail,
        },
      }),
    );
    return this.present(campaign);
  }

  async update(id: string, dto: UpdateCampaignDto) {
    const existing = await this.load(id);
    if (existing.status !== MarketingCampaignStatus.DRAFT) throw new ConflictException('Only a draft can be edited. A campaign that has started is fixed.');
    const campaign = await this.sys(() =>
      this.prisma.marketingCampaign.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.subject !== undefined ? { subject: dto.subject } : {}),
          ...(dto.preheader !== undefined ? { preheader: dto.preheader?.trim() ? dto.preheader.trim() : null } : {}),
          ...(dto.segment !== undefined ? { segment: dto.segment } : {}),
          ...(dto.content !== undefined ? { content: contentOf(dto.content) as unknown as Prisma.InputJsonValue } : {}),
        },
      }),
    );
    return this.present(campaign);
  }

  /** What the email looks like, with a placeholder unsubscribe link (opening a preview sends nothing). */
  async preview(id: string) {
    const campaign = await this.load(id);
    const rendered = this.render(campaign, 'https://app.softdigitconsulting.com/email-preferences/unsubscribe?token=preview');
    return { subject: rendered.subject, html: rendered.html, text: rendered.text };
  }

  // ---- sending ---------------------------------------------------------------------------------

  /** How many people a send to this segment would reach right now: what an admin reads, then types back to confirm. */
  async audienceCount(segment: MarketingSegment) {
    return { segment, count: (await this.audience.resolve(segment)).length };
  }

  /**
   * One test email, to a platform admin only, through the same sender and configuration set a real
   * send uses (so it proves the setup). It needs the setup complete but not the kill switch on.
   */
  async testSend(id: string, to: string) {
    const readiness = this.readiness();
    if (!readiness.canTest) throw new ConflictException(`Campaign email is not set up: ${readiness.setupProblems.join(' ')}`);
    const address = to.trim().toLowerCase();
    if (!isPlatformAdminEmail(address, parsePlatformAdminEmailsFromConfig(this.config))) {
      throw new BadRequestException('Test emails go to platform admins only. Use an address from PLATFORM_ADMIN_EMAILS.');
    }
    const user = await this.sys(() => this.prisma.user.findUnique({ where: { email: address }, select: { id: true } }));
    if (!user) throw new BadRequestException('That address has no account, so there is no unsubscribe link to test with.');
    const campaign = await this.load(id);
    const links = this.preferences.newsLinksFor(user.id);
    const rendered = this.render(campaign, links.unsubscribePageUrl);
    const delivery = await this.mail.deliverMarketingMail({
      to: address,
      subject: `[Test] ${rendered.subject}`,
      text: rendered.text,
      html: rendered.html,
      headers: unsubscribeHeaders(links.oneClickUrl),
      campaignId: campaign.id,
      // A test has no recipient row, so the events it produces find nothing to update.
      recipientId: '00000000-0000-0000-0000-000000000000',
    });
    return { to: address, messageId: delivery.messageId };
  }

  /**
   * Starts a campaign: fixes who gets it, then queues one job per recipient. The admin has typed the
   * number of people they read on the screen; if the audience changed since, nothing is sent.
   */
  async start(id: string, args: { confirmCount: number; requestId: string; adminId: string; adminEmail: string }) {
    const readiness = this.readiness();
    if (!readiness.sendingEnabled) throw new ConflictException('Sending campaigns is switched off (MARKETING_SEND_ENABLED). Nothing was sent.');
    if (!readiness.canSend) throw new ConflictException(`Campaign email is not set up: ${readiness.setupProblems.join(' ')}`);
    const campaign = await this.load(id);
    if (campaign.status !== MarketingCampaignStatus.DRAFT) throw new ConflictException('This campaign was already started or cancelled.');

    const members = await this.audience.resolve(campaign.segment as MarketingSegment);
    if (members.length === 0) throw new ConflictException('Nobody would receive this campaign: no one in this segment has asked for news and offers.');
    if (members.length !== args.confirmCount) {
      throw new ConflictException(`The audience is now ${members.length} people, not ${args.confirmCount}. Check the number and confirm again. Nothing was sent.`);
    }

    const { replayed, value } = await runOnce(
      this.prisma,
      { scope: 'platform:marketing:start', requestId: args.requestId, payload: { id, confirmCount: args.confirmCount }, adminId: args.adminId },
      async (tx) => {
        const claimed = await tx.marketingCampaign.updateMany({
          where: { id, status: MarketingCampaignStatus.DRAFT },
          data: { status: MarketingCampaignStatus.SENDING, recipientCount: members.length, startedAt: new Date(), sentByEmail: args.adminEmail },
        });
        if (claimed.count === 0) throw new ConflictException('This campaign was already started or cancelled.');
        for (let i = 0; i < members.length; i += 1000) {
          await tx.marketingCampaignRecipient.createMany({
            data: members.slice(i, i + 1000).map((m) => ({ campaignId: id, userId: m.id, email: m.email })),
            skipDuplicates: true,
          });
        }
        return { recipientCount: members.length };
      },
    );
    if (!replayed) await this.enqueueQueued(id);
    return { id, recipientCount: value.recipientCount, replayed };
  }

  /** Stops new emails from going out; what is already sent stays sent. Resume carries on. */
  async pause(id: string) {
    return this.transition(id, MarketingCampaignStatus.SENDING, MarketingCampaignStatus.PAUSED, 'Only a campaign that is sending can be paused.');
  }

  async resume(id: string) {
    if (!this.readiness().canSend) throw new ConflictException('Sending campaigns is switched off or not set up. Nothing was resumed.');
    const campaign = await this.transition(id, MarketingCampaignStatus.PAUSED, MarketingCampaignStatus.SENDING, 'Only a paused campaign can be resumed.');
    await this.enqueueQueued(id);
    return campaign;
  }

  /** Ends a campaign: what has not gone out never will. A draft is cancelled the same way, which keeps it on record. */
  async cancel(id: string) {
    const campaign = await this.load(id);
    if (TERMINAL.includes(campaign.status)) throw new ConflictException('This campaign has already finished.');
    const updated = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        const claimed = await tx.marketingCampaign.updateMany({
          where: { id, status: { notIn: TERMINAL } },
          data: { status: MarketingCampaignStatus.CANCELLED, finishedAt: new Date() },
        });
        if (claimed.count === 0) throw new ConflictException('This campaign has already finished.');
        await tx.marketingCampaignRecipient.updateMany({
          where: { campaignId: id, status: MarketingRecipientStatus.QUEUED },
          data: { status: MarketingRecipientStatus.SKIPPED, lastError: 'Campaign cancelled' },
        });
        return tx.marketingCampaign.findUniqueOrThrow({ where: { id } });
      }),
    );
    return this.present(updated);
  }

  /** Adds a job for every recipient still waiting. A recipient's id is its job id, so a repeat adds nothing twice. */
  async enqueueQueued(campaignId: string): Promise<number> {
    let queued = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.sys(() =>
        this.prisma.marketingCampaignRecipient.findMany({
          where: { campaignId, status: MarketingRecipientStatus.QUEUED },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: ENQUEUE_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        }),
      );
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;
      // One attempt only: a campaign email that failed is reported, never sent again by itself.
      await this.queue.addBulk(
        page.map((r) => ({ name: 'send', data: { recipientId: r.id }, opts: { jobId: r.id, attempts: 1, removeOnComplete: true, removeOnFail: 200 } })),
      );
      queued += page.length;
      if (page.length < ENQUEUE_BATCH) break;
    }
    return queued;
  }

  /**
   * Sends to one recipient (run by the queue worker, 5 a second). Everything that makes a send wrong is
   * checked first and again here: the kill switch, the campaign still sending, the person still opted in.
   * The recipient is claimed before the provider is called, so a repeated job can never send twice; a worker
   * that dies mid-send leaves it "sending" for an admin to see, rather than risk a second email.
   */
  async deliverRecipient(recipientId: string): Promise<DeliverOutcome> {
    return this.sys(async () => {
      // The kill switch: with sending off, jobs do nothing and recipients stay queued until it is switched back on.
      if (!this.sendingEnabled()) return 'disabled';
      const recipient = await this.prisma.marketingCampaignRecipient.findUnique({ where: { id: recipientId }, include: { campaign: true } });
      if (!recipient || recipient.status !== MarketingRecipientStatus.QUEUED) return 'not-queued';
      const { campaign } = recipient;
      if (campaign.status !== MarketingCampaignStatus.SENDING) return 'campaign-not-sending';

      const eligible = recipient.userId ? await this.audience.isEligible(recipient.userId, campaign.segment as MarketingSegment) : false;
      if (!eligible || !recipient.userId) {
        await this.settle(recipient.id, MarketingRecipientStatus.SKIPPED, { lastError: 'No longer opted in, or no longer reachable' });
        await this.finishIfDone(campaign.id);
        return 'skipped';
      }

      const claimed = await this.prisma.marketingCampaignRecipient.updateMany({
        where: { id: recipient.id, status: MarketingRecipientStatus.QUEUED },
        data: { status: MarketingRecipientStatus.SENDING },
      });
      if (claimed.count !== 1) return 'claimed-elsewhere';

      let outcome: DeliverOutcome = 'sent';
      try {
        const links = this.preferences.newsLinksFor(recipient.userId);
        const rendered = this.render(campaign, links.unsubscribePageUrl);
        const delivery = await this.mail.deliverMarketingMail({
          to: recipient.email,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          headers: unsubscribeHeaders(links.oneClickUrl),
          campaignId: campaign.id,
          recipientId: recipient.id,
        });
        const sent = await this.prisma.marketingCampaignRecipient.updateMany({
          where: { id: recipient.id, status: MarketingRecipientStatus.SENDING },
          data: { status: MarketingRecipientStatus.SENT, sentAt: new Date(), providerMessageId: delivery.providerMessageId ?? null },
        });
        // A delivery event can beat this write: then the status is already ahead, and only the message id is added.
        if (sent.count === 0) {
          await this.prisma.marketingCampaignRecipient.updateMany({ where: { id: recipient.id }, data: { providerMessageId: delivery.providerMessageId ?? null, sentAt: new Date() } });
        }
      } catch (err) {
        const suppressed = err instanceof SuppressedRecipientError;
        outcome = suppressed ? 'skipped' : 'failed';
        const message = err instanceof Error ? err.message : 'The email was not sent.';
        if (!suppressed) this.logger.warn(`Campaign ${campaign.id}: email to recipient ${recipient.id} was not sent: ${message}`);
        await this.settle(recipient.id, suppressed ? MarketingRecipientStatus.SKIPPED : MarketingRecipientStatus.FAILED, { lastError: message.slice(0, 300) });
      }
      await this.finishIfDone(campaign.id);
      return outcome;
    });
  }

  // ---- reading results ------------------------------------------------------------------------------

  async statistics(campaignId: string) {
    const grouped = await this.sys(() =>
      this.prisma.marketingCampaignRecipient.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } }),
    );
    const [opened, clicked] = await this.sys(() =>
      Promise.all([
        this.prisma.marketingCampaignRecipient.count({ where: { campaignId, openCount: { gt: 0 } } }),
        this.prisma.marketingCampaignRecipient.count({ where: { campaignId, clickCount: { gt: 0 } } }),
      ]),
    );
    return { counts: countsOf(grouped.map((g) => [g.status, g._count._all] as const)), opened, clicked };
  }

  // ---- helpers --------------------------------------------------------------------------------------

  private async load(id: string) {
    const campaign = await this.sys(() => this.prisma.marketingCampaign.findUnique({ where: { id } }));
    if (!campaign) throw new NotFoundException('Campaign not found');
    return campaign;
  }

  private async transition(id: string, from: MarketingCampaignStatus, to: MarketingCampaignStatus, message: string) {
    const claimed = await this.sys(() => this.prisma.marketingCampaign.updateMany({ where: { id, status: from }, data: { status: to } }));
    if (claimed.count === 0) {
      await this.load(id); // a missing campaign is a 404, not a conflict
      throw new ConflictException(message);
    }
    return this.present(await this.load(id));
  }

  private async settle(recipientId: string, status: MarketingRecipientStatus, extra: { lastError?: string }) {
    await this.prisma.marketingCampaignRecipient.updateMany({
      where: { id: recipientId, status: { in: [MarketingRecipientStatus.QUEUED, MarketingRecipientStatus.SENDING] } },
      data: { status, ...extra },
    });
  }

  /** The campaign is done when nobody is waiting or being sent to. A paused campaign is not done. */
  private async finishIfDone(campaignId: string) {
    const open = await this.prisma.marketingCampaignRecipient.count({
      where: { campaignId, status: { in: [MarketingRecipientStatus.QUEUED, MarketingRecipientStatus.SENDING] } },
    });
    if (open === 0) {
      await this.prisma.marketingCampaign.updateMany({
        where: { id: campaignId, status: MarketingCampaignStatus.SENDING },
        data: { status: MarketingCampaignStatus.SENT, finishedAt: new Date() },
      });
    }
  }

  private render(campaign: { subject: string; preheader: string | null; content: Prisma.JsonValue }, unsubscribeUrl: string) {
    return renderCampaignEmail({
      subject: campaign.subject,
      preheader: campaign.preheader,
      content: campaign.content as unknown as CampaignContent,
      unsubscribeUrl,
      postalAddress: this.postalAddress() ?? '(postal address)',
    });
  }

  private present(c: Prisma.MarketingCampaignGetPayload<object>) {
    return {
      id: c.id,
      name: c.name,
      subject: c.subject,
      preheader: c.preheader,
      segment: c.segment as MarketingSegment,
      status: c.status,
      content: c.content as unknown as CampaignContent,
      recipientCount: c.recipientCount,
      createdByEmail: c.createdByEmail,
      sentByEmail: c.sentByEmail,
      startedAt: c.startedAt,
      finishedAt: c.finishedAt,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }
}

/** RFC 8058: the mail app's own unsubscribe button posts to the one-click address. */
function unsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

function contentOf(dto: { heading: string; paragraphs: string[]; button?: { label: string; url: string }; closing?: string }): CampaignContent {
  return {
    heading: dto.heading,
    paragraphs: dto.paragraphs,
    ...(dto.button ? { button: { label: dto.button.label, url: dto.button.url } } : {}),
    ...(dto.closing?.trim() ? { closing: dto.closing.trim() } : {}),
  };
}

export type RecipientCounts = Record<'queued' | 'sending' | 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed' | 'skipped', number>;

function countsOf(rows: ReadonlyArray<readonly [MarketingRecipientStatus, number]>): RecipientCounts & { total: number } {
  const counts: RecipientCounts = { queued: 0, sending: 0, sent: 0, delivered: 0, bounced: 0, complained: 0, failed: 0, skipped: 0 };
  for (const [status, n] of rows) counts[status.toLowerCase() as keyof RecipientCounts] += n;
  return { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}
