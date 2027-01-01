import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type CrmWaTemplate } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { AudienceService } from './audience.service';
import { blanksOf } from '../email/email-blanks';
import { OfferMailService } from '../email/offer-mail.service';
import { assertFeature } from '../setup/crm-features';
import { CAMPAIGN_LIMITS, type CampaignChannel } from './campaign-limits';
import { costOf, valuesFor } from './campaign-words';
import type { ApproveDto, CampaignDto } from './campaigns.dto';
import { readSegment } from './segment-definition';
import { SegmentsService, summary } from './segments.service';

const ROW = { emailTemplate: { select: { id: true, name: true, subject: true, body: true } }, segment: { select: { id: true, name: true } }, template: { select: { id: true, title: true, body: true, variables: true, status: true, wabaId: true } }, shop: { select: { id: true, shopName: true } } } satisfies Prisma.CrmCampaignInclude;
type Row = Prisma.CrmCampaignGetPayload<{ include: typeof ROW }>;
type Counts = { state: string; bounced: number; people: number; delivered: number; read: number; answered: number; stopped: number };
type Sale = { id: string; number: string; date: Date; customer: string; value: Prisma.Decimal };

const MOST_SALES = 200;
const gone = () => new ConflictException({ code: 'CAMPAIGN_CHANGED', message: 'Somebody changed this campaign in the meantime. Load it again.' });

/** What a campaign by email can fill in: the rest of a template is known for one enquiry only. */
const MAIL_BLANKS = ['name', 'shop'];
const channelOf = (row: Pick<Row, 'channel'>): CampaignChannel => (row.channel === 'EMAIL' ? 'EMAIL' : 'WHATSAPP');
const nobody = (row: Pick<Row, 'channel'>) => `Nobody in this group agreed to offers ${channelOf(row) === 'EMAIL' ? 'by email' : 'on WhatsApp'}`;

