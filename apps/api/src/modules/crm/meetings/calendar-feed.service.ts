import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction } from '@prisma/client';
import { isCompanySuspended } from '../../../common/auth/company-suspension';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assignees } from '../leads/lead-assignment';
import { CrmSetupService } from '../setup/crm-setup.service';
import { calendarFile, type CalendarEvent } from './calendar-file';

const DAY = 86_400_000;
const MOST = 2_000;
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const gone = () => new NotFoundException('This calendar address does not work any more');

/**
 * A private address for each person that Google Calendar or Outlook can subscribe to (#1176). Whoever has the address sees
 * when and what, so it can be changed at any time. It names no customer beyond the title a colleague typed, and no number.
 */
@Injectable()
export class CalendarFeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly setups: CrmSetupService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private own(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('A calendar address is for the person themselves');
    return { companyId: requireCompanyId(user), userId: user.id };
  }

  async state(user: RequestUser) {
    const row = await this.prisma.crmCalendarFeed.findUnique({ where: { companyId_userId: this.own(user) }, select: { createdAt: true } });
    return { since: row?.createdAt ?? null };
  }

  /** A new address. It is shown this once; the one before stops working. */
  async make(user: RequestUser) {
    const own = this.own(user);
    const token = randomBytes(32).toString('base64url');
    const data = { tokenHash: hashOf(token), createdAt: new Date() };
    await this.prisma.crmCalendarFeed.upsert({ where: { companyId_userId: own }, create: { ...own, ...data }, update: data });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_calendar_feed', entityId: user.id, metadata: {} });
    return { base: this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null, path: `/api/v1/public/crm/calendar/${token}` };
  }

  async remove(user: RequestUser) {
    await this.prisma.crmCalendarFeed.deleteMany({ where: this.own(user) });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_calendar_feed', entityId: user.id, metadata: {} });
    return { since: null };
  }

  /** What a calendar program reads. Asked again each time: whether the person still works here, and in which shops. */
  async read(token: string, now = new Date()): Promise<string> {
    const feed = token.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmCalendarFeed.findUnique({ where: { tokenHash: hashOf(token) } }));
    if (!feed || (await isCompanySuspended(this.prisma, feed.companyId)) || !(await this.modules.isEnabled(feed.companyId, null, 'crm'))) throw gone();
    const { companyId, userId } = feed;
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const { document } = await this.setups.live(companyId);
      if (!document.features.meetings) throw gone();
      const shops = await this.prisma.shop.findMany({ where: { companyId, isActive: true }, select: { id: true } });
      const works: string[] = [];
      for (const { id } of shops) if ((await assignees(this.prisma, companyId, id)).some((one) => one.id === userId)) works.push(id);
      if (works.length === 0) throw gone();
      const time = { gte: new Date(now.getTime() - 60 * DAY), lte: new Date(now.getTime() + 400 * DAY) };
      const meetings = await this.prisma.crmMeeting.findMany({
        where: { companyId, shopId: { in: works }, startsAt: time, AND: [{ OR: [{ hostId: userId }, { people: { some: { userId, removedAt: null } } }] }, { OR: [{ leadId: null }, { lead: { deletedAt: null } }] }, { OR: [{ dealId: null }, { deal: { deletedAt: null } }] }] },
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }], take: MOST,
      });
      const events: CalendarEvent[] = meetings.map((one) => ({ id: one.id, sequence: one.sequence, title: one.title, startsAt: one.startsAt, endsAt: one.endsAt, changedAt: one.updatedAt, place: one.place, link: one.link, cancelled: one.state === 'CANCELLED' }));
      if (document.features.visits) {
        const visits = await this.prisma.crmVisit.findMany({ where: { companyId, userId, shopId: { in: works }, onDay: time, OR: [{ leadId: null }, { lead: { deletedAt: null } }] }, orderBy: [{ onDay: 'desc' }, { id: 'asc' }], take: MOST });
        events.push(...visits.map((one) => ({ id: one.id, sequence: 0, title: one.purpose ? `Visit: ${one.purpose}` : 'Visit at a customer', startsAt: one.onDay, endsAt: new Date(one.onDay.getTime() + DAY), wholeDay: true, changedAt: one.updatedAt })));
      }
      return calendarFile('PUBLISH', events, 'SoftDigit meetings');
    });
  }
}
