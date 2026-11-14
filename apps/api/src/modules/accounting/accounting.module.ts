import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccountingController } from './accounting.controller';
import { AccountingStatusService } from './core/accounting-status.service';

/**
 * Accounting: chart of accounts, journals, the general ledger and financial
 * statements (accounting roadmap Phase 1+). The module is off by default; the
 * books post nothing until a company activates them.
 */
@Module({
  imports: [PrismaModule],
  controllers: [AccountingController],
  providers: [AccountingStatusService],
  exports: [AccountingStatusService],
})
export class AccountingModule {}
