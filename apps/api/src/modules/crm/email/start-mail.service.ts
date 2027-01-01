import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { visibleContacts, visibleLeads, visiblePeriods } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { MAIL_ACCOUNT } from '../inbox/email-capture.service';
import { EmailSendService } from '../inbox/email-send.service';
import { InboxService } from '../inbox/inbox.service';
import { assignees } from '../leads/lead-assignment';
import { addEvent } from '../leads/lead-store';
import { LeadsService, type Opened } from '../leads/leads.service';
import { isEmailAddress } from '../people/email-address';
import { findOrMakePerson, lockPerson } from '../people/same-person';
import { EMAIL_BLANKS, fillBlanks, unknownBlanks } from './email-blanks';
import type { ChangeEmailTemplateDto, EmailTemplateDto, MailAboutDto, StartMailDto } from './email.dto';

type Tx = Prisma.TransactionClient;
const CONTACT = { id: true, name: true, email: true, shopId: true, personId: true, organisation: { select: { name: true } }, shop: { select: { shopName: true } } } satisfies Prisma.CrmContactSelect;

/** A day's mails that staff start themselves: many more at once would be a campaign, and hurt the sender's name. */
const MOST_A_DAY = 200;
const MOST_TEMPLATES = 100;

/** Staff write first (#1171): from the company's own address, into the inbox and the lead's history. */
@Injectable()
export class StartMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly inbox: InboxService,
    private readonly mail: EmailSendService,
    private readonly permissions: ContactPermissionService,
    private readonly audit: AuditService,
  ) {}

  /** As for the inbox: what customers and staff say to each other is not for another system, nor for support. */
  private async open(user: RequestUser): Promise<Opened> {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('The inbox is not for API keys or support access');
    return this.leads.open(user);
  }

  private async about({ scope }: Opened, { leadId, contactId }: MailAboutDto) {
    if (Boolean(leadId) === Boolean(contactId)) throw new BadRequestException('Name a lead or a person');
    const lead = leadId ? await this.prisma.crmLead.findFirst({ where: { AND: [visibleLeads(scope), { id: leadId }] }, select: { id: true, need: true, enquiryAt: true, contact: { select: CONTACT } } }) : null;
    const contact = leadId ? lead?.contact : await this.prisma.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id: contactId }] }, select: CONTACT });
    if (!contact) throw new NotFoundException(leadId ? 'Lead not found' : 'Person not found');
    return { lead, contact };
  }

  async start(user: RequestUser, dto: StartMailDto) {
    const opened = await this.open(user);
    const { scope, setup } = opened;
    const { lead, contact } = await this.about(opened, dto);
    const address = contact.email?.trim().toLowerCase();
    if (!address || !isEmailAddress(address)) throw new BadRequestException({ code: 'NO_EMAIL', message: 'This person has no email address' });
    const companyId = scope.companyId;
    const today = new Date(Date.now() - 86_400_000);
    if ((await this.prisma.crmMessage.count({ where: { companyId, direction: 'OUT', at: { gte: today }, conversation: { channel: 'EMAIL' } } })) >= MOST_A_DAY) throw new HttpException({ code: 'MAIL_LIMIT', message: `Your company can send ${MOST_A_DAY} emails a day from here` }, 429);

    const periodId = await this.prisma.$transaction(async (tx) => {
      const personId = await findOrMakePerson(tx, companyId, [{ kind: 'EMAIL', value: address }]);
      await lockPerson(tx, personId);
      const [mail] = await this.permissions.mayContact(companyId, contact.shopId, personId, [{ channel: 'EMAIL', purpose: 'ENQUIRY' }], lead?.enquiryAt ?? null, new Date(), tx);
      if (mail!.state === 'NO') throw new ConflictException({ code: 'STOPPED', message: 'This person asked for no more messages' });
      return this.chat(tx, opened, { address, personId, name: contact.name, contactId: contact.id, shopId: contact.shopId, leadId: lead?.id ?? null });
    });
    const message = await this.inbox.sendOwn(user, setup, periodId, { key: dto.key, body: `${dto.subject}\n\n${dto.text}` }, () => this.mail.start({ companyId, to: address, toName: contact.name, subject: dto.subject, text: dto.text }));
    // Told once, also when the same send comes twice: the second finds the line there.
    if (lead && message.status !== 'FAILED') {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${lead.id}::uuid FOR UPDATE`;
        const told = await tx.crmLeadEvent.count({ where: { leadId: lead.id, type: 'EMAIL', data: { path: ['messageId'], equals: message.id } } });
        if (told === 0) await addEvent(tx, { id: lead.id, companyId }, 'EMAIL', user.id, { data: { subject: dto.subject, messageId: message.id } });
      });
    }
    return { chatId: periodId, status: message.status, error: message.error };
  }

  /** The chat the mail belongs to. One that a colleague has, or that waits in the company list, is not taken from there. */
  private async chat(tx: Tx, { scope }: Opened, { address, personId, name, contactId, shopId, leadId }: { address: string; personId: string; name: string; contactId: string; shopId: string | null; leadId: string | null }): Promise<string> {
    const companyId = scope.companyId;
    const conversation = await tx.crmConversation.upsert({
      where: { companyId_channel_account_address: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address } },
      create: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address, personId, profileName: name },
      update: { personId },
    });
    const now = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null }, select: { id: true, leadId: true, shopId: true } });
    if (!now) {
      const mine = shopId !== null && (await assignees(tx, companyId, shopId)).some((one) => one.id === scope.userId);
      return (await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, contactId, shopId, leadId, ownerId: mine ? scope.userId : null }, select: { id: true } })).id;
    }
    if ((await tx.crmPeriod.count({ where: { AND: [visiblePeriods(scope), { id: now.id }] } })) === 0) {
      throw new ConflictException({ code: 'COLLEAGUES_CHAT', message: now.shopId ? 'A colleague writes with this person already. Ask your manager' : 'A mail of this person waits in the company inbox. Ask your manager to give it to you' });
    }
    await tx.crmPeriod.update({ where: { id: now.id }, data: { state: 'OPEN', ...(now.leadId || !leadId ? {} : { leadId }) } });
    return now.id;
  }

  // ── templates ─────────────────────────────────────────────────────────────

  async templates(user: RequestUser) {
    const { scope } = await this.open(user);
    return this.prisma.crmEmailTemplate.findMany({ where: { companyId: scope.companyId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MOST_TEMPLATES, select: { id: true, name: true, subject: true, body: true } });
  }

  async addTemplate(user: RequestUser, dto: EmailTemplateDto) {
    const { scope } = await this.open(user);
    this.assertBlanks(dto);
    if ((await this.prisma.crmEmailTemplate.count({ where: { companyId: scope.companyId } })) >= MOST_TEMPLATES) throw new BadRequestException(`There can be ${MOST_TEMPLATES} templates`);
    const { id } = await this.prisma.crmEmailTemplate.create({ data: { companyId: scope.companyId, name: dto.name, subject: dto.subject, body: dto.body, createdById: user.id }, select: { id: true } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_email_template', entityId: id, metadata: { name: dto.name } });
    return { id, name: dto.name, subject: dto.subject, body: dto.body };
  }

  async changeTemplate(user: RequestUser, id: string, dto: ChangeEmailTemplateDto) {
    const { scope } = await this.open(user);
    this.assertBlanks(dto);
    const changed = await this.prisma.crmEmailTemplate.updateMany({ where: { id, companyId: scope.companyId }, data: { name: dto.name, subject: dto.subject, body: dto.body } });
    if (changed.count === 0) throw new NotFoundException('Template not found');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_email_template', entityId: id, metadata: {} });
    return this.prisma.crmEmailTemplate.findUniqueOrThrow({ where: { id }, select: { id: true, name: true, subject: true, body: true } });
  }

  async removeTemplate(user: RequestUser, id: string) {
    const { scope } = await this.open(user);
    const removed = await this.prisma.crmEmailTemplate.deleteMany({ where: { id, companyId: scope.companyId } });
    if (removed.count === 0) throw new NotFoundException('Template not found');
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_email_template', entityId: id, metadata: {} });
    return { id };
  }

  /** The template with its blanks filled in for this lead or person. */
  async filled(user: RequestUser, id: string, of: MailAboutDto) {
    const opened = await this.open(user);
    const { lead, contact } = await this.about(opened, of);
    const template = await this.prisma.crmEmailTemplate.findFirst({ where: { id, companyId: opened.scope.companyId } });
    if (!template) throw new NotFoundException('Template not found');
    const staff = await this.prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
    const values = { name: contact.name, company: contact.organisation?.name ?? '', need: lead?.need ?? '', staff: staff?.name ?? '', shop: contact.shop?.shopName ?? '' };
    return { subject: fillBlanks(template.subject, values), text: fillBlanks(template.body, values) };
  }

  private assertBlanks({ subject = '', body = '' }: ChangeEmailTemplateDto): void {
    const unknown = unknownBlanks(`${subject}\n${body}`);
    if (unknown.length > 0) throw new BadRequestException(`There is no blank ${unknown.map((one) => `{{${one}}}`).join(', ')}. Use ${EMAIL_BLANKS.map((one) => `{{${one}}}`).join(', ')}`);
  }
}
