import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { CrmMarketplace } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntakeService } from '../forms/intake.service';
import { matches, PublicFormsService } from '../forms/public-forms.service';
import type { Row } from './connector';
import { MarketplaceIntake } from './marketplace-intake.service';
import { marketplaceOf } from './registry';

const MOST_AN_HOUR = 1000;
const MOST_AT_ONCE = 100;

/** Where marketplaces send enquiries to (#1174). The secret address names the connection, and that names the company. */
@Injectable()
export class MarketplaceDoors {
  private readonly logger = new Logger(MarketplaceDoors.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly forms: PublicFormsService,
    private readonly intake: IntakeService,
    private readonly marketplaces: MarketplaceIntake,
  ) {}

  /** Keeps what came and says what the marketplace wants to hear. */
  async receive(publicKey: string, secret: string, body: Row, query: Row): Promise<string> {
    const connection = publicKey.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmMarketplace.findUnique({ where: { publicKey } }));
    const connector = marketplaceOf(connection?.marketplace);
    // The same answer for an address that never was, a wrong secret and a CRM that is switched off.
    if (!connection || !connector?.receive || !matches(secret, connection.secretHash) || !(await this.forms.takes(connection.companyId, connection.shopId, 'marketplaces'))) throw new NotFoundException('This address is not open.');
    // Not "received": whoever sends again brings it once the shop goes on.
    if (!connection.active) throw new ServiceUnavailableException('This connection is paused. Send this one again later.');
    return TenantContext.run({ companyId: connection.companyId, inRLSTx: false, systemAccess: false }, async () => {
      if ((await this.intake.lastHour(connection, 'MARKETPLACE')) >= MOST_AN_HOUR) throw new ServiceUnavailableException('Too many enquiries in a short time. Send this one again later.');
      const { enquiries, problem } = connector.receive!(body, query);
      if (enquiries.length > 0) await this.marketplaces.take(connection, connector, enquiries, MOST_AT_ONCE);
      if (enquiries.length > 0 || problem) await this.note(connection, problem ?? null);
      // Said also when it could not be read: a marketplace that hears "no" for two days stops sending.
      return connector.received ?? '';
    });
  }

  private async note(connection: CrmMarketplace, problem: string | null): Promise<void> {
    if (problem) this.logger.warn(`An enquiry of ${connection.marketplace} for connection ${connection.id} could not be read`);
    await this.prisma.crmMarketplace.updateMany({ where: { id: connection.id }, data: { answeredAt: new Date(), lastError: problem } });
  }
}
