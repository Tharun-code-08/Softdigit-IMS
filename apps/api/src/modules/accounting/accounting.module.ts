import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AccountingController } from './accounting.controller';
import { ChartOfAccountsService } from './chart/chart-of-accounts.service';
import { CostCenterService } from './chart/cost-center.service';
import { AccountingSetupService } from './core/accounting-setup.service';
import { AccountingStatusService } from './core/accounting-status.service';
import { FiscalYearService } from './periods/fiscal-year.service';
import { LedgerPostingService } from './ledger/ledger-posting.service';

/**
 * Accounting: chart of accounts, journals, the general ledger and financial
 * statements (accounting roadmap Phase 1+). The module is off by default; the
 * books post nothing until a company activates them.
 */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [AccountingController],
  providers: [AccountingStatusService, AccountingSetupService, ChartOfAccountsService, FiscalYearService, CostCenterService, LedgerPostingService],
  exports: [AccountingStatusService, ChartOfAccountsService, FiscalYearService, LedgerPostingService],
})
export class AccountingModule {}
