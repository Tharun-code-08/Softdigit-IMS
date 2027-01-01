import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailRefusedError, describeMailFailure } from '../../../common/mail/mail-failure';
import { isSuppressed, recordWorkspaceSuppression } from '../../../common/mail/email-suppression';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessMailService } from '../../business-mail/business-mail.service';
import { EmailSenderService } from '../../email-senders/email-sender.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { EmailSendService, escape, type MailFooter } from '../inbox/email-send.service';
import { personWith } from '../people/same-person';
import { signStop } from './stop-link';

const DAY = 86_400_000;
/** The codes of a mail server for an address that does not exist (RFC 3463). Any other refusal may be about the mail or the sender. */
const NOBODY_THERE = /\b5\.1\.(1|10)\b/;
export type MailPurpose = 'PROMOTION' | 'SERVICE';
/** What a refusal of a mail means: this address only, later again, or nothing goes until somebody sets it right. */
export type MailRefusal = { kind: 'person' | 'later' | 'setup'; reason: string } | { kind: 'unknown' };

/**
 * Mail that the program sends by itself: campaigns by email, and the email step of automations and series (#1175).
 *
 * Until now mail with offers came only from Control Center. A shop may send them only while SoftDigit has switched
 * `emailCampaigns` on for it, which the owner of SoftDigit has to allow for each workspace, and only from the shop's own
 * mail server or domain: never from an address of SoftDigit, whose good name all customers share.
 */
@Injectable()
export class OfferMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly senders: EmailSenderService,
    private readonly permissions: ContactPermissionService,
    private readonly mails: BusinessMailService,
    private readonly mail: EmailSendService,
    private readonly config: ConfigService,
  ) {}

  /** Where the page behind the stop link is, or null when that was not set up. */
  base(): string | null {
    return this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null;
  }

  /** Why nothing could be sent as things stand, or null. What is no offer may go from wherever the shop's other mail goes. */
  async problem(companyId: string, purpose: MailPurpose = 'PROMOTION'): Promise<string | null> {
    if (!this.base()) return 'SoftDigit has not set the address of the page that stops emails yet';
    if (purpose === 'SERVICE') return null;
    try {
      const { mode } = await this.senders.resolveBusinessSender(companyId);
      return mode === 'own_domain' || mode === 'tenant_smtp' ? null : 'Offers by email go only from your own email address. Connect your mail server or your domain in the settings first';
    } catch (error) {
      if (error instanceof MailRefusedError) return error.message;
      throw error;
    }
  }

  /** Why this address gets nothing now, or null. Asked right before each mail. */
  async notAllowed(companyId: string, shopId: string | null, address: string, purpose: MailPurpose): Promise<string | null> {
    const missing = `No permission for ${purpose === 'SERVICE' ? 'service messages' : 'offers'} by email on record`;
    const personId = await personWith(this.prisma, companyId, [{ kind: 'EMAIL', value: address }]);
    if (!personId) return missing;
    if (await this.permissions.saidStop(companyId, personId, 'EMAIL')) return 'Asked for no more messages';
    const [asked] = await this.permissions.mayContact(companyId, shopId, personId, [{ channel: 'EMAIL', purpose }], null);
    if (asked!.state !== 'YES') return asked!.state === 'NO' ? 'Asked for no more messages' : missing;
    const cameBack = (await this.mails.suppressedAmong(companyId, [address])).size > 0 || (await isSuppressed(this.prisma, address));
    return cameBack ? 'An earlier email to this address came back, or was reported as spam' : null;
  }

  /** Mails the program sent by itself in the last 24 hours, also those that failed: a mail server may count them. */
  async sentToday(companyId: string, now: Date): Promise<number> {
    const since = { gte: new Date(now.getTime() - DAY) };
    const [campaigns, steps] = await Promise.all([
      this.prisma.crmCampaignRecipient.count({ where: { companyId, campaign: { channel: 'EMAIL' }, claimedAt: since, state: { not: 'SKIPPED' } } }),
      this.prisma.crmAutomationStep.count({ where: { companyId, what: 'email', createdAt: since, state: { not: 'SKIPPED' } } }),
    ]);
    return campaigns + steps;
  }

  /** Why the mail came and how to stop it, for the eye and for the mail program's own button (RFC 8058). */
  async footer(companyId: string, address: string, shop: string, purpose: MailPurpose): Promise<MailFooter> {
    const point = await this.prisma.crmContactPoint.findUniqueOrThrow({ where: { companyId_kind_value: { companyId, kind: 'EMAIL', value: address } }, select: { id: true } });
    const link = `${this.base()}/api/v1/public/crm/mail-stop/${signStop(point.id, (key) => this.config.get<string>(key))}`;
    const why = `You get this because you agreed to ${purpose === 'SERVICE' ? 'messages' : 'offers'} from ${shop} by email.`;
    return {
      text: `\n\n--\n${why}\nNo more of these emails: ${link}\n`,
      html: `<p style="margin-top:24px;padding-top:12px;border-top:1px solid #ddd;font:12px sans-serif;color:#666">${escape(why)}<br><a href="${escape(link)}">No more of these emails</a></p>`,
      headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    };
  }

  /** One mail of a campaign. It is not filed in Mail: thousands of them would bury what people wrote. Returns the provider's id. */
  async send(companyId: string, { to, subject, text, shop }: { to: string; subject: string; text: string; shop: string }): Promise<string | null> {
    const sent = await this.mail.post(companyId, { to, subject, text, footer: await this.footer(companyId, to, shop, 'PROMOTION') });
    return sent.providerMessageId ?? sent.messageId ?? null;
  }

  /**
   * What a mail that did not go means. An address the mail server does not know is remembered like one that bounced:
   * nobody tells us about the mail of a shop's own server later.
   */
  async refused(companyId: string, address: string, error: unknown): Promise<MailRefusal> {
    const refusal = refusedMail(error);
    const { response } = (error ?? {}) as { response?: unknown };
    if (refusal.kind === 'person' && typeof response === 'string' && NOBODY_THERE.test(response)) await recordWorkspaceSuppression(this.prisma, companyId, address, 'BOUNCE', response);
    return refusal;
  }
}

/** No answer at all is no refusal: the mail may be on its way. */
function refusedMail(error: unknown): MailRefusal {
  const { code, message: reason } = describeMailFailure(error);
  if (code === 'CAP_REACHED') return { kind: 'later', reason };
  if (code === 'SUPPRESSED' || code === 'PROVIDER_REJECTED') return { kind: 'person', reason };
  if (code !== 'TRANSIENT') return { kind: 'setup', reason };
  const { responseCode = 0, code: failure } = (error ?? {}) as { responseCode?: number; code?: unknown };
  if (failure === 'EAUTH') return { kind: 'setup', reason };
  // 4xx of a mail server: not now. 5xx, and an address it does not take: never.
  if (responseCode >= 400 && responseCode < 500) return { kind: 'later', reason };
  return responseCode >= 500 || failure === 'EENVELOPE' ? { kind: 'person', reason } : { kind: 'unknown' };
}
