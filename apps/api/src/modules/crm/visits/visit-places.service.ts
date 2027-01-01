import { Injectable, Logger } from '@nestjs/common';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { CrmSetupService } from '../setup/crm-setup.service';

const DAY = 86_400_000;

/** Removes where people were at a check-in, after the days the setup says. Also while visits or the CRM are switched off. */
@Injectable()
export class VisitPlaces {
  private readonly logger = new Logger(VisitPlaces.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
  ) {}

  async cleanUp(now = new Date()): Promise<number> {
    // No setup keeps a place for less than a day.
    const old = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmVisitPlace.findMany({ where: { takenAt: { lt: new Date(now.getTime() - DAY) } }, distinct: ['companyId'], select: { companyId: true } }));
    let removed = 0;
    for (const { companyId } of old) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        const { document } = await this.setups.live(companyId);
        removed += (await this.prisma.crmVisitPlace.deleteMany({ where: { companyId, takenAt: { lt: new Date(now.getTime() - document.visits.keepPlaceDays * DAY) } } })).count;
      }).catch((error: unknown) => this.logger.error(`Old places of visits of company ${companyId} were not removed: ${error instanceof Error ? error.message : String(error)}`));
    }
    return removed;
  }
}
