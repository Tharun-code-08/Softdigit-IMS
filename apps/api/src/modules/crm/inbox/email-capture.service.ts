import { Injectable, Logger } from '@nestjs/common';
import { CrmSetupState, MailDirection, MembershipStatus, type CrmPeriod, type MailAttachment, type MailMessage, type Prisma } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { findOrMakeContact, findOrMakePerson, lockPerson } from '../people/same-person';
import { isEmailAddress } from '../people/email-address';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { judgeAgain } from '../leads/lead-store';
import { ANSWER_DAYS } from '../campaigns/campaign-limits';
import { OPEN_LEAD } from '../campaigns/segment-query';
import { ArrivalService } from './arrival.service';
import { clean } from './wa-payload';

/** A chat's account for mail: the company has one mail box, whatever its address. */
export const MAIL_ACCOUNT = 'mail';
/** A file of a mail stays where mail keeps it. */
export const MAIL_FILE = 'mailatt:';
/** Senders that are programs: nothing to answer. */
const PROGRAMS = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+._-]|@)/i;
const LOOK_BACK_MS = 24 * 3_600_000;
const SETTLE_MS = 2 * 60_000;

/** A long mail says that it goes on. */
const cut = (text: string) => (text.length > MOST_SHOWN ? `${clean(text, MOST_SHOWN)}\n… (the whole mail is in Mail)` : clean(text));
const MOST_SHOWN = 4000;

type Mail = MailMessage & { attachments: MailAttachment[] };

/** The receiving server's own check of who sent it. */
const unchecked = (mail: Mail) => ((mail.authResults as { dmarc?: string } | null)?.dmarc === 'FAIL' ? 'Not checked: this may not really be from this address.\n\n' : '');

/**
 * Brings mail received at the company's address into the inbox (#1092). The mail itself stays where it is. Nothing
 * becomes a lead by itself: company mail holds suppliers and offices too, so staff press "Make it a lead". A chat
 * from mail waits in the company list until a manager gives it to a shop.
 */
@Injectable()
export class EmailCaptureService {
  private readonly logger = new Logger(EmailCaptureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly setups: CrmSetupService,
    private readonly arrivals: ArrivalService,
  ) {}

  /** Companies with mail in the inbox switched on, and since when: nothing older is pulled in. */
  private async companies(): Promise<Map<string, Date>> {
    const versions = await TenantContext.runWithSystemAccess(async () =>
      await this.prisma.crmSetupVersion.findMany({ where: { state: CrmSetupState.PUBLISHED }, orderBy: [{ companyId: 'asc' }, { version: 'desc' }], select: { companyId: true, document: true, publishedAt: true } }),
    );
    const since = new Map<string, Date>();
    const done = new Set<string>();
    for (const version of versions) {
      if (done.has(version.companyId)) continue;
      // Only the two switches are read: one company's odd document must not stop everybody's mail.
      const features = (version.document as { features?: { email?: boolean; inbox?: boolean } } | null)?.features;
      if (features?.email && features.inbox && version.publishedAt) since.set(version.companyId, version.publishedAt);
      else done.add(version.companyId);
    }
    return since;
  }

