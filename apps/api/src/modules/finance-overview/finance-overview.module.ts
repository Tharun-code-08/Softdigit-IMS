import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { GlBalancesService } from '../accounting/reports/gl-balances.service';
import { FinanceOverviewController } from './finance-overview.controller';
import { FinanceOverviewService } from './finance-overview.service';

@Module({
  imports: [PrismaModule, TenantConfigModule],
  controllers: [FinanceOverviewController],
  // GlBalancesService only reads (its refresh runs from the nightly ledger job), so it is provided here too.
  providers: [FinanceOverviewService, GlBalancesService],
})
export class FinanceOverviewModule {}
