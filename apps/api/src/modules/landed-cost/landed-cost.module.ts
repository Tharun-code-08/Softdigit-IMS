import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockModule } from '../stock/stock.module';
import { LandedCostController } from './landed-cost.controller';
import { LandedCostService } from './landed-cost.service';

/** B3.4a: landed cost vouchers. */
@Module({
  imports: [PrismaModule, StockModule, AuditModule, AccountingPostingModule],
  controllers: [LandedCostController],
  providers: [LandedCostService],
  exports: [LandedCostService],
})
export class LandedCostModule {}