  async sweep(now = new Date()): Promise<void> {
    for (const [companyId, on] of await this.companies()) {
      try {
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await this.take(companyId, new Date(Math.max(on.getTime(), now.getTime() - LOOK_BACK_MS)), now));
      } catch (error) {
        this.logger.warn(`Mail of company ${companyId} was not brought into the inbox: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async take(companyId: string, since: Date, now: Date): Promise<void> {
    if (!(await this.modules.isEnabled(companyId, null, 'crm'))) return;
    const { document } = await this.setups.live(companyId);
    // Which mail is new is settled first, so that a day full of newsletters cannot push a customer's mail out.
    const inWindow = await this.prisma.mailMessage.findMany({
      // A mail is stored before its files are: it is taken a little later, so that they come with it.
      where: { companyId, direction: MailDirection.INBOUND, autoSubmitted: false, receivedAt: { gte: since }, createdAt: { lte: new Date(now.getTime() - SETTLE_MS) } },
      select: { id: true, fromEmail: true },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    });
    if (inWindow.length === 0) return;
    const had = new Set((await this.prisma.crmMessage.findMany({ where: { companyId, externalId: { in: inWindow.map((one) => `mail:${one.id}`) } }, select: { externalId: true } })).map((one) => one.externalId));
    // Staff writing to their own company's address are not customers.
    const staff = new Set((await this.prisma.companyMembership.findMany({ where: { companyId, status: MembershipStatus.ACTIVE }, select: { user: { select: { email: true } } } })).map((one) => one.user.email.toLowerCase()));
    const fresh = inWindow
      .filter((one) => {
        const from = one.fromEmail.trim().toLowerCase();
        return !had.has(`mail:${one.id}`) && isEmailAddress(from) && !PROGRAMS.test(from) && !staff.has(from);
      })
      .slice(0, 200);
    if (fresh.length === 0) return;
    const mails = await this.prisma.mailMessage.findMany({
      where: { companyId, id: { in: fresh.map((one) => one.id) } },
      include: { attachments: { where: { inline: false } } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    });
    for (const mail of mails) {
      // One mail that cannot be taken in does not stop the others.
      await this.prisma.$transaction(async (tx) => this.one(tx, document, mail), { timeout: 30_000 }).catch((error) =>
        this.logger.warn(`Mail ${mail.id} of company ${companyId} was not brought into the inbox: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
  }

  private async one(tx: Prisma.TransactionClient, setup: CrmSetup, mail: Mail): Promise<void> {
    const { companyId } = mail;
    const address = mail.fromEmail.trim().toLowerCase();
    const personId = await findOrMakePerson(tx, companyId, [{ kind: 'EMAIL', value: address }]);
    const name = clean(mail.fromName?.trim(), 120) || address;
    const conversation = await tx.crmConversation.upsert({
      where: { companyId_channel_account_address: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address } },
      create: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address, personId, profileName: name, lastInboundAt: mail.receivedAt },
      // The name stays as first seen: anybody can write any name on a mail.
      update: { personId, lastInboundAt: mail.receivedAt },
    });
    await lockPerson(tx, personId);
    let period = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null } });
    const isNew = !period;
    if (!period) {
      const contact = await findOrMakeContact(tx, { companyId, shopId: null, personId, ownerId: null, shared: setup.shopSeesAll }, { name, email: address });
      period = await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, contactId: contact.id, startedAt: mail.receivedAt, lastMessageAt: mail.receivedAt } });
    }
    period = await this.answersCampaign(tx, setup, period, address, personId, mail.receivedAt);
    const common = { companyId, conversationId: conversation.id, periodId: period.id, direction: 'IN' as const, status: 'RECEIVED' as const, at: mail.receivedAt };
    await tx.crmMessage.create({ data: { ...common, externalId: `mail:${mail.id}`, kind: 'email', body: cut(`${unchecked(mail)}${mail.subject}\n\n${mail.textBody ?? ''}`.trim()) } });
    for (const file of mail.attachments.slice(0, 10)) {
      await tx.crmMessage.create({ data: { ...common, externalId: `mail:${mail.id}:${file.id}`, kind: 'document', fileName: file.filename, mediaType: file.contentType, sizeBytes: file.sizeBytes, mediaId: `${MAIL_FILE}${file.id}` } });
    }
    const reopened = period.state === 'RESOLVED';
    const firstWaiting = !period.waitingSince;
    await tx.crmPeriod.update({ where: { id: period.id }, data: { ...(reopened ? { state: 'OPEN' } : {}), ...(firstWaiting ? { waitingSince: mail.receivedAt } : {}), ...(period.lastMessageAt < mail.receivedAt ? { lastMessageAt: mail.receivedAt } : {}) } });
    // A mail on a thread that is a lead already: the AI looks at that lead again.
    if (period.leadId) await judgeAgain(tx, setup, period.leadId);
    if (firstWaiting) await this.arrivals.tell(tx, companyId, period.id, isNew || reopened);
  }

  /**
   * Somebody answers a campaign by email (#1175). We wrote first, so it is known which shop it was: the mail goes to that
   * shop, and to the open lead it was sent to, instead of waiting in the company list.
   */
  private async answersCampaign(tx: Prisma.TransactionClient, setup: CrmSetup, period: CrmPeriod, address: string, personId: string, at: Date): Promise<CrmPeriod> {
    const { companyId } = period;
    const sent = await tx.crmCampaignRecipient.findFirst({ where: { companyId, address, state: 'SENT', campaign: { channel: 'EMAIL' }, sentAt: { gte: new Date(at.getTime() - ANSWER_DAYS * 86_400_000) } }, orderBy: { sentAt: 'desc' } });
    if (!sent) return period;
    if (!sent.answeredAt) await tx.crmCampaignRecipient.update({ where: { id: sent.id }, data: { answeredAt: at } });
    if (period.shopId) return period;
    const lead = sent.leadId ? await tx.crmLead.findFirst({ where: { id: sent.leadId, companyId, shopId: sent.shopId, ...OPEN_LEAD } }) : null;
    if (!lead) return this.arrivals.place(tx, setup, period, personId, sent.shopId, null);
    const placed = await tx.crmPeriod.update({ where: { id: period.id }, data: { shopId: lead.shopId, leadId: lead.id, contactId: lead.contactId, ownerId: lead.ownerId } });
    // The one without a shop that the mail came in with is nobody's any more.
    if (period.contactId && period.contactId !== lead.contactId) await tx.crmContact.deleteMany({ where: { id: period.contactId, shopId: null, leads: { none: {} }, periods: { none: {} } } });
    return placed;
  }
}
