import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { wakeSeries } from '../automations/series';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { readStop } from './stop-link';

/**
 * A stop to offers by email. It is recorded for offers only: bills and reminders ask for a stop to service messages
 * (`common/contact/crm-stops.ts`), and still go. No campaign and no series writes by email after it.
 */
@Injectable()
export class MailStopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: ContactPermissionService,
    private readonly config: ConfigService,
  ) {}

  private async point(token: string) {
    const id = readStop(token, (key) => this.config.get<string>(key));
    if (!id) throw new NotFoundException('This link is not complete');
    return TenantContext.runWithSystemAccess(async () => await this.prisma.crmContactPoint.findUnique({ where: { id }, include: { company: { select: { companyName: true } } } }));
  }

  /** Who sent the mail. Somebody whose data was deleted meanwhile gets the same page: nothing is sent to them anyway. */
  async company(token: string): Promise<string> {
    return (await this.point(token))?.company.companyName ?? 'this business';
  }

  async stop(token: string): Promise<string> {
    const point = await this.point(token);
    if (!point) return 'this business';
    const { companyId, personId, value: address } = point;
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      // Pressed twice, or by the mail program and the person: one line is enough.
      if (await this.permissions.saidStop(companyId, personId, 'EMAIL')) return;
      await this.permissions.record(this.prisma, { companyId, shopId: null, personId, actorId: null }, [{ channel: 'EMAIL', purpose: 'PROMOTION' }], { given: false, basis: 'PERMISSION', text: 'Pressed the stop link of an email', source: 'Email' }, point.id);
      const last = await this.prisma.crmCampaignRecipient.findFirst({ where: { companyId, address, state: 'SENT', stoppedAt: null }, orderBy: { sentAt: 'desc' }, select: { id: true } });
      if (last) await this.prisma.crmCampaignRecipient.update({ where: { id: last.id }, data: { stoppedAt: new Date() } });
      await wakeSeries(this.prisma, companyId, personId);
    });
    return point.company.companyName;
  }
}
