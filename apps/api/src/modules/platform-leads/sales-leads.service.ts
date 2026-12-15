import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformNotificationCategory, PlatformNotificationSeverity, Prisma } from '@prisma/client';
import { renderLeadAcknowledgement } from '../../common/mail/platform/sales-lead.template';
import { MailService } from '../../common/mail/mail.service';
import { verifyTurnstile } from '../../common/security/turnstile';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import type { LeadNoteDto, LeadQueryDto, SubmitLeadDto, UpdateLeadDto } from './dto/sales-lead.dto';

const SOURCE_TOPIC: Record<string, string> = {
  enterprise_card: 'Enterprise pricing',
  demo_button: 'a demo',
  contact_page: 'SoftdigitIMS',
  pricing_page: 'SoftdigitIMS pricing',
};

/** The same person pressing the button twice, or a retry, must not make two leads. */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * "Talk to us" leads: saved from the public form, followed up by platform admins in the Control Center. Platform
 * data, only ever touched with system access.
 */
@Injectable()
export class SalesLeadsService {
  private readonly logger = new Logger(SalesLeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: PlatformNotificationService,
    @Optional() private readonly mail: MailService | null = null,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** From the public form. Always answers the same, so a bot learns nothing from the reply. */
  async submit(dto: SubmitLeadDto): Promise<{ ok: true }> {
    if (dto.website?.trim()) return { ok: true }; // the trap field: a person never sees it
    await verifyTurnstile(this.config, dto.turnstileToken);

    const email = dto.email.trim().toLowerCase();
    const lead = await this.sys(async () => {
      const recent = await this.prisma.salesLead.findFirst({
        where: { email, source: dto.source, createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } },
        select: { id: true },
      });
      if (recent) return null;
      return this.prisma.salesLead.create({
        data: {
          name: dto.name,
          businessName: dto.businessName,
          phone: dto.phone,
          email,
          city: dto.city ?? null,
          businessType: dto.businessType ?? null,
          shops: dto.shops ?? null,
          users: dto.users ?? null,
          currentSoftware: dto.currentSoftware ?? null,
          message: dto.message ?? null,
          preferredCall: dto.preferredCall ?? null,
          source: dto.source,
        },
      });
    });
    if (!lead) return { ok: true };

    // Neither follow-up may fail the form: the lead is saved.
    await this.notifications
      .dispatch({
        category: PlatformNotificationCategory.SUPPORT,
        severity: PlatformNotificationSeverity.INFO,
        notificationKey: 'sales_lead_new',
        title: `New lead: ${lead.businessName}`,
        message: `${lead.name} (${lead.phone}, ${lead.email}) asked for ${SOURCE_TOPIC[lead.source] ?? 'SoftdigitIMS'}.${lead.city ? ` City: ${lead.city}.` : ''}${lead.message ? ` Message: ${lead.message}` : ''}`,
        actionUrl: '/leads',
        referenceType: 'SALES_LEAD',
        referenceId: lead.id,
        dedupeHours: 1,
        emailImmediate: true,
        emailDedupe: { templateId: 'platform_sales_lead_new', entityType: 'sales_lead', entityId: lead.id },
      })
      .catch((err) => this.logger.warn(`Lead notification failed: ${String(err)}`));

    if (this.mail?.isConfigured()) {
      const email_ = renderLeadAcknowledgement({ name: lead.name, businessName: lead.businessName, topic: SOURCE_TOPIC[lead.source] ?? 'SoftdigitIMS' });
      // Platform mail like any other: logged, and not sent to an address that bounced or complained.
      await this.mail
        .sendPlatformMail({ template: 'sales_lead_ack', to: lead.email, ...email_, fromName: 'SoftdigitIMS' })
        .catch((err) => this.logger.warn(`Lead acknowledgement failed: ${String(err)}`));
    }
    return { ok: true };
  }

  list(q: LeadQueryDto) {
    return this.sys(async () => {
      const search = q.q?.trim();
      const where: Prisma.SalesLeadWhereInput = {
        ...(q.status ? { status: q.status } : {}),
        ...(q.owner ? { ownerEmail: q.owner.toLowerCase() } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { businessName: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search } },
              ],
            }
          : {}),
      };
      const [items, total, counts] = await Promise.all([
        this.prisma.salesLead.findMany({ where, orderBy: { createdAt: 'desc' }, take: q.take ?? 50, skip: q.skip ?? 0 }),
        this.prisma.salesLead.count({ where }),
        this.prisma.salesLead.groupBy({ by: ['status'], _count: { _all: true } }),
      ]);
      return { items, total, counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
    });
  }

  get(id: string) {
    return this.sys(async () => {
      const lead = await this.prisma.salesLead.findUnique({ where: { id }, include: { notes: { orderBy: { createdAt: 'desc' } } } });
      if (!lead) throw new NotFoundException('That lead does not exist.');
      return lead;
    });
  }

  /** Status, owner and follow-up day. Returns what it was and is, so the caller can audit it. */
  update(id: string, dto: UpdateLeadDto) {
    return this.sys(async () => {
      const before = await this.prisma.salesLead.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('That lead does not exist.');
      const data: Prisma.SalesLeadUpdateInput = {};
      if (dto.status !== undefined && dto.status !== before.status) {
        data.status = dto.status;
        data.statusChangedAt = new Date();
      }
      if (dto.ownerEmail !== undefined) data.ownerEmail = dto.ownerEmail ? dto.ownerEmail.toLowerCase() : null;
      if (dto.followUpOn !== undefined) {
        if (dto.followUpOn && Number.isNaN(Date.parse(dto.followUpOn))) throw new BadRequestException('The follow-up day is not a date.');
        data.followUpOn = dto.followUpOn ? new Date(`${dto.followUpOn.slice(0, 10)}T00:00:00.000Z`) : null;
      }
      if (Object.keys(data).length === 0) return { before, after: before, changed: false };
      const after = await this.prisma.salesLead.update({ where: { id }, data });
      return { before, after, changed: true };
    });
  }

  addNote(id: string, dto: LeadNoteDto, authorEmail: string) {
    return this.sys(async () => {
      const exists = await this.prisma.salesLead.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw new NotFoundException('That lead does not exist.');
      return this.prisma.salesLeadNote.create({ data: { leadId: id, body: dto.body, authorEmail: authorEmail.toLowerCase() } });
    });
  }
}