/**
 * Campaigns (#1098): one approved WhatsApp message, or one email (#1175), to those of a group who agreed to offers. Whoever
 * manages the shop prepares one; whoever may change the CRM setup approves it, having seen how many people it goes
 * to and what it costs. The list is fixed at that moment, and `CampaignSender` works through it, at once or from the
 * moment that was chosen.
 */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly segments: SegmentsService,
    private readonly audience: AudienceService,
    private readonly business: WhatsAppBusinessService,
    private readonly offers: OfferMailService,
    private readonly audit: AuditService,
  ) {}

  private json(user: RequestUser, row: Row) {
    return {
      id: row.id, name: row.name, state: row.state, stopReason: row.stopReason, windowDays: row.windowDays, shop: { id: row.shop.id, name: row.shop.shopName },
      segment: row.segment, template: row.template && { id: row.template.id, title: row.template.title, body: row.template.body, variables: row.template.variables },
      channel: channelOf(row), startAt: row.startAt,
      // Once approved, it is the text of then.
      email: channelOf(row) === 'WHATSAPP' ? null : { id: row.emailTemplate?.id ?? null, name: row.emailTemplate?.name ?? null, subject: row.subject ?? row.emailTemplate?.subject ?? '', body: row.body ?? row.emailTemplate?.body ?? '' },
      people: row.people, cost: row.people === null ? null : costOf(row.people, row.rate?.toString() ?? null), approvedAt: row.approvedAt, finishedAt: row.finishedAt, createdAt: row.createdAt,
      mayApprove: holdsPermission(user.permissions, 'crm_config:write'),
    };
  }

  private async one(user: RequestUser, id: string) {
    const found = await this.segments.open(user);
    const row = await this.prisma.crmCampaign.findFirst({ where: { ...found.where, id }, include: ROW });
    if (!row) throw new NotFoundException('Campaign not found');
    return { ...found, row };
  }

  private approver(user: RequestUser): void {
    if (!holdsPermission(user.permissions, 'crm_config:write')) throw new ForbiddenException('Somebody who may change the CRM settings has to approve it');
  }

  async list(user: RequestUser) {
    const { where } = await this.segments.open(user);
    const rows = await this.prisma.crmCampaign.findMany({ where, include: ROW, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 });
    return rows.map((row) => this.json(user, row));
  }

  /** The parts of a draft belong to its shop and this company, and nobody has to fill in the message by hand. */
  private async parts(user: RequestUser, dto: CampaignDto) {
    const { scope, setup } = await this.segments.open(user);
    await this.segments.shop(scope, dto.shopId);
    const segment = await this.segments.one(user, dto.segmentId);
    if (segment.shopId !== dto.shopId) throw new BadRequestException('This group is of another shop');
    const startAt = dto.startAt ? new Date(dto.startAt) : null;
    if (startAt && startAt.getTime() > Date.now() + CAMPAIGN_LIMITS.daysAhead * 86_400_000) throw new BadRequestException(`Choose a start within the next ${CAMPAIGN_LIMITS.daysAhead} days`);
    const common = { name: dto.name, segmentId: segment.id, windowDays: dto.windowDays ?? 30, startAt };
    if (dto.channel === 'EMAIL') {
      assertFeature(setup, 'emailCampaigns');
      const email = dto.emailTemplateId ? await this.prisma.crmEmailTemplate.findFirst({ where: { id: dto.emailTemplateId, companyId: scope.companyId } }) : null;
      if (!email) throw new NotFoundException('Email text not found');
      this.assertMailBlanks(email);
      return { companyId: scope.companyId, data: { ...common, channel: 'EMAIL', emailTemplateId: email.id, templateId: null } };
    }
    const template = dto.templateId ? await this.prisma.crmWaTemplate.findFirst({ where: { id: dto.templateId, companyId: scope.companyId } }) : null;
    if (!template) throw new NotFoundException('Message not found');
    this.assertBlanks(template);
    return { companyId: scope.companyId, data: { ...common, channel: 'WHATSAPP', templateId: template.id, emailTemplateId: null } };
  }

  private assertBlanks(template: Pick<CrmWaTemplate, 'variables'>): void {
    if (!valuesFor(template.variables, { name: 'x', company: 'x', shop: 'x' })) throw new BadRequestException('A campaign can only fill {{name}}, {{company}} and {{shop}}. Choose another message.');
  }

  private assertMailBlanks({ subject, body }: { subject: string; body: string }): void {
    if (blanksOf(`${subject}\n${body}`).some((one) => !MAIL_BLANKS.includes(one))) throw new BadRequestException('A campaign by email can only fill {{name}} and {{shop}}. Choose another text.');
  }

  async create(user: RequestUser, dto: CampaignDto) {
    const { companyId, data } = await this.parts(user, dto);
    const row = await this.prisma.crmCampaign.create({ data: { ...data, companyId, shopId: dto.shopId, createdById: user.id }, include: ROW });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_campaign', entityId: row.id, metadata: { name: row.name } });
    return this.json(user, row);
  }

  async change(user: RequestUser, id: string, dto: CampaignDto) {
    const { row } = await this.one(user, id);
    if (row.shopId !== dto.shopId) throw new BadRequestException('A campaign stays with its shop');
    const { data } = await this.parts(user, dto);
    // Once approved, what was approved is what is sent.
    if ((await this.prisma.crmCampaign.updateMany({ where: { id, state: 'DRAFT' }, data })).count === 0) throw new ConflictException({ code: 'APPROVED', message: 'It was approved already and cannot be changed. Make a new one.' });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_campaign', entityId: id, metadata: { name: dto.name } });
    return this.json(user, (await this.one(user, id)).row);
  }

  async remove(user: RequestUser, id: string) {
    const { row } = await this.one(user, id);
    // What was sent stays on record.
    if ((await this.prisma.crmCampaign.deleteMany({ where: { id, state: 'DRAFT' } })).count === 0) throw new ConflictException({ code: 'APPROVED', message: 'Only a draft can be deleted' });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_campaign', entityId: id, metadata: { name: row.name } });
    return { id };
  }

  /** How many people a draft goes to now, what that costs, and what stands in its way. */
  async preview(user: RequestUser, id: string) {
    const { row, setup } = await this.one(user, id);
    const { audience } = await this.draft(user, row);
    const mail = channelOf(row) === 'EMAIL';
    return { ...summary(audience), cost: mail ? null : costOf(audience.members.length, setup.whatsapp.campaignRate), aDay: mail ? setup.emailOffers.aDay : setup.whatsapp.campaignsADay, problem: audience.members.length === 0 ? nobody(row) : await this.problem(row, setup) };
  }

  private async draft(user: RequestUser, row: Row) {
    if (row.state !== 'DRAFT') throw new ConflictException({ code: 'APPROVED', message: 'It was approved already' });
    if (!row.segmentId) throw new BadRequestException('Its group was deleted. Choose another one.');
    // Also refuses a group made of something this person may not read.
    const segment = await this.segments.one(user, row.segmentId);
    const { scope } = await this.segments.open(user);
    const definition = readSegment(segment.definition);
    return { definition, audience: await this.audience.of(scope, row.shopId, definition, channelOf(row)) };
  }

  /** Why nothing could be sent as things stand, or null. */
  private async problem(row: Row, setup: CrmSetup): Promise<string | null> {
    // The group of a draft, or what it was when it was approved.
    const definition = (row.definition ?? (row.segmentId ? (await this.prisma.crmSegment.findUnique({ where: { id: row.segmentId }, select: { definition: true } }))?.definition : null)) as { of?: string } | null;
    if (definition?.of === 'leads' && !setup.features.leadCampaigns) return 'Campaigns to open leads are switched off';
    if (channelOf(row) === 'EMAIL') {
      if (!setup.features.emailCampaigns || !setup.features.email) return 'Offers by email are switched off';
      if (!row.body && !row.emailTemplate) return 'Its text was deleted. Choose another one.';
      return this.offers.problem(row.companyId);
    }
    if (!setup.features.inbox) return 'The WhatsApp inbox is switched off';
    if (setup.whatsapp.campaignRate === null) return 'SoftDigit has not set what a message costs yet';
    if (!row.template) return 'Its message was deleted. Choose another one.';
    const account = await this.business.ownSender(row.companyId);
    if (!account) return 'Connect your own WhatsApp number first';
    return row.template.status !== 'APPROVED' || row.template.wabaId !== account.businessAccountId ? 'WhatsApp has not approved this message for your number' : null;
  }

  /** Fixes the list and starts. `dto` is what the person saw: with more people or another price they are asked again. */
  async approve(user: RequestUser, id: string, dto: ApproveDto) {
    this.approver(user);
    const { row, setup } = await this.one(user, id);
    const { definition, audience } = await this.draft(user, row);
    const problem = await this.problem(row, setup);
    if (problem) throw new BadRequestException(problem);
    const email = channelOf(row) === 'EMAIL' ? row.emailTemplate! : null;
    if (email) this.assertMailBlanks(email);
    else this.assertBlanks(row.template!);
    const rate = email ? null : setup.whatsapp.campaignRate!;
    const people = audience.members.length;
    if (people === 0) throw new BadRequestException(nobody(row));
    if (people !== dto.people || costOf(people, rate) !== dto.cost) throw new ConflictException({ code: 'LIST_CHANGED', message: `It goes to ${people} people now${rate === null ? '' : ` and costs ₹${costOf(people, rate)}`}. Look at it again.` });
    if (row.startAt && row.startAt <= new Date()) throw new BadRequestException('The time it was to start has passed. Choose another one.');
    await this.prisma.$transaction(async (tx) => {
      // Nobody changed it since it was read, and nobody else approves it too.
      const taken = await tx.crmCampaign.updateMany({ where: { id, state: 'DRAFT', updatedAt: row.updatedAt }, data: { state: row.startAt ? 'SCHEDULED' : 'RUNNING', ...(email ? { subject: email.subject, body: email.body } : {}), definition: definition as Prisma.InputJsonValue, rate, people, approvedById: user.id, approvedAt: new Date() } });
      if (taken.count === 0) throw gone();
      for (let from = 0; from < people; from += 1_000) {
        await tx.crmCampaignRecipient.createMany({ data: audience.members.slice(from, from + 1_000).map((one) => ({ ...one, companyId: row.companyId, campaignId: id, shopId: row.shopId })) });
      }
    }, { timeout: 60_000 });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_campaign', entityId: id, metadata: { name: row.name, approved: true, channel: row.channel, people, ...(rate === null ? {} : { rate }), ...(row.startAt ? { startAt: row.startAt.toISOString() } : {}) } });
    return this.json(user, (await this.one(user, id)).row);
  }

  /** Once this has answered, no further message leaves. One that is on its way at this moment cannot be called back. */
  async stop(user: RequestUser, id: string) {
    const { row } = await this.one(user, id);
    // Waits for a message that is being taken just now (see `CampaignSender.claim`).
    if ((await this.prisma.crmCampaign.updateMany({ where: { id, state: { in: ['RUNNING', 'SCHEDULED'] } }, data: { state: 'STOPPED', stopReason: 'Stopped by hand' } })).count === 0) throw gone();
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_campaign', entityId: id, metadata: { name: row.name, stopped: true } });
    return this.json(user, (await this.one(user, id)).row);
  }

  /** Goes on with those who have not been written to. */
  async restart(user: RequestUser, id: string) {
    this.approver(user);
    const { row, setup } = await this.one(user, id);
    const problem = await this.problem(row, setup);
    if (problem) throw new BadRequestException(problem);
    if ((await this.prisma.crmCampaign.updateMany({ where: { id, state: 'STOPPED' }, data: { state: row.startAt && row.startAt > new Date() ? 'SCHEDULED' : 'RUNNING', stopReason: null } })).count === 0) throw gone();
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_campaign', entityId: id, metadata: { name: row.name, restarted: true } });
    return this.json(user, (await this.one(user, id)).row);
  }

  /**
   * What came of it. A sale counts when the customer bought after the message and within the campaign's days, and
   * only for the last campaign that reached them before it, so no sale is counted twice.
   */
  async result(user: RequestUser, id: string) {
    const { row } = await this.one(user, id);
    const window = Prisma.sql`make_interval(days => ${row.windowDays}::int)`;
    const points = Prisma.sql`crm_contact_points p ON p.company_id = r.company_id AND p.kind = ${channelOf(row) === 'EMAIL' ? 'EMAIL' : 'PHONE'}::"CrmContactPointKind" AND p.value = r.address`;
    const [counts, [leads], [deals], sales, [sold], skipped, [became]] = await Promise.all([
      this.prisma.$queryRaw<Counts[]>`
        SELECT state, count(*)::int AS people, count(delivered_at)::int AS delivered, count(read_at)::int AS read, count(answered_at)::int AS answered, count(stopped_at)::int AS stopped,
          count(*) FILTER (WHERE r.external_id IS NOT NULL AND EXISTS (SELECT 1 FROM company_email_suppressions s WHERE s.company_id = r.company_id AND s.provider_message_id = r.external_id))::int AS bounced
        FROM crm_campaign_recipients r WHERE campaign_id = ${id}::uuid GROUP BY state`,
      this.prisma.$queryRaw<{ count: number }[]>`
        SELECT count(DISTINCT l.id)::int AS count FROM crm_campaign_recipients r
        JOIN ${points}
        JOIN crm_leads l ON l.person_id = p.person_id AND l.shop_id = r.shop_id AND l.deleted_at IS NULL AND l.created_at >= r.sent_at AND l.created_at < r.sent_at + ${window}
        WHERE r.campaign_id = ${id}::uuid`,
      this.prisma.$queryRaw<{ count: number; won: number }[]>`
        SELECT count(DISTINCT d.id)::int AS count, count(DISTINCT d.id) FILTER (WHERE d.stage_kind = 'WON')::int AS won FROM crm_campaign_recipients r
        JOIN ${points}
        JOIN crm_contacts c ON c.person_id = p.person_id
        JOIN crm_deals d ON d.contact_id = c.id AND d.shop_id = r.shop_id AND d.deleted_at IS NULL AND d.created_at >= r.sent_at AND d.created_at < r.sent_at + ${window}
        WHERE r.campaign_id = ${id}::uuid`,
      this.prisma.$queryRaw<Sale[]>`SELECT i.id, i.invoice_number AS number, i.invoice_date AS date, r.name AS customer, ${NET} AS value ${this.sales(id, window)} ORDER BY i.created_at DESC, i.id LIMIT ${MOST_SALES}`,
      this.prisma.$queryRaw<{ count: number; value: Prisma.Decimal | null }[]>`SELECT count(*)::int AS count, sum(${NET}) AS value ${this.sales(id, window)}`,
      this.prisma.crmCampaignRecipient.groupBy({ by: ['note'], where: { campaignId: id, state: { in: ['SKIPPED', 'FAILED', 'UNKNOWN'] } }, _count: { _all: true } }),
      // Of a campaign to open leads: those that became customers after the message.
      this.prisma.$queryRaw<{ count: number }[]>`
        SELECT count(DISTINCT l.id)::int AS count FROM crm_campaign_recipients r JOIN crm_leads l ON l.id = r.lead_id AND l.deleted_at IS NULL AND l.converted_at >= r.sent_at AND l.converted_at < r.sent_at + ${window}
        WHERE r.campaign_id = ${id}::uuid`,
    ]);
    const of = (state: string) => counts.find((one) => one.state === state)?.people ?? 0;
    const sum = (key: 'delivered' | 'read' | 'answered' | 'stopped' | 'bounced') => counts.reduce((all, one) => all + one[key], 0);
    return {
      campaign: this.json(user, row),
      people: { waiting: of('QUEUED') + of('SENDING'), sent: of('SENT'), skipped: of('SKIPPED'), failed: of('FAILED'), unknown: of('UNKNOWN'), delivered: sum('delivered'), read: sum('read'), answered: sum('answered'), stopped: sum('stopped'), cameBack: sum('bounced') },
      reasons: skipped.map((one) => ({ note: one.note ?? 'No reason given', people: one._count._all })).sort((a, b) => b.people - a.people),
      leads: leads!.count,
      toLeads: (row.definition as { of?: string } | null)?.of === 'leads',
      became: became!.count,
      deals: deals!,
      sales: { count: sold!.count, value: (sold!.value ?? new Prisma.Decimal(0)).toFixed(2), invoices: sales.map((one) => ({ id: one.id, number: one.number, date: one.date.toISOString().slice(0, 10), customer: one.customer, value: one.value.toFixed(2) })) },
      counted: `An invoice counts when the customer bought within ${row.windowDays} days after the message, less what was credited. It counts for the last campaign that reached them before it. ${channelOf(row) === 'EMAIL' ? 'Whether an email was read is not known.' : '"Read" is the least it can be: people can switch read receipts off.'} This does not show that they bought because of the message.`,
    };
  }

  private sales(id: string, window: Prisma.Sql): Prisma.Sql {
    return Prisma.sql`
      FROM crm_campaign_recipients r JOIN invoice_header i ON i.customer_id = r.customer_id AND i.shop_id = r.shop_id
      WHERE r.campaign_id = ${id}::uuid AND r.sent_at IS NOT NULL AND i.created_at >= r.sent_at AND i.created_at < r.sent_at + ${window}
        AND i.status NOT IN ('DRAFT', 'VOID') AND i.kind = 'INVOICE' AND NOT i.is_opening AND i.credited_value < i.total_value
        AND NOT EXISTS (SELECT 1 FROM crm_campaign_recipients later WHERE later.customer_id = r.customer_id AND later.campaign_id <> r.campaign_id AND later.sent_at > r.sent_at AND later.sent_at <= i.created_at)`;
  }
}

/** In the books' own currency, less what was credited. */
const NET = Prisma.sql`round((i.total_value - i.credited_value) * coalesce(i.fx_rate_used, 1), 2)`;

